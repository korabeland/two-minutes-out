// Counts of visits and use, sent to this app's own server. Nothing is stored on the device.
const visit = crypto.randomUUID();
let inApp, landed;
let held = [];
let due;

export function tally(name, value) {
  if (navigator.globalPrivacyControl) return;
  held.push([name, value, performance.now()]);
  // Without a signal, the oldest make room.
  if (held.length > 50) held.shift();
  // Not left until the page closes: under a service worker, Chrome drops what is sent then.
  due ??= setTimeout(send, 2000);
}

/** The app on screen, told once a visit. */
export function countApp() {
  if (!inApp) tally('app_opened', navigator.standalone || matchMedia('(display-mode: standalone)').matches ? 'home_screen' : 'browser');
  inApp = true;
}

/** A visit to the landing page: where it came from, on what, and each section read. */
export function countLanding(landing) {
  // Once a visit, and a sign-out is not another visitor.
  if (inApp || landed) return;
  landed = true;
  const site = document.referrer ? new URL(document.referrer).hostname : '';
  tally('landing_opened', [site === location.hostname ? '' : site, matchMedia('(pointer: coarse)').matches ? 'phone' : 'computer']);
  const reading = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries)
        if (isIntersecting) {
          reading.unobserve(target);
          tally('section_reached', target.getAttribute('aria-labelledby').slice(3));
        }
    },
    { rootMargin: '0px 0px -15% 0px' },
  );
  // From the first drawing on: before it, the first section stands higher than it will.
  const watch = () => {
    for (const section of landing.querySelectorAll('section[aria-labelledby]')) reading.observe(section);
  };
  landing.querySelector('.lp-page').addEventListener('drawn', watch, { once: true });
}

export function send() {
  due = clearTimeout(due);
  if (!held.length || !navigator.onLine) return;
  const notes = held.splice(0);
  // Each note goes with its age, on a clock that setting the device's time does not move.
  const n = notes.map(([name, value, at]) => [name, value, Math.round(performance.now() - at)]);
  fetch('/api/count', { method: 'POST', keepalive: true, body: JSON.stringify({ v: visit, n }) }).catch(() => {
    held = [...notes, ...held];
  });
}

document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && send());
addEventListener('pagehide', send);
addEventListener('online', send);
