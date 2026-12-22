// Red-cell (whole blood / RBC) compatibility: recipient group -> donor groups allowed to donate to it.
// Plasma compatibility is the reverse and is out of scope for this module.
const DONORS_FOR_RECIPIENT = Object.freeze({
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
});

export function compatibleDonorGroups(recipientGroup) {
  if (!Object.hasOwn(DONORS_FOR_RECIPIENT, recipientGroup)) {
    throw new Error(`Unknown blood group: ${recipientGroup}`);
  }
  return [...DONORS_FOR_RECIPIENT[recipientGroup]];
}

export function isCompatible(donorGroup, recipientGroup) {
  return compatibleDonorGroups(recipientGroup).includes(donorGroup);
}
