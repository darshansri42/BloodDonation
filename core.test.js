import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { compatibleDonorGroups, isCompatible } from '../src/compatibility.js';
import { rankDonors } from '../src/matching.js';
import { canAcceptRequest, deferDonor, effectiveStatus } from '../src/eligibility.js';
import { acceptMatch, readCounterpartContact, toPublicView, AccessDenied } from '../src/privacy.js';
import { AuditLog } from '../src/audit.js';
import { signRecordToken, verifyRecordToken } from '../src/qr.js';
import { createRequest, proposeMatches } from '../src/workflows.js';
import { config } from '../src/config.js';

const DAY = 86_400_000;
const SECRET = 'test-secret';
const NOW = new Date('2026-06-01T00:00:00Z');
const CHENNAI = { lat: 13.0827, lng: 80.2707 };
const NEAR = { lat: 13.09, lng: 80.28 };   // about 1.3 km away
const FAR = { lat: 12.0, lng: 79.0 };      // well outside the radius

const donor = (id, bloodGroup, extra = {}) => ({
  id, bloodGroup, verified: true, age: 30, status: 'available',
  availableNow: true, location: NEAR, lastDonatedAt: null, ...extra,
});

describe('ABO/Rh compatibility', () => {
  test('O+ recipients are served only by O+ and O- donors', () => {
    assert.deepEqual(compatibleDonorGroups('O+').sort(), ['O+', 'O-']);
  });
  test('O- recipients are served only by O- donors', () => {
    assert.deepEqual(compatibleDonorGroups('O-'), ['O-']);
  });
  test('AB+ recipients accept all eight groups', () => {
    assert.equal(compatibleDonorGroups('AB+').length, 8);
  });
  test('A+ donors are never offered to O+ requests', () => {
    assert.equal(isCompatible('A+', 'O+'), false);
  });
  test('unknown blood groups are rejected', () => {
    assert.throws(() => compatibleDonorGroups('Z+'));
  });
});

describe('matching', () => {
  const request = { id: 'req-1', requesterId: 'hosp-1', bloodGroup: 'O+', location: CHENNAI };

  test('returns only compatible, eligible, in-radius donors and excludes the requester', () => {
    const donors = [
      donor('d-opos', 'O+'),
      donor('d-oneg', 'O-'),
      donor('d-apos', 'A+'),                                    // incompatible
      donor('d-far', 'O+', { location: FAR }),                  // outside radius
      donor('d-cool', 'O+', { status: 'deferred', deferredUntil: new Date(NOW.getTime() + DAY) }),
      donor('hosp-1', 'O+'),                                    // self-match
    ];
    const ids = rankDonors(request, donors, NOW).map((r) => r.donorId).sort();
    assert.deepEqual(ids, ['d-oneg', 'd-opos']);
  });

  test('ranking output exposes distance and score only, never coordinates', () => {
    const [top] = rankDonors(request, [donor('d-opos', 'O+')], NOW);
    assert.deepEqual(Object.keys(top).sort(), ['donorId', 'km', 'score']);
  });

  test('proposed matches carry no contact data and start unaccepted', () => {
    const [m] = proposeMatches(request, [donor('d-opos', 'O+')], NOW);
    assert.equal(m.donorAcceptedAt, null);
    assert.equal(m.recipientAcceptedAt, null);
    assert.equal('phone' in m, false);
  });
});

describe('eligibility cooldown', () => {
  test('a deferred donor is blocked during the cooldown', () => {
    const d = deferDonor(donor('d1', 'O+'), 'MED_DEFER', NOW);
    assert.deepEqual(canAcceptRequest(d, new Date(NOW.getTime() + 10 * DAY)), { ok: false, reason: 'cooldown' });
  });

  test('availability restores automatically once the cooldown expires', () => {
    const d = deferDonor(donor('d1', 'O+'), 'MED_DEFER', NOW);
    const after = new Date(NOW.getTime() + config.cooldownDays * DAY + 1);
    assert.equal(effectiveStatus(d, after), 'available');
    assert.equal(canAcceptRequest(d, after).ok, true);
  });

  test('a deferral with no end date fails closed', () => {
    assert.equal(effectiveStatus({ status: 'deferred', deferredUntil: null }, NOW), 'deferred');
  });

  test('a recent donation blocks new requests until the spacing window passes', () => {
    const d = donor('d1', 'O+', { lastDonatedAt: new Date(NOW.getTime() - 30 * DAY) });
    assert.equal(canAcceptRequest(d, NOW).reason, 'recent_donation');
    assert.equal(canAcceptRequest(d, new Date(NOW.getTime() + 61 * DAY)).ok, true);
  });
});

describe('privacy gate', () => {
  const contacts = new Map([
    ['donor-1', { phone: '+91 98400 00001', address: '12 Anna Nagar, Chennai' }],
    ['hosp-1', { phone: '+91 44 2222 3333', address: 'Hospital Road, Chennai' }],
  ]);
  const base = {
    id: 'm-1', donorId: 'donor-1', recipientId: 'hosp-1',
    donorAcceptedAt: null, recipientAcceptedAt: null, cancelled: false,
  };

  test('no party gets contact details after only one acceptance', () => {
    const audit = new AuditLog();
    const m = acceptMatch(base, 'donor-1', NOW);
    assert.throws(() => readCounterpartContact({ viewerId: 'hosp-1', match: m, contacts, audit }), AccessDenied);
    assert.equal(audit.all().at(-1).type, 'contact_denied');
  });

  test('both parties receive the counterpart contact once both have accepted', () => {
    const audit = new AuditLog();
    const m = acceptMatch(acceptMatch(base, 'donor-1', NOW), 'hosp-1', NOW);
    const forHospital = readCounterpartContact({ viewerId: 'hosp-1', match: m, contacts, audit });
    assert.equal(forHospital.phone, '+91 98400 00001');
    assert.equal(forHospital.whatsappUrl, 'https://wa.me/919840000001');
    const forDonor = readCounterpartContact({ viewerId: 'donor-1', match: m, contacts, audit });
    assert.equal(forDonor.phone, '+91 44 2222 3333');
  });

  test('a third party is denied even on a fully accepted match, and the attempt is logged', () => {
    const audit = new AuditLog();
    const m = acceptMatch(acceptMatch(base, 'donor-1', NOW), 'hosp-1', NOW);
    assert.throws(() => readCounterpartContact({ viewerId: 'stranger', match: m, contacts, audit }), AccessDenied);
    assert.equal(audit.all().at(-1).type, 'contact_denied');
  });

  test('a cancelled match releases nothing', () => {
    const audit = new AuditLog();
    const m = { ...acceptMatch(acceptMatch(base, 'donor-1', NOW), 'hosp-1', NOW), cancelled: true };
    assert.throws(() => readCounterpartContact({ viewerId: 'hosp-1', match: m, contacts, audit }), AccessDenied);
  });

  test('public views are an allow-list and never include phone or address', () => {
    const v = toPublicView({ id: 'donor-1', role: 'donor', bloodGroup: 'O+', phone: '+91 98400 00001', address: 'x' });
    assert.equal('phone' in v, false);
    assert.equal('address' in v, false);
  });
});

describe('audit log', () => {
  test('hash chain verifies on an untouched log', () => {
    const log = new AuditLog();
    log.record({ type: 'communication', matchId: 'm-1', channel: 'call' });
    log.record({ type: 'contact_released', matchId: 'm-1' });
    assert.equal(log.verify(), true);
  });

  test('editing a past entry breaks verification', () => {
    const log = new AuditLog();
    log.record({ type: 'communication', matchId: 'm-1', channel: 'call' });
    log.record({ type: 'contact_released', matchId: 'm-1' });
    log.all()[0].channel = 'whatsapp';
    assert.equal(log.verify(), false);
  });
});

describe('QR verification tokens', () => {
  test('a genuine token verifies and carries only the record id and issue time', () => {
    const t = signRecordToken('rec-42', 1700000000000, SECRET);
    assert.deepEqual(verifyRecordToken(t, SECRET), { recordId: 'rec-42', issuedAt: 1700000000000 });
  });

  test('tampered tokens and wrong secrets are rejected', () => {
    const t = signRecordToken('rec-42', 1700000000000, SECRET);
    assert.equal(verifyRecordToken(t.replace('rec-42', 'rec-43'), SECRET), null);
    assert.equal(verifyRecordToken(t, 'wrong-secret'), null);
  });
});

describe('hospital posting rules', () => {
  const hospital = (extra) => ({
    id: 'hosp-1', role: 'hospital', verified: true,
    hospital: { status: 'approved', state: 'Tamil Nadu', city: 'Madurai', ...extra },
  });

  test('an approved hospital in a permitted Tamil Nadu city can post', () => {
    assert.equal(createRequest({ requester: hospital(), bloodGroup: 'O+', location: CHENNAI }).status, 'open');
  });

  test('a hospital outside Tamil Nadu cannot post', () => {
    const requester = hospital({ state: 'Karnataka', city: 'Bengaluru' });
    assert.throws(() => createRequest({ requester, bloodGroup: 'O+', location: CHENNAI }), /Tamil Nadu/);
  });

  test('an unapproved hospital cannot post', () => {
    const requester = hospital({ status: 'pending' });
    assert.throws(() => createRequest({ requester, bloodGroup: 'O+', location: CHENNAI }), /not approved/);
  });
});
