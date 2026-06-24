/** Render the "who is here" roster line for a location from character names. */
export function formatRoster(names: string[]): string {
  if (names.length === 0) return '*No one is here.*';
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  return `**Here:** ${sorted.join(', ')}`;
}
