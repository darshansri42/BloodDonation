import { compatibleDonorGroups } from './compatibility.js';
import { canAcceptRequest } from './eligibility.js';
import { config } from './config.js';

const DAY_MS = 86_400_000;

export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Hard filters first: ABO/Rh compatibility, eligibility, no self-matching, radius.
// Survivors are scored with configurable weights. Output contains ids, distance and score only.
export function rankDonors(request, donors, now = new Date()) {
  const allowedGroups = new Set(compatibleDonorGroups(request.bloodGroup));
  const w = config.matchWeights;
  const ranked = [];

  for (const d of donors) {
    if (d.id === request.requesterId) continue;
    if (!d.location) continue;
    if (!allowedGroups.has(d.bloodGroup)) continue;
    if (!canAcceptRequest(d, now).ok) continue;

    const km = distanceKm(request.location, d.location);
    if (km > config.matchRadiusKm) continue;

    const proximity = 1 - km / config.matchRadiusKm;
    const sinceDonationDays = d.lastDonatedAt ? (now - d.lastDonatedAt) / DAY_MS : Infinity;
    const donationGap = Math.min(sinceDonationDays / (config.minDaysBetweenDonations * 2), 1);
    const availability = d.availableNow ? 1 : 0.5;
    const score = w.proximity * proximity + w.availability * availability + w.donationGap * donationGap;

    ranked.push({ donorId: d.id, km: Math.round(km * 10) / 10, score: Math.round(score * 1000) / 1000 });
  }
  return ranked.sort((x, y) => y.score - x.score);
}
