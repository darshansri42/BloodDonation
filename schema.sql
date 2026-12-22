-- PostgreSQL 15+ with PostGIS. The app connects as `app_user`: a non-superuser that does not own
-- the tables, because superusers and table owners bypass RLS unless FORCE is set.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role        text NOT NULL CHECK (role IN ('donor', 'recipient', 'hospital', 'admin')),
  verified_at timestamptz,                       -- set only after mobile OTP succeeds
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Contact data is isolated from profiles and encrypted with envelope keys (DEK wrapped by KMS).
CREATE TABLE contact_details (
  user_id     uuid PRIMARY KEY REFERENCES users(id),
  phone_enc   bytea NOT NULL,
  address_enc bytea,
  key_version int NOT NULL
);

CREATE TABLE donor_profiles (
  user_id             uuid PRIMARY KEY REFERENCES users(id),
  blood_group         text NOT NULL CHECK (blood_group IN ('O+','O-','A+','A-','B+','B-','AB+','AB-')),
  birth_year          int NOT NULL,              -- age is derived; a full date of birth is not stored
  status              text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'paused', 'deferred')),
  available_now       boolean NOT NULL DEFAULT true,
  deferred_until      timestamptz,
  defer_reason_code   text,                      -- internal only, never returned by an API
  last_donated_at     timestamptz,
  location            geography(Point, 4326),    -- live location; API returns distance bands only
  location_updated_at timestamptz
);
CREATE INDEX donor_location_gist ON donor_profiles USING GIST (location);

CREATE TABLE hospitals (
  user_id              uuid PRIMARY KEY REFERENCES users(id),
  name                 text NOT NULL,
  state                text NOT NULL CHECK (state = 'Tamil Nadu'),
  city                 text NOT NULL,            -- city list enforced in application config
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  registration_doc_ref text NOT NULL,            -- private object-store key, never a public URL
  reviewed_by          uuid REFERENCES users(id),
  reviewed_at          timestamptz
);

CREATE TABLE blood_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id   uuid NOT NULL REFERENCES users(id),
  blood_group    text NOT NULL,
  location       geography(Point, 4326) NOT NULL,  -- exact point; never shown on the public board
  public_summary text NOT NULL,                    -- the only fields the public board may show
  status         text NOT NULL DEFAULT 'open',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id            uuid NOT NULL REFERENCES blood_requests(id),
  donor_id              uuid NOT NULL REFERENCES users(id),
  recipient_id          uuid NOT NULL REFERENCES users(id),
  donor_accepted_at     timestamptz,
  recipient_accepted_at timestamptz,
  cancelled_at          timestamptz,
  CHECK (donor_id <> recipient_id),
  UNIQUE (request_id, donor_id)
);

CREATE TABLE donations (
  id          uuid PRIMARY KEY,                  -- also the QR record id
  match_id    uuid NOT NULL REFERENCES matches(id),
  donor_id    uuid NOT NULL REFERENCES users(id),
  donated_at  timestamptz NOT NULL
);

CREATE TABLE appointments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id    uuid REFERENCES matches(id),
  donor_id    uuid NOT NULL REFERENCES users(id),
  hospital_id uuid NOT NULL REFERENCES hospitals(user_id),
  slot_start  timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'booked'
);

-- Append-only audit and communication metadata. Message bodies live in a separate table
-- under envelope encryption, readable only by an investigator role with logged access.
CREATE TABLE audit_log (
  seq        bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  event_type text NOT NULL,
  actor_id   uuid,
  subject_id uuid,
  match_id   uuid,
  channel    text CHECK (channel IN ('in_app', 'whatsapp', 'call')),
  prev_hash  text NOT NULL,
  hash       text NOT NULL
);
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM app_user;

-- Current user taken from a per-transaction setting, set from the verified session token.
CREATE FUNCTION app_current_user() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Privacy gate at the data layer: a row is visible to its owner, or to a counterpart
-- only once both parties have accepted a live match.
ALTER TABLE contact_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_details FORCE ROW LEVEL SECURITY;

CREATE POLICY contact_release ON contact_details
  FOR SELECT TO app_user
  USING (
    user_id = app_current_user()
    OR EXISTS (
      SELECT 1 FROM matches m
      WHERE m.cancelled_at IS NULL
        AND m.donor_accepted_at IS NOT NULL
        AND m.recipient_accepted_at IS NOT NULL
        AND (
          (m.donor_id = app_current_user() AND m.recipient_id = contact_details.user_id)
          OR (m.recipient_id = app_current_user() AND m.donor_id = contact_details.user_id)
        )
    )
  );
