import { config } from './config.js';

const DAY_MS = 86_400_000;

// Medical deferral. Availability is derived from the clock on every read, so nothing has to run at expiry.
export function deferDonor(donor, reasonCode, now = new Date()) {
  return {
    ...donor,
    status: 'deferred',
    deferReason: reasonCode, // internal code; never returned by any API
    deferredUntil: new Date(now.getTime() + config.cooldownDays * DAY_MS),
  };
}

// Fails closed: a deferred donor with no end date stays deferred.
export function effectiveStatus(donor, now = new Date()) {
  if (donor.status !== 'deferred') return donor.status;
  return !donor.deferredUntil || now < donor.deferredUntil ? 'deferred' : 'available';
}

export function canAcceptRequest(donor, now = new Date()) {
  if (!donor.verified) return { ok: false, reason: 'unverified' };
  const status = effectiveStatus(donor, now);
  if (status === 'deferred') return { ok: false, reason: 'cooldown' };
  if (status !== 'available') return { ok: false, reason: 'unavailable' };
  if (donor.age < config.minDonorAge || donor.age > config.maxDonorAge) return { ok: false, reason: 'age' };
  if (donor.lastDonatedAt && now - donor.lastDonatedAt < config.minDaysBetweenDonations * DAY_MS) {
    return { ok: false, reason: 'recent_donation' };
  }
  return { ok: true };
}
