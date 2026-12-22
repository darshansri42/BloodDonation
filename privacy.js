// The only code path that returns another party's contact details.
// Profiles, API responses and the UI never carry phone or address fields.

export class AccessDenied extends Error {}

// Allow-list, not deny-list: any new sensitive field stays hidden by default.
export function toPublicView(user) {
  return { id: user.id, role: user.role, bloodGroup: user.bloodGroup ?? null, city: user.city ?? null };
}

export function acceptMatch(match, actorId, now = new Date()) {
  if (match.cancelled) throw new AccessDenied('Match is cancelled');
  if (actorId === match.donorId) return { ...match, donorAcceptedAt: match.donorAcceptedAt ?? now };
  if (actorId === match.recipientId) return { ...match, recipientAcceptedAt: match.recipientAcceptedAt ?? now };
  throw new AccessDenied('Not a party to this match');
}

// Gate opens only when both parties accepted, the match is live, and it is not a self-match.
export function releaseGate(match) {
  return Boolean(
    match.donorAcceptedAt && match.recipientAcceptedAt && !match.cancelled && match.donorId !== match.recipientId,
  );
}

// Returns the counterpart's contact only when the gate is open and the viewer is a party to the match.
// Every attempt, allowed or denied, is written to the audit log.
export function readCounterpartContact({ viewerId, match, contacts, audit }) {
  const isDonor = viewerId === match.donorId;
  const isRecipient = viewerId === match.recipientId;

  if (!(isDonor || isRecipient) || !releaseGate(match)) {
    audit.record({ type: 'contact_denied', actorId: viewerId, matchId: match.id });
    throw new AccessDenied('Contact details unlock only after both parties accept');
  }

  const counterpartId = isDonor ? match.recipientId : match.donorId;
  const contact = contacts.get(counterpartId);
  if (!contact) throw new AccessDenied('No contact on file');

  audit.record({ type: 'contact_released', actorId: viewerId, subjectId: counterpartId, matchId: match.id });
  return {
    phone: contact.phone,
    address: contact.address,
    whatsappUrl: `https://wa.me/${contact.phone.replace(/\D/g, '')}`,
  };
}
