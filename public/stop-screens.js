// A saved bus stop in the list and on its own screen. As with the routes, each part is made once and then filled
// again, because a bus glides only while its drawing stays in the page.
import { draw, road, roadDown, roadUpright } from './line.js';
import { bigNumber, drawing, element, note } from './screens.js';
import { clock } from './trains.js';
import { timed, way } from './stops.js';

/** The number of a bus, as it stands on the bus. */
export const plate = (bus, old) => element('span', old ? 'plate old' : 'plate', bus);
const whither = ({ destination }) => (destination ? `to ${destination}` : 'destination not known');

/** Which bus the big number is for. */
function aboard() {
  const node = element('p', 'aboard');
  return {
    node,
    show({ first, live, stale }) {
      node.hidden = !first;
      node.classList.toggle('old', stale && live.length > 0);
      if (first) node.replaceChildren(plate(first.bus, stale || !live.length), element('span', '', whither(first)));
    },
  };
}

/** In the largest text the later buses come after the words about the first. */
const between = (lead, node) => lead.querySelector('.rest')?.insertBefore(node, lead.querySelector('.then'));

/** One saved stop as a piece of road. Its link is laid over the whole block and says it in one sentence. */
export function stopBlock(large) {
  const words = element('span', 'aloud');
  const link = element('a', 'whole', words);
  const name = element('p', 'name');
  const buses = element('p', 'takes');
  const trouble = element('div');
  const corner = element('p', 'corner');
  const lead = bigNumber();
  const first = aboard();
  const svg = drawing();
  const notes = element('div', 'notes');
  const map = element('div', large ? 'stations' : 'road', svg);
  const top = element('div', 'top', name);
  const look = element('div', 'look', top);
  look.setAttribute('aria-hidden', 'true');
  if (large) {
    look.append(trouble, lead.node, map, notes);
    map.append(corner);
  } else {
    look.append(buses, trouble, map, notes);
    map.append(lead.node, first.node);
  }
  const node = element('li', 'route stop', link, look);

  return {
    node,
    show(view, width) {
      const { stop, live, stale } = view;
      link.href = `#stop-${stop.stop}`;
      words.textContent = view.spoken;
      name.textContent = stop.name;
      buses.replaceChildren(...stop.buses.map((bus) => plate(bus)), element('span', '', way(stop.direction)));
      trouble.replaceChildren(...(view.note ? [note('plain signal', 'signal', view.note)] : []));
      corner.textContent = stop.corner ?? `Stop ${stop.stop}`;
      lead.show(view.lead, view.none.slice(0, 1));
      first.show(view);
      notes.replaceChildren(...view.missing.map((line) => note('quiet', null, line)));
      if (large) {
        between(lead.node, first.node);
        const start = corner.offsetTop + parseFloat(getComputedStyle(corner).lineHeight) / 2;
        return draw(svg, roadUpright(start, map.offsetHeight));
      }
      // The corner's name stands over its square, or beside the stop's own name when a notice comes between and it fits there.
      if (view.note) top.append(corner);
      if (!view.note || corner.offsetTop > name.offsetTop + name.offsetHeight / 2) map.before(corner);
      draw(svg, road({ buses: live, hollow: stale }, width));
      // A clock time is wide, and "Now" low, so both go under the words about the bus.
      map.classList.remove('under');
      map.classList.toggle('under', !Number(view.lead?.big) || lead.node.offsetWidth + first.node.offsetWidth > width - 54);
    },
  };
}

/** The open stop: its next buses, on the road that leads to it. */
export function stopScreen() {
  const says = element('p', 'aloud');
  const trouble = element('div');
  const lead = bigNumber();
  const first = aboard();
  const svg = drawing();
  const corner = element('p', 'end');
  const list = element('ul');
  const down = element('div', 'strip road-down', svg, corner, list);
  const quiet = element('div', 'notes');
  const later = element('div');
  const facts = element('p', 'fine');
  const age = element('p', 'fine');
  for (const node of [lead.node, first.node]) node.setAttribute('aria-hidden', 'true');
  const node = element('div', '', trouble, says, lead.node, first.node, down, quiet, later, facts, age);

  const row = (bus, view, planned) =>
    element(
      'li',
      planned || view.stale ? 'old' : '',
      element('span', 'to', element('span', 'aloud', `${bus.bus} to `), bus.destination ?? 'Destination not known'),
      element('strong', '', planned ? '' : timed(bus, view)),
      element('small', '', clock(bus.at)),
    );

  return {
    node,
    age,
    show(view, large) {
      const { stop, live, planned } = view;
      says.textContent = view.spoken;
      trouble.replaceChildren(...(view.note ? [note('plain signal', 'signal', view.note)] : []));
      lead.show(view.lead, view.none);
      first.show(view);
      if (large && view.lead) between(lead.node, first.node);
      else lead.node.after(first.node);
      corner.textContent = stop.corner ?? `Stop ${stop.stop}`;
      const shown = live.length ? live : planned;
      list.replaceChildren(...shown.map((bus) => row(bus, view, !live.length)));
      down.hidden = !stop.listed;
      if (stop.listed) {
        const middle = (item) => item.offsetTop + item.offsetHeight / 2;
        const picture = { buses: shown, hollow: view.stale || !live.length };
        draw(svg, roadDown(picture, { top: middle(corner), rows: [...list.children].map(middle), height: down.offsetHeight, scale: large ? 1.4 : 1 }));
      }
      quiet.replaceChildren(...view.never.map((line) => note('quiet', null, line)));
      const rest = live.length ? stop.quiet.map(({ bus }) => planned.find((one) => one.bus === bus)).filter(Boolean) : [];
      later.replaceChildren(
        ...(rest.length
          ? [
              element('h2', '', view.stale ? 'By the timetable' : 'Not live, by the timetable'),
              element('ul', 'next', ...rest.map((bus) => element('li', '', element('span', '', `${bus.bus} to ${bus.destination ?? 'destination not known'}`), element('strong', 'old', clock(bus.at, true))))),
            ]
          : []),
      );
      const heading = way(stop.direction);
      facts.textContent = `Stop ${stop.stop}${heading ? `, ${heading}` : ''}.${
        !live.length && planned.length ? ' These are timetable times. A bus shows here as live once Metro lists it.' : ''
      }`;
    },
  };
}
