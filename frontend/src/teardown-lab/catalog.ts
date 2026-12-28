/**
 * Names only, so Home and the router can list missions without downloading the lab.
 * scripts/catalog-test.mjs fails if this and the real content ever differ.
 */
export const TEARDOWN_LIST = [
  { id: 'm1', title: 'The Gatekeeper' },
  { id: 'm2', title: 'The Same Lock, Disguised' },
  { id: 'm3', title: 'The Night Shift' },
];
