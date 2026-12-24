// The map behind the landing page. Six lines come in together, and each turns off where the page tells of it, with
// one train that keeps up with the reader. The words are laid out first; the lines are then drawn around them.
import { draw, path, road, track } from './line.js';

/** The drawing by page width, in pixels. The styles in landing.css change at the same widths. */
const SIZES = [
  { from: 900, line: 20, pitch: 28, left: 64, ride: 28, ring: 23, long: 62, across: 31, step: 70, rise: 70, beside: 66, clear: 44, bend: 36, dot: 4, frame: 40, button: 340, under: 34 },
  { from: 600, line: 14, pitch: 18, left: 26, ride: 20, ring: 16, long: 40, across: 22, step: 40, rise: 36, beside: 26, clear: 30, bend: 24, dot: 3, frame: 26, button: 262, under: 26 },
  { from: 350, line: 10, pitch: 13, left: 14, ride: 14, ring: 12, long: 28, across: 16, step: 24, rise: 22, beside: 16, clear: 20, bend: 16, dot: 2.2, frame: 18, button: 262, under: 26 },
  { from: 0, line: 10, pitch: 12, left: 14, ride: 14, ring: 12, long: 28, across: 16, step: 24, rise: 22, beside: 16, clear: 20, bend: 16, dot: 2.2, frame: 18, button: 262, under: 26 },
];
/** Left to right as they run down the page. The rightmost turns off first, so no line crosses another. */
const ORDER = ['OR', 'SV', 'YL', 'BL', 'RD', 'GR'];
/** Stations between the two that are named. */
const BETWEEN = { GR: 7, BL: 2 };
/** The sample bus stop's buses, drawn by the app's own road. */
const BUSES = [{ id: 'first', bus: 'D50', minutes: 4 }, { id: 'second', bus: 'D5X', minutes: 9 }];
/** How far each train runs ahead of the reader or behind, as a share of the screen's height, so that they do not move as one. */
const LEAD = { OR: -0.05, SV: 0.13, YL: -0.2, BL: 0.02, RD: -0.13, GR: 0.1 };

const page = document.querySelector('.lp-page');
const svg = page.querySelector('.lp-lines');
const find = (selector, within = page) => within.querySelector(selector);
const all = (selector, within = page) => [...within.querySelectorAll(selector)];
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** The size in use, the drawing without its trains, and each line's way for its train. Null while the page is hidden. */
let map = null;
/** How far along its line each train is. */
let places = {};

/** Where an element is on the page. */
function box(element) {
  const { left, top } = page.getBoundingClientRect();
  return shifted(element.getBoundingClientRect(), left, top);
}
/** Where an element's words are: a paragraph is wider than its lines of text. */
function words(element) {
  const { left, top } = page.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(element);
  return [...range.getClientRects()].map((rect) => shifted(rect, left, top));
}
const shifted = (rect, x, y) => ({ left: rect.left - x, top: rect.top - y, right: rect.right - x, bottom: rect.bottom - y });

/**
 * The road of the section's bus stop, from `from` on past `to`, with the stop's square at `at`. It is drawn at the
 * app's size and enlarged as a whole, to keep its shape beside the wider lines of a wide page.
 */
function roadTo(section, { from, at, level, to, scale }) {
  const svg = find('.lp-road', section);
  const rail = box(svg.parentElement);
  // The road begins 10 to the left of its drawing and puts its square 55 short of the width it is given.
  const left = from + 10 * scale;
  const picture = road({ buses: BUSES }, (at - left) / scale + 55, (to - left) / scale);
  draw(svg, picture);
  svg.setAttribute('viewBox', `0 0 ${picture.width} ${picture.height}`);
  svg.style.cssText = `left: ${left - rail.left}px; top: ${level - rail.top - 16 * scale}px; width: ${picture.width * scale}px; height: ${picture.height * scale}px`;
}

/** What `path` cuts off a corner that turns by 45 degrees, for an arc of this radius. */
const cut = (radius) => radius * Math.tan(Math.PI / 8);

/** Even dashes that fill the way from one point to another, with a gap at each end. `piece` is about how long each is. */
function dashes([x, y], [tx, ty], piece, gap) {
  const room = Math.hypot(tx - x, ty - y);
  const pieces = Math.max(2, Math.round((room + gap) / (piece + gap)));
  const at = (distance) => [x + ((tx - x) * distance) / room, y + ((ty - y) * distance) / room];
  return { d: path([at(gap), at(room - gap)]), dash: `${(room - gap * (pieces + 1)) / pieces} ${gap}` };
}

function layOut() {
  const width = page.offsetWidth;
  if (!width) {
    map = null;
    places = {};
    page.classList.remove('drawn');
    return;
  }
  const size = SIZES.find(({ from }) => width >= from);
  const { line, pitch, ring, long, step, clear } = size;
  const column = (i) => size.left + line / 2 + i * pitch;
  const rightOf = (i) => column(i) + line / 2;
  const sections = ORDER.map((name) => all(`[data-line='${name}']`).find((section) => section.offsetHeight));
  sections.forEach((section, i) => section.style.setProperty('--in', `${rightOf(width < 900 ? Math.min(i, 4) : 4) + size.beside}px`));

  // The slope is a line on which left and top add up to the same number. This one passes just clear of the opening words.
  const button = all('.lp-act .btn').map(box).find(({ right, left }) => right > left);
  const opening = [
    ...[find('h1'), find('.lp-lede'), find('.lp-act .lp-note')].flatMap(words),
    button,
    { right: button.left + size.button, bottom: button.bottom + size.under },
  ];
  const nearest = Math.max(...opening.map(({ right, bottom }) => right + bottom)) + clear + (line / 2) * Math.SQRT2;
  const slope = (i) => nearest + i * pitch * Math.SQRT2;

  // The first stop starts below the slope, and the words beside the upright lines below the bend.
  const first = sections.at(-1);
  const below = slope(5) + (line / 2) * Math.SQRT2 + clear;
  const heading = box(find('h2', first));
  const short = [
    ...all('.lp-num b, .lp-rail span, h2, .lp-say p:not(.aloud)', first).map(box).map(({ left, top }) => below - left - top),
    ...(heading.left < rightOf(4) + size.beside * 3 ? [slope(4) - column(4) - heading.top] : []),
  ];
  // Measured where it stands. Without its margin the page would be shorter for a moment, and Safari would move the view
  // of a reader at the end of it. Less than a pixel is let be, or rounding could keep the page changing for ever.
  const more = Math.max(...short);
  if (Math.abs(more) >= 1) first.style.marginTop = `${Math.round((parseFloat(first.style.marginTop) || 0) + more)}px`;

  const edge = page.parentElement.offsetWidth + 40;
  const picture = { width, height: page.offsetHeight, strokes: [], dots: [], rings: [] };
  const ways = {};
  // Last to first, so that a line further left lies over the others where they are close.
  for (const [i, name] of [...ORDER.entries()].reverse()) {
    const section = sections[i];
    const x = column(i);
    const start = [edge + 120, slope(i) - edge - 120];
    const bend = [x, slope(i) - x];
    const outer = cut(size.bend + (5 - i) * pitch);
    const inner = cut(size.bend);
    const stroke = (more) => ({ line: name, width: line, edge: line * 0.22, ...more });
    /** What is drawn over the line itself. */
    const over = [];
    /** Down the page and, one step to the right, level with `y`. */
    const turnOff = (y) => [start, bend, [x, y - step], [x + step, y]];
    let points;
    let radius = [outer, inner, inner];
    let level;
    /** Where the train waits, as a distance along the line. */
    let stop;
    /** Over how much of the screen's height the train runs the level part. */
    let during = 0.3;

    if (name === 'OR') {
      const target = all('.lp-go', section).map(box)[0];
      level = (target.top + target.bottom) / 2;
      points = [...turnOff(level), [target.left + 30, level]];
      const room = target.left - x - step > long + 20;
      stop = (way) => (room ? way.length - 38 - long / 2 : way.down(level - step - long / 2 - 4));
    } else if (name === 'SV') {
      // The train's line ends at a station, and the road to the bus stop goes on from there.
      const [on, at] = all('.lp-rail i', section).map((place) => box(place).left);
      level = box(find('.lp-rail i', section)).top;
      points = [...turnOff(level), [on, level]];
      picture.rings.push({ at: [on, level], rx: ring, ry: ring });
      stop = (way) => way.length - ring - long / 2 - 5;
      roadTo(section, { from: on + ring * 1.6, at, level, to: edge, scale: ring / 12 });
    } else if (name === 'YL') {
      const frame = box(find('.lp-frame', section));
      level = frame.bottom;
      points = [...turnOff(level), [frame.right, level], [frame.right, frame.top], [frame.left, frame.top], [frame.left, level]];
      radius = [outer, inner, inner, size.frame, size.frame, size.frame];
      during = 0.62;
      stop = (way) => way.length - (level - frame.top) - (frame.right - frame.left) / 2;
    } else {
      const [on, off] = all('.lp-rail i', section).map((place) => box(place).left);
      level = box(find('.lp-rail i', section)).top;
      const broken = name === 'RD';
      points = [...turnOff(level), [broken ? on : edge, level]];
      if (name === 'GR') {
        // It leaves the slope by itself, just before its own stop.
        const own = Math.max(slope(i) - level + step + size.rise, rightOf(4) + pitch - line / 2);
        points = [start, [own, slope(i) - own], [own, level - step], [own + step, level], [edge, level]];
        radius = inner;
      }
      if (broken) {
        over.push(stroke({ ...dashes([on + ring, level], [off - ring, level], size.ride * 1.58, size.ride * 0.72), width: size.ride }));
        over.push(stroke({ d: path([[off, level], [edge, level]]) }));
      } else {
        over.push(stroke({ d: path([[on, level], [off, level]]), width: size.ride }));
        const between = BETWEEN[name];
        for (let n = 1; n <= between; n++) picture.dots.push({ at: [on + ((off - on) * n) / (between + 1), level], r: size.dot });
      }
      picture.rings.push(...[on, off].map((at) => ({ at: [at, level], rx: ring, ry: ring })));
      stop = (way) => {
        const turned = way.down(level);
        return turned + on - ring - long / 2 - 5 - way.at(turned).at[0];
      };
    }
    picture.strokes.push(stroke({ d: path(points, 0, radius) }), ...over);
    const way = track(points, radius);
    const wait = stop(way);
    ways[name] = { way, level, turned: Math.min(way.down(level), wait), stop: wait, during };
  }
  map = { size, picture, ways };
  page.classList.add('drawn');
  page.dispatchEvent(new Event('drawn'));
  if (still.matches) move();
  else run();
}

/** How far along its line a train belongs while the page is scrolled this far. */
function goal(name, { top, height, most }) {
  const { way, level, turned, stop, during } = map.ways[name];
  if (still.matches) return turned + (stop - turned) * (name === 'YL' ? 1 : 0.35);
  const share = 0.72 + LEAD[name] * 0.9;
  let y = top + height * share;
  // The last stops may be too low to scroll to their usual height, so their trains catch up near the end of the page.
  const short = level + height * during - (most + height * share);
  const near = height * 0.7;
  if (short > 0) y += short * Math.max(0, Math.min(1, (top - most + near) / near));
  if (y < level) return Math.min(way.down(y), turned);
  return turned + (stop - turned) * Math.min(1, (y - level) / (height * during));
}

let frame = 0;
let last = 0;
function run() {
  frame ||= requestAnimationFrame(function next(now) {
    frame = move(now) ? requestAnimationFrame(next) : 0;
    if (!frame) last = 0;
  });
}

/** Brings every train nearer to its goal, or right to it for a reader who wants less motion. Says whether any is still on its way. */
function move(now = 0) {
  if (!map) return false;
  const passed = Math.min(64, last ? now - last : 16);
  last = now;
  const view = { top: Math.max(0, -page.getBoundingClientRect().top), height: innerHeight, most: page.offsetHeight - innerHeight };
  let moving = false;
  const trains = ORDER.map((name) => {
    const { way, turned } = map.ways[name];
    const to = goal(name, view);
    const from = places[name] ?? 0;
    const far = Math.abs(to - from);
    if (still.matches || far < 0.4) places[name] = to;
    else {
      places[name] = from + (to - from) * (1 - Math.exp(-passed / (far > 900 ? 260 : 190)));
      moving = true;
    }
    const { long, across } = map.size;
    return { id: `${name}-${long}`, ...way.at(places[name]), long, across, old: name === 'BL' && places[name] >= turned - 2 };
  });
  draw(svg, { ...map.picture, trains });
  countDown();
  return moving;
}

/** The minutes at the first stop fall as its train comes nearer. */
function countDown() {
  const { turned, stop } = map.ways.GR;
  const done = still.matches || stop <= turned ? 0 : (places.GR - turned) / (stop - turned);
  const minutes = done < 0.3 ? 3 : done < 0.72 ? 2 : 1;
  const number = find('.lp-first .lp-num b');
  if (number.textContent === String(minutes)) return;
  number.textContent = minutes;
  find('.lp-first .lp-num small').textContent = `then ${minutes + 6}, ${minutes + 12}`;
}

/** The page waits this long for its typeface, so that its large words do not jump. */
const PATIENCE = 1000;
let typeface;
let due = 0;
/** Drawing moves the first stop, which is a change of size too, so it waits for the next frame instead of answering at once. */
const redraw = async () => {
  typeface ??= Promise.race([document.fonts.load("800 1em 'Atkinson Hyperlegible Next'").catch(() => {}), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
  await typeface;
  due ||= requestAnimationFrame(() => {
    due = 0;
    layOut();
  });
};
const sizes = new ResizeObserver(redraw);
for (const element of [page, ...all('.lp-hero, .lp-stop')]) sizes.observe(element);
document.fonts.addEventListener('loadingdone', redraw);
still.addEventListener('change', redraw);
addEventListener('scroll', run, { passive: true });
