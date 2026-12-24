// The sheets that ask what to add, and that find a bus stop, pick its side and its buses, and name it. The last of
// these also changes a stop already saved.
import { find, index, nameFor } from './find.js';
import { draw } from './line.js';
import { element, icon } from './screens.js';
import { plate } from './stop-screens.js';
import { way, whyUnread } from './stops.js';
import { list } from './words.js';

const $ = (id) => document.getElementById(id);
const LISTED = 20;
const TURNS = { north: 0, northeast: 45, east: 90, southeast: 135, south: 180, southwest: 225, west: 270, northwest: 315 };
const road = 'M-4 20H68';
const PICTURES = {
  'kind-route': {
    strokes: [{ d: 'M8 12H24L40 28H56', line: 'GR', width: 9 }],
    rings: [[8, 12], [56, 28]].map((at) => ({ at, rx: 7, ry: 7, kind: 'small' })),
    trains: [],
  },
  'kind-stop': {
    strokes: [{ d: road, line: 'ink', width: 11 }, { d: road, line: 'paper', width: 1.8, dash: '7 7' }],
    rings: [{ at: [52, 20], rx: 7.5, ry: 7.5, corner: 3, kind: 'small' }],
    trains: [{ id: 'bus', at: [21, 20], turn: 0, label: '', long: 28, across: 20 }],
  },
};

/** Asks for a train route or a bus stop. */
export function kindSheet({ route, stop }) {
  const sheet = $('kind');
  for (const [id, chosen] of [['kind-route', route], ['kind-stop', stop]])
    $(id).onclick = () => {
      sheet.close();
      chosen();
    };
  $('kind-close').onclick = () => sheet.close();
  return {
    open() {
      for (const [id, picture] of Object.entries(PICTURES)) draw($(id).querySelector('svg'), { width: 64, height: 40, dots: [], ...picture });
      sheet.showModal();
    },
    close: () => sheet.close(),
  };
}

/** Where a bus goes from this side, or why that is not said. */
function goes({ destinations, ends }, side) {
  if (ends) return 'only ends here';
  if (destinations.length) return `to ${list(destinations, 'or')}`;
  return side.timetable ? 'no trips today' : '';
}

/**
 * `api` asks the server, `save` keeps the stop, `saved` follows once the sheet is closed, `explain` words an
 * error, `known` finds a stop that is already saved.
 */
export function stopSheet({ api, save, saved, explain, known }) {
  const sheet = $('stop-sheet');
  const form = $('stop-form');
  const box = $('stop-box');
  const input = $('stop-search');
  const popover = box.querySelector('[data-popover]');
  const results = box.querySelector('[role=listbox]');
  const title = $('stop-title');
  const again = $('stop-again');
  /** Read when somebody adds a stop, and kept while the page stays open. */
  let corners = null;
  let step = 'find';
  let typed = '';
  let corner = null;
  let sides = null;
  let side = null;
  let editing = false;
  /** Counts the questions asked, so that a late answer never brings back a step already left. */
  let asked = 0;

  /** While searching it stands between the box and its list. */
  function status(words) {
    $('stop-count').textContent = step === 'find' ? words : '';
    $('stop-status').textContent = step === 'find' ? '' : words;
  }
  function trouble(words, button, act) {
    $('stop-message').textContent = words ?? '';
    $('stop-message').hidden = !words;
    again.hidden = !button;
    again.textContent = button ?? '';
    again.onclick = act ?? null;
  }

  function show(next, words) {
    step = next;
    for (const name of ['find', 'side', 'buses']) $(`stop-${name}`).hidden = name !== next;
    title.textContent = words;
    $('stop-back').hidden = editing || next === 'find';
    $('stop-save').hidden = true;
    status('');
    trouble();
    $('stop-late').hidden = true;
    sheet.scrollTop = 0;
    if (next !== 'find') title.focus({ preventScroll: true });
  }
  const large = () => document.documentElement.classList.contains('large');

  /** Asks the server, and offers to ask again when it does not answer. */
  async function read(path, waiting, then) {
    const mine = ++asked;
    const current = () => mine === asked && sheet.open;
    trouble();
    status(waiting);
    try {
      const answer = await api(path);
      if (!current()) return;
      status('');
      then(answer);
    } catch ({ message: error }) {
      if (!current()) return;
      status('');
      const words = error === 'offline' ? 'No signal. Connect to the internet, then try again.' : `${whyUnread(error)} Try again in a minute.`;
      trouble(error === 'unknown_stop' ? explain(error) : words, 'Try again', () => read(path, waiting, then));
    }
  }

  /* 1. One search box for a corner, a bus or a stop number. */
  let some = false;
  const open = () => {
    popover.setAttribute('aria-hidden', 'false');
    input.setAttribute('aria-expanded', 'true');
  };
  function search() {
    typed = input.value;
    if (!corners) return;
    const found = find(corners, typed);
    some = Boolean(found?.length);
    $('stop-hints').hidden = Boolean(found);
    results.replaceChildren(
      ...(found ?? []).slice(0, LISTED).map(({ name, buses }) => {
        const option = element('div', '', element('b', '', name), ' ', element('span', 'plates', ...buses.flatMap((bus) => [plate(bus), ' '])));
        option.setAttribute('role', 'option');
        option.dataset.value = option.dataset.label = name;
        return option;
      }),
    );
    box.refresh();
    const many = found && found.length > LISTED ? `. The first ${LISTED} are listed.` : '';
    if (!found) status('');
    else if (!some) status('No stop matches. Try one street name, or a bus number.');
    else status(`${found.length.toLocaleString('en-US')} ${found.length === 1 ? 'corner' : 'corners'}${many}`);
    some ? open() : box.close();
  }
  box.addEventListener('input', search);
  // Basecoat closes its list when the keyboard goes away. This list is the screen itself, so it stays.
  new MutationObserver(() => {
    if (step === 'find' && some && input.getAttribute('aria-expanded') === 'false') open();
  }).observe(input, { attributeFilter: ['aria-expanded'] });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    sheet.close();
  }, { capture: true });
  // The hidden field tells which corner was picked; the box itself also sends a "change" when it loses focus.
  box.addEventListener('change', ({ detail }) => {
    if (detail?.value) choose(corners.find(({ name }) => name === detail.value));
  });

  function look() {
    editing = false;
    some = false;
    show('find', 'Find a bus stop');
    const before = typed;
    box.clear();
    input.value = before;
    $('stop-hints').hidden = false;
    if (corners) search();
    else
      read('bus/stops', 'Reading the list of stops', (answer) => {
        corners = index(answer.corners);
        search();
      });
    input.focus();
  }

  /* 2. The side of the street, which a corner with one stop does not have. */
  function choose(found) {
    corner = found;
    const one = corner.stops.length === 1;
    show(one ? 'buses' : 'side', !one && large() ? 'Which side?' : corner.name);
    $('stop-ask').hidden = true;
    $('stop-sides').replaceChildren();
    $('stop-choice').hidden = true;
    read(`bus/corner?stops=${corner.stops.join()}`, 'Reading the buses', (answer) => {
      sides = answer;
      if (one) pick(sides.sides[0]);
      else offer();
    });
  }

  function offer() {
    $('stop-ask').hidden = false;
    $('stop-ask').textContent = `${large() ? `${corner.name}. ` : ''}Which way are you going?`;
    $('stop-late').hidden = !sides.unread;
    $('stop-sides').replaceChildren(...sides.sides.map((one) => element('li', '', sideRow(one))));
  }

  function sideRow(one) {
    const direction = way(one.direction);
    const boards = one.buses.some(({ ends }) => !ends);
    const lines = one.buses.map((bus) => {
      const soon = sides.unread || !bus.next || bus.ends ? '' : bus.next.min ? `${bus.next.min} min` : 'Now';
      return element('span', bus.ends ? 'serves old' : 'serves', plate(bus.bus, bus.ends), ' ', element('span', '', goes(bus, one)), ' ', element('span', 'soon', soon), ' ');
    });
    const facts = [
      ...(boards ? [] : ['No bus to board on this side.']),
      ...(one.timetable ? [] : ['Where these buses go is not known now.']),
      ...(boards && !sides.unread && !one.buses.some(({ next }) => next) ? ['No live bus listed now.'] : []),
      ...(direction ? [`Stop ${one.stop}`] : []),
    ];
    const arrow = icon(direction ? 'way' : 'stop');
    if (direction) arrow.style.rotate = `${TURNS[one.direction.toLowerCase()]}deg`;
    const heading = direction ? direction[0].toUpperCase() + direction.slice(1) : `Stop ${one.stop}`;
    const words = element('span', 'words', element('b', '', heading), ' ', ...lines, ...facts.flatMap((fact) => [element('small', '', fact), ' ']));
    const row = element(boards ? 'button' : 'div', 'side', arrow, words);
    if (boards) {
      row.type = 'button';
      row.onclick = () => {
        show('buses', corner.name);
        pick(one);
      };
    }
    return row;
  }

  /* 3. The buses and the name. */
  const ticks = () => [...$('stop-ticks').querySelectorAll('input')];
  const chosen = () => {
    const boxes = ticks();
    return boxes.length ? boxes.filter(({ checked }) => checked).map(({ value }) => value) : side.buses.filter(({ ends }) => !ends).map(({ bus }) => bus);
  };
  function count() {
    const none = !chosen().length;
    $('stop-save').disabled = none;
    $('stop-save').textContent = none ? 'Pick a bus' : editing ? 'Save changes' : 'Save stop';
  }

  function pick(one) {
    side = one;
    const before = known(side.stop);
    const boards = side.buses.filter(({ ends }) => !ends);
    const ends = side.buses.filter((bus) => bus.ends).map(({ bus }) => bus);
    if (large() && !editing) title.textContent = 'Save stop';
    $('stop-choice').hidden = !boards.length;
    $('stop-save').hidden = !boards.length;
    const several = boards.length > 1;
    const direction = way(side.direction);
    $('stop-which').hidden = !several;
    $('stop-which').textContent = `Which buses can you take ${direction || 'here'}?`;
    $('stop-only').hidden = several || !boards.length;
    $('stop-ticks').replaceChildren(
      ...(several ? boards : []).map((bus) => {
        const tick = element('input');
        tick.type = 'checkbox';
        tick.value = bus.bus;
        tick.checked = before ? before.buses.includes(bus.bus) : true;
        return element('label', 'tick', tick, plate(bus.bus), ' ', element('span', '', goes(bus, side)));
      }),
    );
    if (boards.length === 1) {
      const where = goes(boards[0], side);
      $('stop-only').replaceChildren(
        plate(boards[0].bus),
        ` ${side.timetable && !boards[0].destinations.length ? '' : `${where} `}is the only bus ${ends.length ? 'to board ' : ''}here${where === 'no trips today' ? ', with no trips today' : ''}.`,
      );
    }
    $('stop-facts').replaceChildren(
      ...(ends.length && boards.length ? [`${list(ends)} only ${ends.length > 1 ? 'end' : 'ends'} here, so you cannot board ${ends.length > 1 ? 'them' : 'it'}.`] : []),
      ...(side.timetable ? [] : ['Where these buses go is not known now. One of them may only end here.']),
    );
    for (const words of [...$('stop-facts').childNodes]) words.replaceWith(element('p', 'fine', words.textContent));
    $('stop-name').value = before?.name ?? nameFor(side.corner);
    if (!boards.length) return trouble('Every bus only ends its trip here, so there is none to board.', 'Find another stop', look);
    count();
  }
  $('stop-ticks').addEventListener('change', count);

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (step !== 'buses' || !side) return;
    trouble();
    const { stop } = side;
    try {
      await save({ stop, buses: chosen(), name: $('stop-name').value.trim() }, side);
      sheet.close();
      saved(stop, editing);
    } catch (error) {
      trouble(explain(error.message));
      $('stop-message').scrollIntoView({ block: 'nearest' });
    }
  };

  $('stop-back').onclick = () => {
    asked++;
    if (step === 'side' || corner.stops.length === 1) return look();
    show('side', large() ? 'Which side?' : corner.name);
    offer();
  };
  $('stop-close').onclick = () => sheet.close();
  // The keyboard covers half a phone, and what lies under it must still scroll into view.
  const fit = () => {
    const { height, offsetTop } = window.visualViewport;
    sheet.style.setProperty('--keyboard', `${Math.max(0, window.innerHeight - height - offsetTop)}px`);
  };
  window.visualViewport?.addEventListener('resize', fit);

  return {
    open() {
      typed = '';
      asked++;
      sheet.showModal();
      look();
    },
    change(stop) {
      asked++;
      editing = true;
      side = null;
      sheet.showModal();
      show('buses', 'Change buses');
      $('stop-choice').hidden = true;
      read(`bus/corner?stops=${stop}`, 'Reading the buses', (answer) => {
        sides = answer;
        pick(answer.sides[0]);
      });
    },
    close: () => sheet.close(),
  };
}
