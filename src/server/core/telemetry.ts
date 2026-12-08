/** Small, privacy-safe duration logger for expensive server operations. */
export const logDuration = (
  operation: string,
  startedAt: number,
  details: Record<string, string | number | boolean> = {}
): void => {
  console.log(JSON.stringify({
    event: 'performance',
    operation,
    durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    ...details,
  }));
};
