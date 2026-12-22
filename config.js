// Every tunable lives here. Override in production via environment variables.
const env = process.env;

export const config = Object.freeze({
  // Medical deferral length. Placeholder: replace with the blood bank's policy per reason code.
  cooldownDays: Number(env.COOLDOWN_DAYS ?? 90),
  // Whole-blood donation spacing.
  minDaysBetweenDonations: 90,
  minDonorAge: 18,
  maxDonorAge: 65,
  matchRadiusKm: Number(env.MATCH_RADIUS_KM ?? 15),
  matchWeights: Object.freeze({ proximity: 0.5, availability: 0.2, donationGap: 0.3 }),
  allowedHospitalState: 'Tamil Nadu',
  // Placeholder list: load the full official list of permitted cities.
  allowedHospitalCities: Object.freeze([
    'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem',
    'Tirunelveli', 'Erode', 'Vellore', 'Thanjavur', 'Tiruppur',
  ]),
  qrSecret: env.QR_SECRET,
});
