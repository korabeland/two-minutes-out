// The part of Settings that makes the private link for friends, copies or shares it, and ends it.
import { ask } from './devices.js';

const $ = (id) => document.getElementById(id);

/** The server has only the link's hash, so the device that made the link keeps it, to hand it out again. */
const KEY = 'link-for-friends';
function made() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function keep(secret) {
  try {
    if (secret) localStorage.setItem(KEY, secret);
    else localStorage.removeItem(KEY);
  } catch {}
}

/** As the server makes it. */
const hash = async (secret) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** `make` and `end` ask the server, and follow with `show` once it has done it. */
export function linkForFriends({ make, end }) {
  /** The secret of the open link, where this device has it. */
  let secret = null;
  const address = () => `${location.origin}/friend#${secret}`;
  const tell = (words) => ($('share-told').textContent = words);

  $('share-make').onclick = make;
  $('share-send').onclick = () => navigator.share({ title: document.title, url: address() }).catch(() => {});
  $('share-copy').onclick = () =>
    navigator.clipboard.writeText(address()).then(
      () => tell('Copied. Paste it in a message to your friend.'),
      () => tell('The link could not be copied. Try again.'),
    );
  $('share-end').onclick = () =>
    ask('End this link?', ['It stops working for everyone who has it. What they saved stays on their own phones.', 'To let friends in again, make a new link and send it to them.'], 'End link', end);

  return {
    /** `link` is the hash of the open link, or null without one; `fresh` is its secret, which the server tells only once. */
    async show({ link, secret: fresh }) {
      if (fresh) keep(fresh);
      const own = fresh ?? made();
      secret = link && own && (await hash(own)) === link ? own : null;
      const pressed = document.activeElement;
      $('share-none').hidden = $('share-make').hidden = link !== null;
      $('share-open').hidden = $('share-end').hidden = link === null;
      $('share-away').hidden = link === null || secret !== null;
      $('share-copy').hidden = secret === null;
      $('share-send').hidden = secret === null || !navigator.share;
      if (link === null) tell('');
      // The button that was pressed may be gone.
      if (pressed.hidden && $('share').contains(pressed)) $('share-title').focus({ preventScroll: true });
    },
    /** Nobody is signed in here any more. */
    forget() {
      secret = null;
      keep(null);
      tell('');
    },
  };
}
