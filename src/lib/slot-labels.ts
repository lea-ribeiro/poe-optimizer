/**
 * Display names for equipment slots. Newer PoB exports have four extra slots for the Wickerman
 * body-part items, literally named "Head"/"Body"/"Arm"/"Leg" — easy to confuse with Helmet and
 * Body Armour, so they're always shown with a "Wickerman" prefix. Slot ids themselves don't change.
 */
const LABELS: Record<string, string> = {
  Head: 'Wickerman Head',
  Body: 'Wickerman Body',
  Arm: 'Wickerman Arm',
  Leg: 'Wickerman Leg',
};

export function slotLabel(slot: string): string {
  return LABELS[slot] ?? slot;
}
