/** "2–4", "2" when both ends are equal or one is unknown, or null when both are unknown. */
export function formatRange(min: number | null, max: number | null) {
  if (min && max && min !== max) return `${min}–${max}`;
  return min || max ? String(min || max) : null;
}
