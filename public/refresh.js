// How long to wait before the next read: 25 seconds, doubling after each failure up to 5 minutes.
export const REFRESH = 25_000;
export const delayAfter = (failures) => Math.min(REFRESH * 2 ** failures, 300_000);

export const age = (seconds) =>
  seconds < 60 ? `${seconds} second${seconds === 1 ? '' : 's'}` : `${Math.floor(seconds / 60)} min`;
