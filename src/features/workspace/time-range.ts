/** Reads the clock once: two readings can differ by a millisecond, which makes the range longer than it says. */
export function lastHours(hours: number) {
  const now = Date.now();
  return { from: new Date(now - hours * 60 * 60 * 1000).toISOString(), to: new Date(now).toISOString() };
}
