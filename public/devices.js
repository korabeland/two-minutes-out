// The part of Settings that says which devices are signed in and which passkeys can sign in, and ends either.
import { element } from './screens.js';
import { count } from './words.js';

const $ = (id) => document.getElementById(id);

/** "today", "yesterday", "October 3", and with its year once that is over. */
function day(at) {
  const [then, now] = [new Date(at), new Date()];
  const before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (then.toDateString() === now.toDateString()) return 'today';
  if (then.toDateString() === before.toDateString()) return 'yesterday';
  const year = then.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year }).format(at);
}

function row(title, detail, action) {
  const node = element('li', '', element('span', '', element('b', '', title), element('small', '', detail)));
  if (action) {
    const button = element('button', 'btn go line', action.words);
    button.type = 'button';
    button.setAttribute('aria-label', action.aloud);
    button.onclick = action.run;
    node.append(button);
  }
  return node;
}

/** The question before something that cannot be taken back. `words` is its button, and `run` what that button does. */
export function ask(title, outcome, words, run) {
  $('forget-title').textContent = title;
  $('forget-outcome').replaceChildren(...outcome.map((one) => element('p', '', one)));
  $('forget-go').textContent = words;
  $('forget-go').onclick = () => {
    $('forget').close();
    run();
  };
  $('forget').showModal();
}

/** What removing a passkey does, for the question before it. The server ends the same sign-ins. */
function outcome(passkey, devices) {
  // A sign-in from before passkeys were recorded may be this one's.
  const its = (device) => device.passkey === passkey.id || device.passkey === null;
  const others = devices.filter((device) => !device.current && its(device));
  const names = [...new Set(others.map(({ device }) => device ?? 'Unknown device'))];
  const own = devices.find(({ current }) => current);
  return [
    'It will no longer sign in anywhere.',
    others.length === 1 && `${names[0]} will be signed out.`,
    // The comma keeps "iPhone, and Mac or iPad" two things.
    others.length > 1 && `${count(others.length, 'other device')} will be signed out: ${[names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(', and ')}.`,
    own.passkey === passkey.id && 'This device uses it too. It stays signed in now, but signing in here again will need a new setup code.',
    own.passkey === null && 'This device may use it too. It stays signed in now, but signing in here again may need a new setup code.',
  ].filter(Boolean);
}

/** `signOut` and `remove` take an id, and follow with `show` once the server has done it. */
export function accessLists({ signOut, remove }) {
  const parts = [$('devices'), $('passkeys')];
  const question = $('forget');
  let shown = null;

  $('forget-keep').onclick = () => question.close();

  return {
    show({ devices, passkeys }) {
      // The same answer again must not take a button away from under a finger.
      const words = JSON.stringify([devices, passkeys]);
      if (words === shown) return;
      shown = words;
      const held = parts.find((part) => part.contains(document.activeElement));
      const own = devices.find(({ current }) => current);
      parts[0].querySelector('ul').replaceChildren(
        ...devices.map(({ id, device, used, current }) => {
          const name = device ?? 'Unknown device';
          if (current) return row('This device', name);
          const last = `ast used ${day(used)}`;
          return row(name, `L${last}`, { words: 'Sign out', aloud: `Sign out ${name}, l${last}`, run: () => signOut(id) });
        }),
      );
      parts[1].querySelector('ul').replaceChildren(
        ...passkeys.map((passkey) => {
          const { id, device, at } = passkey;
          const name = device ? `Used on ${device}` : 'Older passkey';
          const last = at === null ? 'ast sign-in not recorded' : `ast sign-in ${day(at)}`;
          return row(name, `L${last}.${own.passkey === id ? ' This device uses it.' : ''}`, {
            words: 'Remove',
            aloud: `Remove passkey: ${name}, l${last}`,
            run: () => ask('Remove this passkey?', outcome(passkey, devices), 'Remove passkey', () => remove(passkey.id)),
          });
        }),
      );
      $('again').hidden = devices.length === 1;
      $('lost').hidden = !passkeys.length;
      $('no-passkeys').hidden = passkeys.length > 0;
      $('access').hidden = false;
      held?.querySelector('h2').focus({ preventScroll: true });
    },
    clear() {
      shown = null;
      $('access').hidden = true;
      for (const part of parts) part.querySelector('ul').replaceChildren();
      if (question.open) question.close();
    },
  };
}
