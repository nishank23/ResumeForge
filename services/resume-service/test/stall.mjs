/**
 * Runs `start` and reports the longest gap between 20 ms timer ticks meanwhile.
 * Work on the service thread blocks the ticks, so it shows up as a long stall.
 */
export async function withStall(start) {
  let last = performance.now();
  let stall = 0;
  const beat = setInterval(() => {
    const now = performance.now();
    stall = Math.max(stall, now - last);
    last = now;
  }, 20);
  try {
    const result = await start().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    return { ...result, stall: Math.max(stall, performance.now() - last) };
  } finally {
    clearInterval(beat);
  }
}
