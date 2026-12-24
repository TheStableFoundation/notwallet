/** Allows `limit` calls per key in each one-minute window. */
export function createLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string) => {
    const time = now();
    let window = windows.get(key);
    if (!window || time - window.start >= 60_000) {
      // Expired entries are swept so the map can't grow without bound.
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (time - w.start >= 60_000) windows.delete(k);
      }
      window = { start: time, count: 0 };
      windows.set(key, window);
    }
    return ++window.count <= limit;
  };
}
