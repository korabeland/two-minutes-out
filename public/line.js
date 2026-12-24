// The route line, drawn as on a metro map. Data in, SVG out: it reads nothing and knows no screen, so any
// page can use it together with line.css.
//
// A route is { legs: [{ lines: ['RD'], stops: ['A', 'B'] }], endsLine, broken: ['RD'], quiet, hollow, trains }.
// Lines in `broken` are dashed, `quiet` draws them all gray, `hollow` outlines the trains.
//
// A bus stop is { buses: [{ id, bus: 'D50', minutes }], hollow }: a road with a square where the stop is.

export const LINES = { RD: 'Red', OR: 'Orange', SV: 'Silver', BL: 'Blue', YL: 'Yellow', GR: 'Green' };

/** Width of each line in a bundle of one, two or three, where the rider is aboard and elsewhere. */
const RIDE = [14, 8, 6];
const BESIDE = [6, 3.7, 2.8];
const TRAIN = { long: 36, across: 20 };

const text = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
const lengths = (points) => points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));

const toward = ([x, y], [tx, ty], share) => [x + (tx - x) * share, y + (ty - y) * share];

/** Each corner of `points` as the curve it is drawn as: where it begins, the corner itself, where it ends. */
function curves(points, radius) {
  const sides = lengths(points);
  return points.slice(1, -1).map((corner, i) => {
    const cut = Math.min(Array.isArray(radius) ? radius[i] : radius, sides[i] / 2, sides[i + 1] / 2);
    return [toward(corner, points[i], cut / sides[i]), corner, toward(corner, points[i + 2], cut / sides[i + 1])];
  });
}

/** SVG path text through `points` with rounded corners, moved `aside` to its right. `radius` may be a list, one for each corner. */
export function path(points, aside = 0, radius = 16) {
  const normals = points.slice(1).map(([x, y], i) => {
    const [dx, dy] = [x - points[i][0], y - points[i][1]];
    const length = Math.hypot(dx, dy);
    return [-dy / length, dx / length];
  });
  const moved = points.map(([x, y], i) => {
    const a = normals[Math.max(0, i - 1)];
    const b = normals[Math.min(normals.length - 1, i)];
    const m = aside / (1 + a[0] * b[0] + a[1] * b[1]);
    return [x + m * (a[0] + b[0]), y + m * (a[1] + b[1])];
  });
  const corners = curves(moved, radius).map(([begins, corner, ends]) => `L${text(begins)}Q${text(corner)} ${text(ends)}`);
  return `M${text(moved[0])}${corners.join('')}L${text(moved.at(-1))}`;
}

/** The line that `path` draws, for a train to travel: its `length`, the place at a distance along it, and the distance at which it first comes `down` to a height. */
export function track(points, radius) {
  const steps = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  const places = [
    points[0],
    ...curves(points, radius).flatMap(([begins, corner, ends]) => steps.map((t) => toward(toward(begins, corner, t), toward(corner, ends, t), t))),
    points.at(-1),
  ];
  const upTo = [0];
  for (const side of lengths(places)) upTo.push(upTo.at(-1) + side);
  const length = upTo.at(-1);
  return {
    length,
    at(distance) {
      const s = Math.max(0, Math.min(length, distance));
      const i = Math.max(1, upTo.findIndex((so) => so >= s));
      const [from, to] = [places[i - 1], places[i]];
      return {
        at: toward(from, to, (s - upTo[i - 1]) / (upTo[i] - upTo[i - 1] || 1)),
        turn: (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI,
      };
    },
    down(height) {
      const i = places.findIndex(([, y]) => y >= height);
      if (i < 1) return i ? length : 0;
      const [above, below] = [places[i - 1][1], places[i][1]];
      return upTo[i - 1] + ((upTo[i] - upTo[i - 1]) * (height - above)) / (below - above);
    },
  };
}

/** The point at a share, 0 to 1, of the way along `points`. */
export function along(points, share) {
  const sides = lengths(points);
  let left = sides.reduce((sum, side) => sum + side, 0) * share;
  let i = 0;
  while (i < sides.length - 1 && left > sides[i]) left -= sides[i++];
  return toward(points[i], points[i + 1], left / sides[i]);
}

/** The parallel strokes of one or more lines along the same points. */
function bundle(route, lines, points, { ride, broken, radius }) {
  const shown = lines.length ? lines : [null];
  const width = (ride ? RIDE : BESIDE)[Math.min(shown.length, 3) - 1];
  return shown.map((line, i) => ({
    d: path(points, (i - (shown.length - 1) / 2) * (width + 1), radius),
    line: route.quiet ? null : line,
    width,
    dash: broken ? (ride ? '14 7' : '10 8') : null,
  }));
}

const isBroken = (route, lines) => !route.quiet && lines.some((line) => route.broken?.includes(line));
/** A ring grows across a bundle, so that it holds every line of it. */
const grown = (leg) => (leg.lines.length > 1 ? 4 : 0);

/** A route going right and one step down, as a block of the saved routes. */
export function across(route, width) {
  const from = Math.min(210, width * 0.448);
  return stepped(route, width, { from, bend: from + 30, drop: 48, to: width - 51, y: 17, ring: 12, radius: 16 });
}

/** The same shape, larger, for a route that is being made. `open` dashes the rings while a station is still to be chosen. */
export function sketch(route, width) {
  const from = width * 0.178;
  return stepped(route, width, { from, bend: from + width * 0.254, drop: 66, to: width * 0.814, y: 17, ring: 13, radius: 20 });
}

function stepped(route, width, { from, bend, drop, to, y, ring, radius }) {
  const { legs } = route;
  const [first] = legs;
  const low = y + drop;
  const turn = bend + drop + 16;
  const ends = [...legs.slice(1).map((_, i) => turn + (i * (to - turn)) / (legs.length - 1)), to];
  const delayed = isBroken(route, first.lines);
  const strokes = bundle(route, first.lines, [[-10, y], [from, y]], { broken: delayed });
  const dots = [];
  const rings = [];
  legs.forEach((leg, i) => {
    const points = i ? [[ends[i - 1], low], [ends[i], low]] : [[from, y], [bend, y], [bend + drop, low], [ends[0], low]];
    strokes.push(...bundle(route, leg.lines, points, { ride: true, radius, broken: i > 0 && isBroken(route, leg.lines) }));
    const hops = leg.stops.length - 1;
    const gap = lengths(points).reduce((sum, side) => sum + side, 0) / hops;
    // Closer dots than this run together and no longer read as stations.
    if (leg.lines.length === 1 && gap >= 9)
      for (let n = 1; n < hops; n++) dots.push({ at: along(points, n / hops), r: 3 });
    if (i) rings.push({ at: [ends[i - 1], low], rx: ring * 0.72, ry: ring * 0.72 + (grown(leg) || grown(legs[i - 1])) / 2, kind: 'small' });
  });
  if (!route.endsLine) strokes.push(...bundle(route, legs.at(-1).lines, [[to, low], [width + 10, low]], {}));
  const kind = route.open ? 'open' : undefined;
  rings.push(
    { at: [from, y], rx: ring, ry: ring + grown(first) / 2, kind },
    { at: [to, low], rx: ring, ry: ring + grown(legs.at(-1)) / 2, kind },
  );

  const half = TRAIN.long / 2;
  let edge = Infinity;
  const trains = (route.trains ?? []).flatMap(({ id, minutes }, i) => {
    // 13 to a minute; a far first train waits at the side of the screen, where it can still be seen.
    let x = from - ring - half - 3 - minutes * 13;
    if (i === 0) x = Math.max(x, half + 6);
    x = Math.min(x, edge - TRAIN.long - 3);
    if (x < -half) return [];
    edge = x;
    return [{ id, at: [x, y], turn: 0 }];
  });
  return {
    width,
    height: low + ring + 5,
    strokes,
    dots,
    rings,
    trains,
    hollow: route.hollow,
    /** Where words can go: the first ring, the last one, and the end of the slope between them. */
    at: { from: [from, y], to: [to, low], slope: bend + drop, ring },
  };
}

/** A route going straight down past `rows`, the heights of its first station, its changes and its last. */
export function upright(route, rows, height) {
  const x = 16;
  const { legs } = route;
  const strokes = legs.flatMap((leg, i) =>
    bundle(route, leg.lines, [[x, rows[i]], [x, rows[i + 1]]], { ride: true, broken: isBroken(route, leg.lines) }),
  );
  if (!route.endsLine) strokes.push(...bundle(route, legs.at(-1).lines, [[x, rows.at(-1)], [x, height]], { ride: true }));
  const rings = rows.map((y, i) => {
    const inside = i > 0 && i < rows.length - 1;
    const r = inside ? 9 : 12;
    return { at: [x, y], rx: r + grown(legs[Math.min(i, legs.length - 1)]) / 2, ry: r, kind: inside ? 'small' : undefined };
  });
  return { width: 32, height, strokes, dots: [], rings, trains: [], hollow: route.hollow };
}

const SIDE = 44;
const MAIN = 74;

/**
 * Every station of a route, top to bottom. `rows` holds each station's height in the order of the stations:
 * `before` of them, then the route's own, then those after it. A train's `row` is a place in that list, such
 * as 2.5 between the third and the fourth.
 */
export function strip(route, rows, before, height) {
  const { legs } = route;
  const own = legs.reduce((sum, leg) => sum + leg.stops.length - 1, 0);
  const [start, end] = [rows[before], rows[before + own]];
  const [first, last] = [legs[0], legs.at(-1)];
  const approach = [[SIDE, 0], [SIDE, start - 36], [MAIN, start - 6], [MAIN, start]];
  const exit = [[MAIN, end], [MAIN, end + 6], [SIDE, end + 36], [SIDE, height]];
  // At the end of a line there is nothing before the first station, or after the last.
  const strokes = before ? bundle(route, first.lines, approach, { broken: isBroken(route, first.lines), radius: 10 }) : [];
  const beyond = rows.length > before + own + 1;
  const dots = [];
  const rings = [];
  const beside = (y, leg) =>
    dots.push({ at: [SIDE, y], r: 4.5, line: route.quiet || leg.lines.length !== 1 ? null : leg.lines[0] });
  rows.slice(0, before).forEach((y) => beside(y, first));
  let at = before;
  legs.forEach((leg, i) => {
    const next = at + leg.stops.length - 1;
    strokes.push(
      ...bundle(route, leg.lines, [[MAIN, rows[at]], [MAIN, rows[next]]], { ride: true, broken: i > 0 && isBroken(route, leg.lines) }),
    );
    for (let n = at + 1; n < next; n++) dots.push({ at: [MAIN, rows[n]], r: 3.4 });
    if (i) rings.push({ at: [MAIN, rows[at]], rx: 9.4 + Math.max(grown(leg), grown(legs[i - 1])) / 2, ry: 9.4, kind: 'small' });
    at = next;
  });
  if (beyond) strokes.push(...bundle(route, last.lines, exit, { radius: 10 }));
  rows.slice(before + own + 1).forEach((y) => beside(y, last));
  rings.push({ at: [MAIN, start], rx: 13 + grown(first) / 2, ry: 13 }, { at: [MAIN, end], rx: 13 + grown(last) / 2, ry: 13 });

  const level = (row) => {
    const i = Math.max(0, Math.min(rows.length - 2, Math.floor(row)));
    return rows[i] + (rows[i + 1] - rows[i]) * (row - i);
  };
  const trains = (route.trains ?? []).flatMap(({ id, row }) => {
    const y = level(row);
    // Past either end of the drawing there is no line to be on.
    if (y < (before ? TRAIN.long / 2 : start) || y > (beyond ? height - TRAIN.long / 2 : end)) return [];
    const points = y <= start ? approach : y >= end ? exit : [[MAIN, start], [MAIN, end]];
    const i = Math.max(1, points.findIndex(([, py]) => y <= py));
    const [[ax, ay], [bx, by]] = [points[i - 1], points[i]];
    const x = ax + ((bx - ax) * (y - ay)) / (by - ay);
    return [{ id, at: [x, y], turn: (Math.atan2(by - ay, bx - ax) * 180) / Math.PI, across: 22 }];
  });
  return { width: 104, height, strokes, dots, rings, trains, hollow: route.hollow };
}

/** The gray line with two open rings that stands where nothing is saved yet. */
export function blank(width) {
  const s = width / 393;
  const points = [[-10, 20], [120 * s, 20], [120 * s + 120, 140], [width + 10, 140]];
  return {
    width,
    height: 160,
    strokes: [{ d: path(points, 0, 22), line: null, width: 14 }],
    dots: [],
    rings: [
      { at: [92 * s, 20], rx: 15, ry: 15, kind: 'open' },
      { at: [120 * s + 180, 140], rx: 15, ry: 15, kind: 'open' },
    ],
    trains: [],
    at: { on: [92 * s, 20], off: [120 * s + 180, 140] },
  };
}

const ROAD = 14;
const BUS = { long: 44, across: 22 };
/** A bus is as long as its number needs. */
const busSize = (bus, scale = 1) => ({ long: (BUS.long + Math.max(0, bus.length - 3) * 10) * scale, across: BUS.across * scale });
const paved = (points, dashes = points, dash = 7) => [
  { d: path(points), line: 'ink', width: ROAD },
  { d: path(dashes), line: 'paper', width: 1.8, dash: `${dash} ${dash}` },
];
const square = (at, half) => ({ at, rx: half, ry: half, corner: 3 });

/** The road to a bus stop, left to right, with the buses on their way as far as they fit. The road itself runs on to `end`. */
export function road(stop, width, end = width) {
  const y = 16;
  const x = width - 55;
  let edge = x - 14;
  const trains = stop.buses.flatMap(({ id, bus, minutes }, i) => {
    const size = busSize(bus);
    const half = size.long / 2 + 4;
    let at = x - 18 - size.long / 2 - minutes * 14;
    // A far first bus waits at the side of the screen, as a far first train does.
    if (i === 0) at = Math.max(at, half + 4);
    at = Math.min(at, edge - half);
    if (at < half + 4) return [];
    edge = at - half;
    return [{ id, at: [at, y], turn: 0, label: bus, ...size }];
  });
  return { width, height: 32, strokes: paved([[-10, y], [end + 10, y]]), dots: [], rings: [square([x, y], 12)], trains, hollow: stop.hollow };
}

/** The road from a bus stop at `top` straight down, with one bus at each of the heights in `rows`. */
export function roadDown(stop, { top, rows, height, scale = 1 }) {
  const x = 46;
  // Between any two buses the road shows the same dashes, with one in the middle.
  const apart = rows.length > 1 ? rows[1] - rows[0] : height;
  const dash = apart / 2 / Math.max(1, Math.round(apart / 14));
  const from = ((rows[0] ?? height) - apart / 2 - dash / 2 - top) % (2 * dash);
  const trains = stop.buses.map(({ id, bus }, i) => ({ id: `${id}-${scale}`, at: [x, rows[i]], turn: 0, label: bus, ...busSize(bus, scale) }));
  return { width: 92, height, strokes: paved([[x, top], [x, height]], [[x, top + from], [x, height]], dash), dots: [], rings: [square([x, top], 13)], trains, hollow: stop.hollow };
}

/** The same road without its buses, for the largest text, where the words say all of them. */
export const roadUpright = (top, height) => ({
  width: 32,
  height,
  strokes: paved([[16, top], [16, height]]),
  dots: [],
  rings: [square([16, top], 12)],
  trains: [],
});

const node = (tag, attributes, children = []) => {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) if (value != null) made.setAttribute(name, value);
  made.append(...children);
  return made;
};
const color = (line) => `var(--line-${Object.hasOwn(LINES, line ?? '') || line === 'ink' || line === 'paper' ? line : 'none'})`;

/** A train points where it goes; a bus carries its number, on a patch of paper that parts it from the road. */
const vehicle = ({ long: w = TRAIN.long, across: h = TRAIN.across, label }) =>
  label === undefined
    ? node('g', { class: 'train' }, [
        node('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: h * 0.42 }),
        node('path', { d: `M${w * 0.12} ${-h * 0.2}l${h * 0.2} ${h * 0.2}l${-h * 0.2} ${h * 0.2}` }),
      ])
    : node('g', { class: 'train bus' }, [
        node('rect', { x: -w / 2 - 3, y: -h / 2 - 3, width: w + 6, height: h + 6, rx: h * 0.36 }),
        node('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: h * 0.27 }),
        node('text', { y: h * 0.24, 'font-size': h * 0.68 }, [label]),
      ]);

const drawn = new WeakMap();

/**
 * Puts a drawing into `svg`. The same <svg> must be used each time, so that its trains glide to where they are now.
 * A train keeps the size it was made with; one of another size needs another id.
 */
export function draw(svg, picture) {
  const { width, height, strokes, dots, rings, trains, hollow } = picture;
  const still = JSON.stringify([width, height, strokes, dots, rings]);
  let known = drawn.get(svg);
  if (!known) {
    known = { trains: node('g', {}), byId: new Map() };
    drawn.set(svg, known);
    svg.classList.add('line-map');
    svg.setAttribute('aria-hidden', 'true');
  }
  if (known.still !== still) {
    known.still = still;
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.replaceChildren(
      ...strokes.flatMap(({ d, line, width: w, dash, edge = 2.5 }) => [
        ...(line === 'YL' ? [node('path', { d, stroke: 'var(--line-YL-edge)', 'stroke-width': w + edge, 'stroke-dasharray': dash })] : []),
        node('path', { d, stroke: color(line), 'stroke-width': w, 'stroke-dasharray': dash }),
      ]),
      ...dots.map(({ at: [cx, cy], r, line }) =>
        node('circle', { cx, cy, r, class: 'dot', ...(line !== undefined && { stroke: color(line), 'stroke-width': 2.2 }) }),
      ),
      ...rings.map(({ at: [x, y], rx, ry, kind, corner = Math.min(rx, ry) }) =>
        node('rect', { x: x - rx, y: y - ry, width: 2 * rx, height: 2 * ry, rx: corner, class: kind ? `ring ${kind}` : 'ring' }),
      ),
      known.trains,
    );
  }
  known.trains.setAttribute('class', hollow ? 'hollow' : '');
  const gone = new Set(known.byId.keys());
  for (const { id, at: [x, y], turn, old, ...shape } of trains) {
    let train = known.byId.get(id);
    if (!train) known.byId.set(id, (train = vehicle(shape)));
    train.classList.toggle('hollow', Boolean(old));
    // Placed before it joins the page, so a new train appears where it is instead of gliding there.
    train.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${Math.round(turn)}deg)`;
    if (!train.isConnected || train.parentNode !== known.trains) known.trains.append(train);
    gone.delete(id);
  }
  for (const id of gone) {
    known.byId.get(id).remove();
    known.byId.delete(id);
  }
}
