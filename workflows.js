import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { rankDonors } from './matching.js';
import { signRecordToken } from './qr.js';

// Hospitals may post only when approved and located in a permitted Tamil Nadu city.
export function createRequest({ requester, bloodGroup, location, now = new Date() }) {
  if (!requester.verified) throw new Error('OTP verification required');
  if (requester.role === 'hospital') {
    const h = requester.hospital;
    if (h?.status !== 'approved') throw new Error('Hospital is not approved to post requests');
    if (h.state !== config.allowedHospitalState || !config.allowedHospitalCities.includes(h.city)) {
      throw new Error('Hospitals must be located in a permitted Tamil Nadu city');
    }
  }
  return { id: randomUUID(), requesterId: requester.id, bloodGroup, location, status: 'open', createdAt: now };
}

// One pending match per ranked donor. Matches carry no contact data and start unaccepted.
export function proposeMatches(request, donors, now = new Date(), limit = 10) {
  return rankDonors(request, donors, now).slice(0, limit).map((r) => ({
    id: randomUUID(),
    requestId: request.id,
    donorId: r.donorId,
    recipientId: request.requesterId,
    donorAcceptedAt: null,
    recipientAcceptedAt: null,
    cancelled: false,
    score: r.score,
  }));
}

export function recordDonation({ match, donorId, now = new Date(), secret = config.qrSecret }) {
  const id = randomUUID();
  return {
    donation: { id, donorId, matchId: match.id, donatedAt: now },
    qrToken: signRecordToken(id, now.getTime(), secret),
  };
}
