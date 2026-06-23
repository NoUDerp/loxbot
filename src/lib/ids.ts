/** Sort two ids so routes are stored once per unordered pair. */
export function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/**
 * Normalize a Discord category or channel name into a stable key used as a
 * location's planet or place. Lowercases and collapses runs of
 * non-alphanumeric characters into single hyphens (trimmed at the ends).
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
