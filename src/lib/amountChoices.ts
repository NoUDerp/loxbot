/**
 * The answers to "How many?" (2026-12-21), for `/drop`, `/pickup`, `/loot` and `/cargo`: one, half, or all of what
 * is there. `fit` is how many there's room for: "all" is then as many as they can carry, or as many as fit in a hold.
 * Nothing to ask when one is all it could be.
 */
export function amountChoices(have: number, fit = have, room: 'you can carry' | 'fit' = 'you can carry'): { label: string; value: number }[] {
  const most = Math.min(have, fit);
  if (most <= 1) return [];
  const half = Math.floor(have / 2);
  return [
    { label: 'One', value: 1 },
    ...(half > 1 && half < most ? [{ label: `Half (${half})`, value: half }] : []),
    { label: most < have ? `As many as ${room} (${most})` : `All (${have})`, value: most },
  ];
}

/** "20× Ore", or "Ore" for one. */
export const countedItem = (qty: number, name: string): string => (qty > 1 ? `${qty}× ${name}` : name);
/** After taking all there was and not all fitting. */
export const cantCarryRest = (left = 0): string => (left > 0 ? ` You can't carry the other ${left > 1 ? left : 'one'}.` : '');
