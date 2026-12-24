// Counts of visits and use, sent to this app's own server. Nothing is stored on the device.
const visit = crypto.randomUUID();
const counted = new Set();
let held = [];
let due;

export function count(name, value = null) {
  if (navigator.globalPrivacyControl) return;
  held.push([name, value, performance.now()]);
  // Without a signal, the oldest make room.
  if (held.length > 50) held.shift();
  // Not left until the page closes: under a service worker, Chrome drops what is sent then.
  due ??= setTimeout(send, 2000);
}

export function countOnce(name, value) {
  if (counted.has(name)) return;
  counted.add(name);
  count(name, value);
}

export const hasCounted = (name) => counted.has(name);

export function send() {
  due = clearTimeout(due);
  if (!held.length || !navigator.onLine) return;
  const notes = held.splice(0);
  // Each note goes with its age, on a clock that setting the device's time does not move.
  const n = notes.map(([name, value, at]) => [name, value, Math.max(0, Math.round(performance.now() - at))]);
  fetch('/api/count', { method: 'POST', keepalive: true, body: JSON.stringify({ v: visit, n }) }).catch(() => {
    held = [...notes, ...held];
  });
}

document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && send());
window.addEventListener('pagehide', send);
window.addEventListener('online', send);
