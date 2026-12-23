// The sheet that makes a new route. The line draws itself once both stations are picked.
import { draw, sketch } from './line.js';
import { element } from './screens.js';
import { journey } from './words.js';

const $ = (id) => document.getElementById(id);

/** `api` asks the server, `save` keeps the route, `saved` follows once the sheet is closed, `explain` words an error. */
export function addSheet({ api, save, saved, explain }) {
  const sheet = $('add');
  const form = $('add-form');
  const art = $('add-art');
  const boxes = [$('from-box'), $('to-box')];
  const [on, off] = [art.querySelector('.on'), art.querySelector('.off')];
  let way = null;
  let asked = 0;

  const say = (error) => {
    $('add-message').textContent = error ? explain(error) : '';
    $('add-message').hidden = !error;
  };

  function paint() {
    const width = art.clientWidth;
    // Out of sight while a station is looked for.
    if (!width) return;
    const [from, to] = boxes.map((box) => box.querySelector('[role=combobox]').value);
    on.textContent = way?.from ?? (boxes[0].value ? from : 'Get on');
    off.textContent = way?.to ?? (boxes[1].value ? to : 'Get off');
    const picture = sketch(way ?? { legs: [{ lines: [], stops: ['', ''] }], endsLine: false, open: true }, width);
    draw(art.querySelector('svg'), picture);
    const { from: start, to: stop, slope, ring } = picture.at;
    art.classList.toggle('chosen', Boolean(way));
    art.style.setProperty('--on-x', `${Math.max(20, Math.min(start[0] - ring, width - 20 - on.offsetWidth))}px`);
    art.style.setProperty('--on-y', `${start[1] - ring - 5}px`);
    art.style.setProperty('--off-y', `${stop[1] - ring - 5}px`);
    // A long name would run into the slope of the line, so it goes under it.
    art.classList.remove('low');
    art.classList.toggle('low', off.offsetWidth > width - 20 - slope);
    $('add-takes').textContent = way ? `${journey(way)} On its own screen, the arrows turn it around for the way home.` : '';
  }

  async function picked() {
    const mine = ++asked;
    way = null;
    say();
    paint();
    const [from, to] = boxes.map((box) => box.value);
    if (!from || !to) return;
    if (from === to) return say('same_station');
    try {
      const found = await api(`way?${new URLSearchParams({ from, to })}`);
      if (mine !== asked) return;
      way = found;
      paint();
    } catch (error) {
      if (mine === asked) say(error.message);
    }
  }

  // Typing after a pick takes the pick back without a change event, so both are followed.
  for (const box of boxes)
    for (const type of ['change', 'input'])
      box.addEventListener(type, () => {
        const now = boxes.map((one) => one.value).join();
        if (now === form.dataset.pair) return;
        form.dataset.pair = now;
        picked();
      });

  // The keyboard covers half a phone, so an open list gets the room of the drawing.
  const fit = () => {
    const open = boxes.find((box) => box.querySelector('[aria-expanded=true]'));
    if (sheet.classList.toggle('picking', Boolean(open)) === false) return paint();
    const below = open.getBoundingClientRect().bottom;
    const { height, offsetTop } = window.visualViewport ?? { height: window.innerHeight, offsetTop: 0 };
    sheet.style.setProperty('--list-height', `${Math.max(120, height + offsetTop - below - 16)}px`);
  };
  const lists = new MutationObserver(fit);
  for (const box of boxes) {
    lists.observe(box.querySelector('[role=combobox]'), { attributeFilter: ['aria-expanded'] });
    // Lets go of the keyboard, which otherwise stays over the drawing and the button.
    box.querySelector('[role=listbox]').addEventListener('click', () => setTimeout(() => box.querySelector('[role=combobox]').blur()));
  }
  window.visualViewport?.addEventListener('resize', fit);
  window.addEventListener('resize', () => sheet.open && paint());

  form.onsubmit = async (event) => {
    event.preventDefault();
    const [from, to] = boxes.map((box) => box.value);
    if (!from || !to) return say('no_stations');
    say();
    try {
      await save({ from, to, name: $('name').value });
      sheet.close();
      saved({ from, to });
    } catch (error) {
      say(error.message);
    }
  };
  $('add-close').onclick = () => sheet.close();

  return {
    fill(stations) {
      for (const box of boxes) {
        box.querySelector('[role=listbox]').replaceChildren(
          ...stations.map(({ code, name }) => {
            const option = element('div', '', name);
            option.setAttribute('role', 'option');
            option.dataset.value = code;
            return option;
          }),
        );
        box.refresh();
      }
    },
    open() {
      // Not form.reset(): the lists answer it a moment later by closing, under a person already typing.
      $('name').value = '';
      for (const box of boxes) box.clear();
      form.dataset.pair = ',';
      way = null;
      asked++;
      say();
      sheet.showModal();
      paint();
    },
    close: () => sheet.close(),
  };
}
