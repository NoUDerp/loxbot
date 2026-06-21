/** Sort two ids so routes are stored once per unordered pair. */
export function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

const LOCATION_NAME = /^([a-z0-9]+)-([a-z0-9_]+)$/;

/** Parse a "planet-place" channel name. Returns null if it does not match. */
export function parseLocationName(
  name: string,
): { planet: string; place: string } | null {
  const match = LOCATION_NAME.exec(name);
  if (!match) return null;
  return { planet: match[1], place: match[2] };
}
