// The promo video, drawn from code: one shot over a made-up map. makeFilm() gives { draw(ctx, w, h, seconds), clashes }.
// A frame depends only on its time, so frames can be drawn in any order and by several browsers.
// Every word and every moment come from script.json: the camera, the minutes and the drawings start from the seconds of a scene or of the train.
export function makeFilm(newCanvas, font, script) {
  const INK = '#14181f', INK2 = '#5b6470';
  const COLOR = { RD: '#d22b3f', OR: '#c96a00', SV: '#7c858f', BL: '#1668c7', YL: '#d9ad00', GR: '#0b8a4b' };
  const PAPER = '#f5f0e4', EDGE = 1.55; // how far the pen strays from its line, in pixels
  const LENGTH = script.seconds, T = script.train, SCENE = script.scenes;
  const [WHEN, SHOWS, LIST, ADS, END] = ['when', 'shows', 'list', 'ads', 'end'].map((k) => SCENE[k].from);
  const CAR = 50, WIDE = 28, GAP = 8, LINE = 10, CLEAR = 13;

  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const ease = (t, a, b) => smooth((t - a) / (b - a));
  const mix = (a, b, k) => a + (b - a) * k;
  const hash = (n) => { let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
  const noise = (x, seed) => { const i = Math.floor(x), f = x - i; const k = f * f * (3 - 2 * f); return (hash(i + seed * 7919) * (1 - k) + hash(i + 1 + seed * 7919) * k) * 2 - 1; };
  // Speeds up, cruises, slows down. r is the share of the time spent on each ramp.
  const trap = (p, r) => { p = clamp(p); const v = 1 / (1 - r); return p < r ? (v * p * p) / (2 * r) : p > 1 - r ? 1 - (v * (1 - p) * (1 - p)) / (2 * r) : v * (p - r / 2); };

  // ---------- the made-up network, on 45 degree bends as in the app. Units are the map's own.
  const POINTS = {
    BUS: [[-500, 1300], [200, 2000], [200, 2700], [330, 2830], [3100, 2830]],
    SV: [[-500, 2230], [1500, 2230], [2000, 1730], [3100, 1730]],
    YL: [[250, -700], [250, 1250], [450, 1450], [450, 3700]],
    GR: [[-500, 1500], [200, 1500], [600, 1100], [1250, 1100], [1700, 1550], [1700, 2260], [1400, 2560], [-500, 2560]],
    OR: [[-500, 1900], [500, 1900], [800, 1600], [1500, 1600], [1800, 1300], [2300, 1300], [2560, 1560], [2560, 3700]],
    BL: [[1900, -700], [1900, 500], [1500, 900], [1500, 1400], [700, 2200], [260, 2640], [-500, 2640]],
    RD: [[620, -700], [620, 900], [980, 1260], [980, 1500], [1240, 1760], [1240, 2060], [980, 2320], [980, 3060], [1080, 3160], [1560, 3160], [1800, 2920], [1800, 2380], [2000, 2180], [3100, 2180]],
  };
  const STEP = 4;
  function lay(points) {
    const R = 70, dense = [];
    const line = (a, b) => { const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP)); for (let i = 0; i < n; i++) dense.push([mix(a[0], b[0], i / n), mix(a[1], b[1], i / n)]); };
    let from = points[0];
    for (let i = 1; i < points.length - 1; i++) {
      const [a, c, b] = [points[i - 1], points[i], points[i + 1]];
      const la = Math.hypot(a[0] - c[0], a[1] - c[1]), lb = Math.hypot(b[0] - c[0], b[1] - c[1]);
      const p = [mix(c[0], a[0], R / la), mix(c[1], a[1], R / la)], q = [mix(c[0], b[0], R / lb), mix(c[1], b[1], R / lb)];
      line(from, p);
      for (let k = 0; k < 32; k++) { const u = k / 32; dense.push([mix(mix(p[0], c[0], u), mix(c[0], q[0], u), u), mix(mix(p[1], c[1], u), mix(c[1], q[1], u), u)]); }
      from = q;
    }
    line(from, points.at(-1)); dense.push(points.at(-1));
    const s = [0]; for (let i = 1; i < dense.length; i++) s.push(s[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
    const length = s.at(-1), at = [];
    // Evenly spaced, so a distance is an index.
    for (let d = 0, i = 1; d <= length; d += STEP) { while (i < s.length - 1 && s[i] < d) i++; const k = (d - s[i - 1]) / (s[i] - s[i - 1] || 1); at.push([mix(dense[i - 1][0], dense[i][0], k), mix(dense[i - 1][1], dense[i][1], k)]); }
    return {
      at, length,
      place(d) { const x = clamp(d / STEP, 0, at.length - 1.001), i = Math.floor(x), k = x - i; return [mix(at[i][0], at[i + 1][0], k), mix(at[i][1], at[i + 1][1], k)]; },
      near(x, y) { let best = 0, far = 1e9; at.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < far) { far = d; best = i; } }); return best * STEP; },
    };
  }
  const LINES = Object.fromEntries(Object.entries(POINTS).map(([id, p]) => [id, lay(p)]));
  const ROW = { train: 2560, bus: 2830, end: 1335 }; // where the list's two lines run, and where both reach their stop
  const FRAME = { x0: 1920, y0: 2330, x1: 2460, y1: 2720 };

  // ---------- stations and the one train that is yours
  const RED = LINES.RD;
  const CLOVER = RED.near(700, 980), OAK = RED.near(980, 1380), HOME = RED.near(1240, 1960), COBALT = RED.near(2250, 2180);
  const STOPS = [
    ['RD', CLOVER], ['RD', OAK], ['RD', COBALT], ['RD', RED.near(1320, 3160)],
    ...[['GR', 200, 1500], ['GR', 1080, 1100], ['GR', 1700, 1850], ['GR', ROW.end, ROW.train], ['GR', 700, 2560], ['OR', 120, 1900], ['OR', 1400, 1600], ['OR', 1900, 1300], ['OR', 2560, 2440], ['BL', 1500, 1120], ['BL', 880, 2020], ['BL', 1720, 680], ['SV', 560, 2230], ['SV', 1360, 2230], ['SV', 1850, 1880], ['SV', 2380, 1730], ['YL', 250, 900], ['YL', 450, 1720], ['BUS', ROW.end, ROW.bus], ['BUS', 2180, 2830]].map(([id, x, y]) => [id, LINES[id].near(x, y)]),
  ];
  // A train stops with its front just short of the station's ring, so the ring stays in sight.
  const SHORT = 30;
  function mine(t) {
    const leg = (a, b, from, to, r) => mix(from, to, trap((t - a) / (b - a), r));
    if (t < T.clover) return leg(-1.4, T.clover, CLOVER - SHORT - 560, CLOVER - SHORT, 0.25);
    if (t < T.leaveClover) return CLOVER - SHORT;
    if (t < T.oak) return leg(T.leaveClover, T.oak, CLOVER - SHORT, OAK - SHORT, 0.3);
    if (t < T.leaveOak) return OAK - SHORT;
    if (t < T.home) return leg(T.leaveOak, T.home, OAK - SHORT, HOME - SHORT, 0.27);
    if (t < T.leaveHome) return HOME - SHORT;
    return leg(T.leaveHome, T.cobalt, HOME - SHORT, COBALT - SHORT, 0.2);
  }

  // The other trains: the way they run, where one front is at 0 s, the distance between trains and the speed. Each line runs one way, since it is drawn
  // as one track. The list's two lines run at their slow speed while it is on the screen, so that neither reaches its stop before its minutes are up.
  // The numbers were searched for: no two trains are ever on one crossing, and none passes behind the minutes of yours. `clashes` proves the first.
  // Other seconds in script.json move the trains against each other: when `clashes` then names two of them, change where one is at 0 s.
  const FLEET = [
    { line: 'GR', dir: -1, at: 7074, gap: 1920, speed: 110, slow: 60 },
    { line: 'BUS', dir: 1, at: 488, gap: 4100, speed: 75, slow: 34, bus: script.rows.bus.buses[0] },
    { line: 'BUS', dir: 1, at: 283, gap: 4100, speed: 75, slow: 34, bus: script.rows.bus.buses[1] },
    { line: 'OR', dir: -1, at: 1868, gap: 1960, speed: 102 },
    { line: 'BL', dir: 1, at: 1570, gap: 2390, speed: 128 },
    { line: 'SV', dir: -1, at: 1147, gap: 1910, speed: 101 },
    { line: 'YL', dir: 1, at: 180, gap: 2070, speed: 110 },
  ];
  const long = (train) => train.cars * (CAR + GAP) - GAP;
  // How long the slow stretch has lasted, eased at both ends: the integral of smooth().
  const eased = (t, a, b) => { const u = (t - a) / (b - a); return (b - a) * (u <= 0 ? 0 : u >= 1 ? u - 0.5 : u ** 3 - u ** 4 / 2); };
  const gone = ({ speed, slow = speed }, t) => speed * t - (speed - slow) * (eased(t, T.leaveHome, T.leaveHome + 2) - eased(t, ADS, ADS + 1.6));
  const TRAINS = [{ line: 'RD', dir: 1, cars: 6, mine: true, head: mine }];
  for (const f of FLEET) for (let k = -20; k <= 20; k++) {
    const train = { line: f.line, dir: f.dir, bus: f.bus, cars: f.bus ? 1 : 6, head: (t) => f.at + k * f.gap + f.dir * gone(f, t) };
    const [a, b] = [train.head(0), train.head(LENGTH)], end = LINES[f.line].length;
    if (Math.max(a, b) > -400 && Math.min(a, b) < end + 400) TRAINS.push(train);
  }

  // ---------- where one line crosses another, and when each train is on that crossing
  const crossings = [], ids = Object.keys(LINES);
  ids.forEach((a, n) => ids.slice(n + 1).forEach((b) => {
    const [A, B] = [LINES[a].at, LINES[b].at];
    for (let i = 0; i < A.length - 4; i += 4) for (let j = 0; j < B.length - 4; j += 4) {
      const [p, q, r, s] = [A[i], A[i + 4], B[j], B[j + 4]];
      if (Math.abs(p[0] - r[0]) > 40 || Math.abs(p[1] - r[1]) > 40) continue;
      const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]); if (Math.abs(d) < 1e-6) continue;
      const u = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, v = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const la = Math.hypot(q[0] - p[0], q[1] - p[1]), lb = Math.hypot(s[0] - r[0], s[1] - r[1]), sin = Math.abs(d) / (la * lb), id = crossings.length;
      crossings.push({ id, over: a, under: b, sa: (i + u * 4) * STEP, sb: (j + v * 4) * STEP, dir: [(q[0] - p[0]) / la, (q[1] - p[1]) / la], sin });
      crossings.push({ id, over: b, under: a, sa: (j + v * 4) * STEP, sb: (i + u * 4) * STEP, dir: [(s[0] - r[0]) / lb, (s[1] - r[1]) / lb], sin });
    }
  }));
  const passes = [];
  for (const train of TRAINS) for (const c of crossings) {
    if (c.over !== train.line) continue;
    const u = (t) => train.dir * (train.head(t) - c.sa);
    const when = (level) => { let a = -4, b = LENGTH + 1; if (u(b) < level) return null; if (u(a) >= level) return a; while (b - a > 0.005) { const m = (a + b) / 2; if (u(m) >= level) b = m; else a = m; } return b; };
    const enters = when(-30), leaves = when(long(train) + 12) ?? 99; if (enters === null || leaves <= -2) continue;
    passes.push({ ...c, enters, leaves, way: [c.dir[0] * train.dir, c.dir[1] * train.dir], train });
  }
  const clashes = passes.flatMap((p, i) => passes.slice(i + 1).filter((q) => q.id === p.id && q.over !== p.over && p.enters < q.leaves && q.enters < p.leaves).map((q) => `${p.over} and ${q.over} at ${LINES[p.over].place(p.sa).map(Math.round)}, ${Math.max(p.enters, q.enters).toFixed(1)} s`));

  // ---------- riders. Seats lie in a car's own coordinates; the free seats of car 2 of your train start with yours.
  const YOURS = 2;
  const spots = (n, car) => { const mineToo = n === 0 && car === YOURS, list = mineToo ? [[-8, 0]] : [], x1 = car === 0 ? 7 : 18; for (let k = 0; k < 60 && list.length < 8; k++) { const p = [mix(-18, x1, hash(n * 997 + car * 131 + k * 7 + 3)), mix(-8, 8, hash(n * 811 + car * 157 + k * 11 + 9))]; if (list.every((q, i) => Math.hypot(q[0] - p[0], q[1] - p[1]) > (mineToo && !i ? 13 : 8.6))) list.push(p); } return list; };
  const kept = {}, seatsOf = (n, car) => (kept[`${n}:${car}`] ??= spots(n, car));
  const place = (n, car, seat) => { const l = seatsOf(n, car); return n === 0 && car === YOURS && seat ? 1 + (seat % (l.length - 1)) : seat % l.length; };
  const seated = (n, car, seat) => seat < seatsOf(n, car).length && hash(n * 131 + car * 17 + seat * 3 + 5) < 0.72;
  // Someone who gets on or off at a station: `along` the line from its ring and `side`ways from the line, to the left of the way the train runs.
  const RIDERS = [];
  const walk = (stop, on, [car, seat, side, along], start, long, extra) => {
    const p = RED.place(stop + along), q = RED.place(stop + along + 2), l = Math.hypot(q[0] - p[0], q[1] - p[1]), out = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
    RIDERS.push({ stop, on, car, seat, out: [out[0] * Math.sign(side), out[1] * Math.sign(side)], off: [p[0] + out[0] * side, p[1] + out[1] * side], start, long, ...extra });
  };
  [[2, 4, 48, -138], [4, 6, 60, -210]].forEach((r, i) => walk(CLOVER, true, r, T.clover + 0.4 + i * 0.3, 0.7));
  [[3, 6, -56, -190], [1, 4, -60, -92]].forEach((r, i) => walk(CLOVER, false, r, T.clover + 0.2 + i * 0.3, 0.8));
  [[1, 0, 46, -96], [1, 3, 58, -84], [2, 2, 44, -140], [3, 5, 52, -196], [3, 1, 64, -182]].forEach((r, i) => walk(OAK, true, r, T.oak + 0.3 + i * 0.16, 0.7));
  [[2, 5, 60, -118], [4, 2, 72, -230], [1, 6, 58, -62]].forEach((r, i) => walk(OAK, false, r, T.oak + 0.1 + i * 0.14, 0.9));
  [[0, 3, 52, -66], [1, 1, 66, -98], [1, 5, 50, -112], [3, 3, 60, -186], [2, 7, 40, -184]].forEach((r, i) => walk(HOME, true, r, T.home + 0.5 + i * 0.16, 0.7));
  [[2, 6, -70, -150], [3, 4, -84, -196], [3, 0, -60, -232]].forEach((r, i) => walk(HOME, false, r, T.home + 0.1 + i * 0.14, 0.9));
  const BOARD = T.home + 1;
  walk(HOME, true, [YOURS, 0, 62, -140], BOARD, 0.9, { you: true });
  const taken = new Set(RIDERS.map((r) => `${r.car}:${place(0, r.car, r.seat)}`));

  // People on the street wander around their own spot, so none drifts away over the whole film. Nobody whose way leads there walks into the empty frame
  // or over a station's name or yours.
  const crowd = [], CLOSED = [[FRAME.x0 - 14, FRAME.y0 - 14, FRAME.x1 + 14, FRAME.y1 + 14], [712, 938, 885, 1000], [990, 1350, 1160, 1405], [1255, 1925, 1470, 1990], [1322, 1785, 1520, 1865]];
  const group = (g, x, y) => {
    const a = hash(g + 40) * 6.283, v = 5 + hash(g + 51) * 12, n = 1 + Math.floor(hash(g + 63) * 4), far = 40 + hash(g + 71) * 70;
    for (let k = 0; k < n; k++) {
      const p = { x: x + (hash(g * 9 + k) - 0.5) * 52, y: y + (hash(g * 11 + k * 3) - 0.5) * 52, dx: Math.cos(a) * far, dy: Math.sin(a) * far, turn: v / far, from: hash(g + 83) * 6.283 };
      const enters = ([x0, y0, x1, y1]) => { for (let u = -1; u <= 1; u += 0.05) { const px = p.x + p.dx * u, py = p.y + p.dy * u; if (px > x0 && px < x1 && py > y0 && py < y1) return true; } return false; };
      if (!CLOSED.some(enters)) crowd.push(p);
    }
  };
  for (let g = 0; g < 46; g++) group(g, hash(g * 3 + 900) * 2100 - 50, hash(g * 5 + 77) * 2000 + 350);
  for (let g = 100; g < 146; g++) group(g, hash(g * 3 + 900) * 2700 + 50, hash(g * 5 + 77) * 950 + 2300);
  for (let g = 200; g < 212; g++) group(g, hash(g * 3 + 900) * 800 + 2000, hash(g * 5 + 77) * 1300 + 900);

  // ---------- the camera: one move without a cut. Each place it goes to is [x, y, zoom], and it always drifts a little.
  const NEAR = 1.72;
  const whole = (t) => [1000, 1318, 0.545 + 0.004 * t];
  function follow(t) {
    const head = mine(Math.min(t, T.leaveHome + 0.35)), arrive = ease(t, T.home - 3.4, T.home - 0.9), N = 24; let x = 0, y = 0;
    for (let k = 0; k < N; k++) { const p = RED.place(head - 330 + (k / (N - 1)) * 470); x += p[0] / N; y += p[1] / N; }
    return [x + 70 * arrive, y - 30 + 26 * arrive, NEAR];
  }
  const LIST_ZOOM = 1.15;
  const list = (t) => [937 - 0.5 * (t - LIST - 2), 2636, LIST_ZOOM + 0.004 * (t - LIST - 2)];
  const empty = (t) => [2182 - 2 * (t - ADS - 1), 2508, 1.2 + 0.006 * (t - ADS - 1)];
  const all = (t) => [1404, 2125, 0.425 - 0.002 * (t - END - 2)];
  // A move between two places. The zoom changes by an even share each moment, and `lift` rises above both on a long way.
  const move = (a, b, k, lift = 0) => [mix(a[0], b[0], k), mix(a[1], b[1], k), Math.exp(mix(Math.log(a[2]), Math.log(b[2]), k) - lift * Math.sin(Math.PI * k) ** 2)];
  const track = []; // every 1/60 s: x, y, zoom, and how far the paper has slid
  { let sx = 0, sy = 0, last = null;
    for (let f = 0; f <= Math.ceil((LENGTH + 0.1) * 60); f++) {
      const t = f / 60;
      let cam = move(whole(t), follow(t), ease(t, SHOWS - 0.1, SHOWS + 2.4));
      cam = move(cam, list(t), ease(t, LIST - 0.5, LIST + 2));
      cam = move(cam, empty(t), ease(t, ADS - 0.8, ADS + 1.7), 0.3);
      cam = move(cam, all(t), ease(t, END - 0.5, END + 2.4));
      if (last) { const m = (cam[2] + last[2]) / 2; sx += (cam[0] - last[0]) * m; sy += (cam[1] - last[1]) * m; }
      track.push([...cam, sx, sy]); last = cam;
    } }
  const camera = (t) => { const x = clamp(t * 60, 0, track.length - 1.001), i = Math.floor(x), k = x - i; return track[i].map((v, n) => mix(v, track[i + 1][n], k)); };

  // ---------- paper: a seamless tile with a raised grain
  let paperTile;
  function tile() {
    if (paperTile) return paperTile;
    const N = 512, c = newCanvas(N, N), g = c.getContext('2d'), img = g.createImageData(N, N), h = new Float32Array(N * N);
    // random specks blurred at a few sizes, wrapped at the edges so the tile has no seam
    const blur = (a, r) => { const o = new Float32Array(N * N), run = (src, dst, along, across) => { for (let y = 0; y < N; y++) { let sum = 0; for (let k = -r; k <= r; k++) sum += src[y * across + ((k + N) % N) * along]; for (let x = 0; x < N; x++) { dst[y * across + x * along] = sum / (2 * r + 1); sum += src[y * across + ((x + r + 1) % N) * along] - src[y * across + ((x - r + N) % N) * along]; } } }; for (let n = 0; n < 2; n++) { run(a, o, 1, N); run(o, a, N, 1); } return a; };
    for (const [r, amp, seed] of [[1, 0.55, 1], [2, 1.5, 2], [5, 4.6, 3], [14, 11, 4]]) { const a = new Float32Array(N * N); for (let i = 0; i < N * N; i++) a[i] = hash(i + seed * 1000003) - 0.5; blur(a, r); for (let i = 0; i < N * N; i++) h[i] += a[i] * amp * 2; }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const e = h[y * N + x] - h[((y + 1) % N) * N + ((x + 1) % N)], v = clamp(249 + e * 48 - (hash(x * 3 + y * 977) < 0.0012 ? 16 : 0), 0, 255), k = (y * N + x) * 4;
      img.data[k] = v; img.data[k + 1] = v; img.data[k + 2] = v - 2; img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0); return (paperTile = c);
  }

  // ---------- words set as in the app: weight 800, tight
  const wide = (ctx, text, size, { weight = 800, tight = -0.04 } = {}) => { ctx.font = `${weight} ${size}px ${font}`; return ctx.measureText(text).width + tight * size * (text.length - 1); };
  function words(ctx, text, x, y, size, { weight = 800, color = INK, tight = -0.04, align = 'left' } = {}) {
    const w = wide(ctx, text, size, { weight, tight });
    ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    // Letter by letter, placed by the width of the text so far, which keeps the typeface's own kerning.
    for (let i = 0; i < text.length; i++) ctx.fillText(text[i], x0 + ctx.measureText(text.slice(0, i + 1)).width - ctx.measureText(text[i]).width + tight * size * i, y);
    return w;
  }

  let sharp, soft, small;
  function draw(ctx, W, H, t) {
    t = clamp(t, 0, LENGTH);
    const U = W / 1080;
    const [cx, cy, z1, slideX, slideY] = camera(t), z = z1 * U;
    const beat = Math.floor(t * 8), seed = (beat % 5) + 1;             // the hand-drawn shimmer, eight drawings a second
    const zq = camera(beat / 8)[2];                                    // held for each drawing, so edges do not crawl
    const wave = 6.5 / zq, amp = EDGE / zq;
    const midY = H * 0.6;
    if (!sharp || sharp.width !== W || sharp.height !== H) { sharp = newCanvas(W, H); soft = newCanvas(W, H); small = newCanvas(Math.round(W / 7), Math.round(H / 7)); }
    const g = sharp.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
    g.setTransform(z, 0, 0, z, W / 2 - cx * z, midY - cy * z);
    const seen = [cx - W / 2 / z - 60, cy - midY / z - 60, cx + W / 2 / z + 60, cy + (H - midY) / z + 60];
    const inside = (p) => p[0] > seen[0] && p[0] < seen[2] && p[1] > seen[1] && p[1] < seen[3];
    const toPage = (p) => [W / 2 + (p[0] - cx) * z, midY + (p[1] - cy) * z];

    // washes of color: fields and water
    const wash = (pts, color, n) => {
      g.globalCompositeOperation = 'multiply'; g.beginPath();
      pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]), m = Math.max(2, Math.round(l / 9)); for (let k = 0; k < m; k++) { const s = (i * 40 + k) * 0.7, o = noise(s, n) * 3.2; g.lineTo(mix(p[0], q[0], k / m) + o, mix(p[1], q[1], k / m) + noise(s + 50, n) * 3.2); } });
      g.closePath(); g.fillStyle = color; g.globalAlpha = 0.5; g.fill(); g.strokeStyle = color; g.lineWidth = 6; g.globalAlpha = 0.45; g.stroke(); g.globalAlpha = 1;
    };
    const FIELD = '#dfe9c9', WATER = '#cfe0ea';
    wash([[1390, 1690], [1620, 1690], [1620, 2010], [1500, 2130], [1390, 2130]], FIELD, 21);
    wash([[60, 1000], [190, 1000], [190, 1290], [60, 1400]], FIELD, 22);
    wash([[560, 1690], [700, 1560], [900, 1560], [900, 1700], [760, 1840], [560, 1840]], WATER, 23);
    wash([[1990, 1840], [2420, 1840], [2420, 2080], [1800, 2080], [1800, 2030]], WATER, 24);
    wash([[1000, 640], [1330, 640], [1330, 900], [1200, 1010], [1000, 1010]], FIELD, 25);
    wash([[1130, 2900], [1690, 2900], [1540, 3050], [1130, 3050]], WATER, 26);
    wash([[540, 2310], [900, 2310], [900, 2480], [540, 2480]], FIELD, 27);
    wash([[2640, 1880], [2900, 1880], [2900, 2620], [2640, 2620]], FIELD, 28);

    const cars = TRAINS.map((train) => ({ train, head: train.head(t), dir: train.dir }));
    const toCar = (c, j) => { const front = c.head - c.dir * j * (CAR + GAP), back = front - c.dir * CAR, L = LINES[c.train.line], p = L.place(front - c.dir * 7), q = L.place(back + c.dir * 7); return { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, a: Math.atan2(p[1] - q[1], p[0] - q[0]) }; };

    // ---------- the minutes: lines part for them as they do for a train, and the words are drawn last
    const zones = [], late = [];                               // zones: page boxes where no other line, stop or person is drawn
    const covered = (q, more = 0) => zones.some((b) => q[0] > b[0] - more && q[0] < b[2] + more && q[1] > b[1] - more && q[1] < b[3] + more);
    const label = (text, x, y, size, k, opts) => { if (k <= 0) return; ctx.globalAlpha = k; words(ctx, text, x, y, size, opts); ctx.globalAlpha = 1; };
    const near = ease(t, SHOWS, SHOWS + 2.4), tagK = Math.min(ease(t, WHEN + 0.3, WHEN + 0.6), 1 - ease(t, T.leaveHome - 0.15, T.leaveHome + 0.1)), openK = Math.min(ease(t, WHEN + 0.05, WHEN + 0.35), 1 - ease(t, T.leaveHome + 0.05, T.leaveHome + 0.35)); // the lines part first
    if (openK > 0) {
      const front = toCar(cars[0], 0.6), lead = toPage([front.x, front.y]);
      const count = [[-1, '3'], [T.leaveClover + 0.25, '2'], [T.leaveOak + 0.25, '1'], [T.home - 0.1, script.now]], [since, word] = count.findLast(([s]) => t >= s), here = word === script.now;
      const big = mix(128, 176, near) * U, unit = mix(48, 58, near) * U, right = lead[0] - mix(56, 66, near) * U, base = lead[1] + big * 0.42;
      const size = (here ? big * 0.72 : big) * (1 + (since > 0 ? 0.12 * Math.max(0, 1 - (t - since) / 0.25) : 0));
      const uw = here ? 0 : wide(ctx, script.minutes, unit) + 8 * U, nw = wide(ctx, word, size);
      const mid = right - (nw + uw) / 2, half = ((nw + uw) / 2 + 24 * U) * openK;
      zones.push([mid - half, base - big * 0.88, mid + half, base + big * 0.2]);
      late.push(() => { label(word, right - uw, base, size, tagK, { align: 'right', tight: -0.045 }); if (uw) label(script.minutes, right, base, unit, tagK, { align: 'right', tight: -0.03 }); });
    }

    // the list: each line's name at its left and its minutes at its right, as in the app
    [[script.rows.train, ROW.train, LIST + 1.5], [script.rows.bus, ROW.bus, LIST + 2.1]].forEach(([row, y, from]) => {
      const k = Math.min(ease(t, from, from + 0.35), 1 - ease(t, ADS - 0.9, ADS - 0.5)); if (k <= 0) return;
      const s = (z1 / LIST_ZOOM) * U, base = toPage([0, y])[1] - 46 * s, left = 60 * U, right = 1020 * U;
      const uw = wide(ctx, script.minutes, 58 * s) + 8 * s, nw = wide(ctx, row.minutes, 168 * s), name = wide(ctx, row.name, 74 * s);
      zones.push([left - 20 * s, base - 80 * s, left + name + 20 * s, base + 24 * s], [right - uw - nw - 20 * s, base - 136 * s, right + 20 * s, base + 16 * s]);
      late.push(() => { label(row.name, left, base, 74 * s, k); label(row.minutes, right - uw, base, 168 * s, k, { align: 'right', tight: -0.045 }); label(script.minutes, right, base, 58 * s, k, { align: 'right', tight: -0.03 }); });
    });

    // ---------- lines, which bend and part where a train crosses them
    const ribbon = (id, thick, color, alpha) => {
      const L = LINES[id], hide = [], pulls = [];
      for (const c of cars) if (c.train.line === id) { const tail = c.head - c.dir * long(c.train); hide.push([Math.min(c.head, tail) - CLEAR, Math.max(c.head, tail) + CLEAR]); }
      for (const p of passes) {
        if (p.under !== id || t < p.enters - 0.01) continue;
        const since = t - p.leaves, open = ease(t, p.enters, p.enters + 0.16) * (since > 0 ? 1 - ease(since, 0, 0.3) : 1);
        const half = ((p.train.bus ? 34 : WIDE) / 2 + CLEAR) / Math.max(0.6, p.sin) * open;
        if (half > 1) hide.push([p.sb - half, p.sb + half]);
        const pull = since > 0 ? Math.exp(-4.2 * since) * Math.cos(15 * since) : ease(t, p.enters, p.enters + 0.3);
        if (since < 1.6) pulls.push([p.sb, p.way, 19 * pull]);
      }
      if (zones.length && id !== 'RD') { let on = null; for (let d = 0; d <= L.length; d += 3) { if (covered(toPage(L.place(d)))) on ??= d; else if (on !== null) { hide.push([on, d]); on = null; } } }
      hide.sort((a, b) => a[0] - b[0]);
      const keep = []; let from = 0; for (const [a, b] of hide) { if (a > from) keep.push([from, a]); from = Math.max(from, b); } if (from < L.length) keep.push([from, L.length]);
      for (let i = 1; i < keep.length - 1; i++) { const [a, b] = keep[i], l = b - a; if (l < 70) { const m = (a + b) / 2, h = Math.max(0, l - 35); keep[i] = [m - h, m + h]; } } // a scrap between two gaps shrinks away
      const bent = (d) => { const p = L.place(d); for (const [sb, way, k] of pulls) { const f = Math.exp(-(((d - sb) / 62) ** 2)) * k; p[0] += way[0] * f; p[1] += way[1] * f; } return p; };
      const step = Math.max(3, Math.min(10, 4.2 / zq)), salt = id.charCodeAt(0) * 3 + id.charCodeAt(1), e = thick / 2;
      g.globalCompositeOperation = 'multiply'; g.beginPath();
      for (const [a, b] of keep) {
        if (b - a < 14) continue;
        // only the run that the camera sees
        let lo = null, hi = null; for (let d = a; d <= b; d += 24) if (inside(L.place(d))) { lo ??= d; hi = d; } if (inside(L.place(b))) { lo ??= b; hi = b; } if (lo === null) continue;
        lo = Math.max(a, lo - 60); hi = Math.min(b, hi + 60);
        const left = [], right = [], n = Math.max(2, Math.ceil((hi - lo) / step)), stops = [0, 0.06, 0.18, 0.36, 0.62, 1].map((k) => k * e), marks = stops.map((k) => lo + k);
        for (let i = 1; i < n; i++) { const d = lo + ((hi - lo) * i) / n; if (d > lo + e && d < hi - e) marks.push(d); } marks.push(...stops.map((k) => hi - k).reverse());
        let before = bent(lo - 0.5);
        for (const d of marks) {
          const p = bent(d), q = bent(Math.min(L.length, d + 1)); let nx = -(q[1] - before[1]), ny = q[0] - before[0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l; before = p;
          const k = d / wave, ends = Math.min(d - lo, hi - d), round = ends < e ? Math.sqrt(Math.max(0, 1 - (1 - ends / e) ** 2)) : 1;
          const o1 = (e + amp * (0.62 * noise(k, salt + seed) + 0.5 * noise(k / 4.3, salt + 31))) * round, o2 = (e + amp * (0.62 * noise(k, salt + seed + 90) + 0.5 * noise(k / 4.3, salt + 61))) * round;
          left.push([p[0] + nx * o1, p[1] + ny * o1]); right.push([p[0] - nx * o2, p[1] - ny * o2]);
        }
        left.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i][0], right[i][1]); g.closePath();
      }
      g.fillStyle = color; g.globalAlpha = alpha; g.fill(); g.strokeStyle = color; g.lineWidth = 1.3 / zq; g.globalAlpha = 0.28; g.stroke(); g.globalAlpha = 1;
      return { keep, bent };
    };
    // From far away a line keeps at least 5.4 pixels, or it would fade on a phone.
    const road = ribbon('BUS', Math.max(20, 9.5 / zq), '#3a3f47', 0.86);
    g.globalCompositeOperation = 'source-over'; g.strokeStyle = PAPER; g.lineWidth = 1.8; g.setLineDash([9, 9]);
    for (const [a, b] of road.keep) { g.beginPath(); for (let d = a + 8; d < b - 8; d += 12) { const p = road.bent(d); d === a + 8 ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1]); } g.stroke(); } g.setLineDash([]);
    for (const id of ['SV', 'YL', 'GR', 'OR', 'BL', 'RD']) ribbon(id, Math.max(LINE, 5.4 / zq), COLOR[id], 0.84);

    // shapes with an uneven edge
    const blob = (x, y, r, n, color, bumps = 0.13) => {
      const N = 8, at = []; for (let k = 0; k < N; k++) { const a = (k / N) * 6.2832, q = r * (1.02 + bumps * (hash(n * 57 + k * 13 + seed * 7) * 2 - 1)); at.push([x + Math.cos(a) * q, y + Math.sin(a) * q]); }
      g.beginPath(); for (let k = 0; k <= N; k++) { const p = at[k % N], q = at[(k + 1) % N], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; k ? g.quadraticCurveTo(p[0], p[1], m[0], m[1]) : g.moveTo(m[0], m[1]); } g.closePath(); g.fillStyle = color; g.fill(); };
    const ring = (x, y, r, w) => { g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fillStyle = PAPER; g.fill(); g.beginPath(); for (const [s, way] of [[1, 1], [-1, -1]]) { for (let k = 0; k <= 40; k++) { const a = (way * k * 6.2832) / 40, q = r + (s * w) / 2 + amp * 0.55 * noise(((k % 40) * r) / 14, 300 + seed + s); k ? g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q) : g.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); } g.fillStyle = INK; g.fill(); };
    // One pen line along straight strokes, as far as `share` of its length.
    const pen = (pts, share, n) => { let left = share * pts.reduce((l, p, i) => l + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0); g.beginPath(); pts.forEach((p, i) => { if (!i) { g.moveTo(p[0], p[1]); return; } const o = pts[i - 1], l = Math.hypot(p[0] - o[0], p[1] - o[1]), to = Math.min(l, left), [ux, uy] = [(p[0] - o[0]) / l, (p[1] - o[1]) / l]; left -= to; for (let d = wave; d < to; d += wave) { const w = amp * 0.9 * noise(d / wave, n + i * 7 + seed) * Math.min(1, (l - d) / 20); g.lineTo(o[0] + ux * d - uy * w, o[1] + uy * d + ux * w); } if (to > 0) g.lineTo(o[0] + ux * to, o[1] + uy * to); }); g.stroke(); };
    g.globalCompositeOperation = 'source-over';
    for (const [id, d] of STOPS) {
      const p = LINES[id].place(d); if (!inside(p) || covered(toPage(p))) continue;
      const r = Math.max(8.5, 5.4 / zq), w = Math.max(3.6, 2.5 / zq);
      if (id !== 'BUS') { ring(p[0], p[1], r, w); continue; }
      // a bus stop is a square, as in the app
      g.save(); g.translate(p[0], p[1]); g.lineJoin = 'round'; g.fillStyle = PAPER; g.strokeStyle = INK; g.lineWidth = w; g.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6); pen([[-r * 1.3, -r * 1.3], [r * 1.3, -r * 1.3], [r * 1.3, r * 1.3], [-r * 1.3, r * 1.3], [-r * 1.3, -r * 1.3]], 1, 410); g.restore();
    }
    const home = RED.place(HOME), homeR = Math.max(19, 12.5 / zq); ring(home[0], home[1], homeR, homeR * 0.36);

    // the empty frame, drawn in one stroke, with square corners as on the landing page
    const drawn = ease(t, ADS + 0.6, ADS + 2.2);
    if (drawn > 0) { const { x0, y0, x1, y1 } = FRAME; g.strokeStyle = INK; g.lineWidth = Math.max(5.5, 3 / zq); g.lineJoin = 'miter'; g.lineCap = 'square'; pen([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], drawn, 420); g.lineCap = 'butt'; }

    for (const [i, p] of crowd.entries()) { const s = Math.sin(p.from + p.turn * t), x = p.x + p.dx * s, y = p.y + p.dy * s; if (inside([x, y]) && !covered(toPage([x, y]), 14 * U)) blob(x, y, 4.1, i, INK); }

    // ---------- trains. Yours turns to ink, front car first.
    const fill = clamp((t - WHEN - 0.05) / 0.85);
    const seatAt = (car, [sx, sy]) => [car.x + Math.cos(car.a) * sx - Math.sin(car.a) * sy, car.y + Math.sin(car.a) * sx + Math.cos(car.a) * sy];
    for (const [n, c] of cars.entries()) for (let j = 0; j < c.train.cars; j++) {
      const car = toCar(c, j); if (!inside([car.x, car.y])) continue;
      const bus = c.train.bus, hl = (bus ? 62 : CAR) / 2, hw = (bus ? 32 : WIDE) / 2, r = 7;
      g.save(); g.translate(car.x, car.y); g.rotate(car.a);
      const pts = [], side = (x0, y0, x1, y1) => { const m = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / wave * 1.5)); for (let k = 0; k <= m; k++) pts.push([mix(x0, x1, k / m), mix(y0, y1, k / m)]); }, bend = (x, y, a) => { for (let k = 1; k < 5; k++) pts.push([x + Math.cos(a + (k / 5) * 1.5708) * r, y + Math.sin(a + (k / 5) * 1.5708) * r]); };
      side(-hl + r, -hw, hl - r, -hw); bend(hl - r, -hw + r, -1.5708); side(hl, -hw + r, hl, hw - r); bend(hl - r, hw - r, 0); side(hl - r, hw, -hl + r, hw); bend(-hl + r, hw - r, 1.5708); side(-hl, hw - r, -hl, -hw + r); bend(-hl + r, -hw + r, 3.1416);
      g.beginPath(); pts.forEach(([x, y], k) => { const l = Math.hypot(x, y) || 1, o = amp * (0.75 * noise(k * 0.9, n * 11 + j * 5 + seed * 3) + 0.4 * noise(k * 0.21, n + j)); g.lineTo(x + (x / l) * o, y + (y / l) * o); }); g.closePath();
      if (bus) {
        g.fillStyle = PAPER; g.fill(); g.strokeStyle = INK; g.lineWidth = 4; g.stroke();
        const flip = Math.cos(car.a) < -0.01 || (Math.abs(Math.cos(car.a)) < 0.02 && Math.sin(car.a) > 0); if (flip) g.rotate(Math.PI); // its number never stands on its head
        words(g, bus, 0, 6.6, 19, { align: 'center', tight: -0.02 }); g.restore(); continue;
      }
      const color = COLOR[c.train.line];
      g.fillStyle = g.strokeStyle = PAPER; g.lineWidth = 5; g.stroke(); g.fill(); g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.globalAlpha = 0.96; g.fill(); g.strokeStyle = color; g.lineWidth = 1.6; g.globalAlpha = 0.4; g.stroke();
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      const inked = c.train.mine ? clamp(fill * c.train.cars - j) : 0;
      if (inked > 0) { g.save(); g.clip(); g.fillStyle = INK; g.fillRect(hl + 3 - inked * (2 * hl + 6), -hw - 3, 2 * hl + 6, 2 * hw + 6); g.restore(); }
      // the front car carries the app's own arrow
      if (j === 0) { g.strokeStyle = PAPER; g.lineWidth = 3.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(hl - 13, -6); g.lineTo(hl - 7, 0); g.lineTo(hl - 13, 6); g.stroke(); }
      g.restore();
      for (let k = 0; k < 8; k++) {
        if (!seated(n, j, k) || (c.train.mine && taken.has(`${j}:${place(n, j, k)}`))) continue;
        const p = seatAt(car, seatsOf(n, j)[place(n, j, k)]); blob(p[0], p[1], 3.1 + hash(n + j * 9 + k * 5) * 0.8, n * 100 + j * 10 + k, inked > 0.5 ? PAPER : INK);
      }
    }

    // riders who get on and off your train, and you
    let you = null;
    for (const [i, r] of RIDERS.entries()) {
      const done = ease(t, r.start, r.start + r.long), on = r.on ? done : 1 - done, seat = seatAt(toCar(cars[0], r.car), seatsOf(0, r.car)[place(0, r.car, r.seat)]);
      const away = r.on ? 0 : Math.min(120, Math.max(0, t - r.start - r.long) * 9), hop = r.you && t > T.home - 2 && t < r.start ? Math.abs(Math.sin((t - T.home + 2) * 5.2)) * 5 : 0;
      const out = [r.off[0] + r.out[0] * away + (r.on ? noise(t * 0.8, i + 700) * 2.4 : 0), r.off[1] + r.out[1] * away - hop];
      const p = [mix(out[0], seat[0], on), mix(out[1], seat[1], on)];
      if (r.you) you = p; else blob(p[0], p[1], 3.9 + 0.3 * (1 - on), 500 + i, on > 0.72 && fill >= 1 ? PAPER : INK);
    }
    const youR = Math.max(6.6, 9.5 / zq);
    blob(you[0], you[1], youR + Math.max(2, 2.6 / zq), 901, INK, 0.1); blob(you[0], you[1], youR, 902, '#f2c200', 0.1);

    // ---------- the page: grain, then soft edges when close
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'multiply';
    const k = 1.25 * U, size = 512 * k, ox = (((-slideX * U) % size) + size) % size - size, oy = (((-slideY * U) % size) + size) % size - size;
    g.setTransform(k, 0, 0, k, ox, oy); g.fillStyle = g.createPattern(tile(), 'repeat'); g.fillRect(0, 0, (W - ox) / k, (H - oy) / k); g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(sharp, 0, 0);
    const close = smooth((z1 - 1.25) / 0.4);                           // only beside your train: the list, the frame and the whole map stay sharp to the edge
    if (close > 0.02) {
      const s = small.getContext('2d'), b = soft.getContext('2d'); s.imageSmoothingEnabled = b.imageSmoothingEnabled = true; s.imageSmoothingQuality = b.imageSmoothingQuality = 'high';
      s.drawImage(sharp, 0, 0, small.width, small.height); b.globalCompositeOperation = 'source-over'; b.clearRect(0, 0, W, H); b.drawImage(small, 0, 0, W, H);
      const m = b.createRadialGradient(W / 2, H * 0.6, W * 0.42, W / 2, H * 0.6, W * 0.82); m.addColorStop(0, 'rgba(0,0,0,0)'); m.addColorStop(1, 'rgba(0,0,0,1)'); b.globalCompositeOperation = 'destination-in'; b.fillStyle = m; b.fillRect(0, 0, W, H);
      ctx.globalAlpha = close; ctx.drawImage(soft, 0, 0); ctx.globalAlpha = 1;
    }
    // Clear paper behind the large words: as deep as each scene's words need.
    const deep = [[SCENE.actual.from, 0.39], [SCENE.watch.from, 0.33], [ADS, 0.23], [END, 0.43]].reduce((d, [from, to]) => mix(d, to, ease(t, from - 0.25, from + 0.35)), 0.33) * H;
    const veil = ctx.createLinearGradient(0, 0, 0, deep); veil.addColorStop(0, PAPER); veil.addColorStop(0.74, PAPER); veil.addColorStop(1, PAPER + '00'); ctx.fillStyle = veil; ctx.fillRect(0, 0, W, deep);
    const under = ease(t, END + 1, END + 1.5), last = ease(t, END + 1.6, END + 2);
    if (under > 0) { const v = ctx.createLinearGradient(0, H - 222 * U, 0, H); v.addColorStop(0, PAPER + '00'); v.addColorStop(0.2, PAPER); v.addColorStop(1, PAPER); ctx.globalAlpha = under; ctx.fillStyle = v; ctx.fillRect(0, H - 222 * U, W, 222 * U); ctx.globalAlpha = 1; }

    // ---------- words
    // How far words that belong between two moments have come in, and how far they still have to rise into place.
    const shown = (a, b) => [Math.min(ease(t, a, a + 0.28), b >= LENGTH ? 1 : 1 - ease(t, b - 0.2, b)), (1 - ease(t, a, a + 0.34)) * 26 * U];
    const fit = (lines) => Math.min(122 * U, ...lines.map((l) => (960 * U * 100) / wide(ctx, l, 100)));
    for (const s of Object.values(SCENE)) {
      const [k, rise] = shown(s.from || -1, s.to), fits = k > 0 && fit(s.lines); if (k <= 0) continue;
      s.lines.forEach((l, i) => label(l, 60 * U, 154 * U + i * fits * 0.95 + rise, fits, k));
      if (s.note && !s.invite) { const [k2, r2] = shown(s.from + 0.5, s.to); label(s.note, 62 * U, 350 * U + r2, 42 * U, k2, { weight: 700, color: INK2, tight: -0.02 }); }
    }
    const end = SCENE.end, step = (n) => shown(END + 0.5 + n * 0.35, LENGTH);
    { const [k, r] = step(0); label(end.invite, 62 * U, 250 * U + r, 66 * U, k, { tight: -0.03 }); }
    { const [k, r] = step(1); label(script.address, 62 * U, 326 * U + r, 51 * U, k, { tight: -0.03 }); }
    { const [k, r] = step(2); label(end.note, 62 * U, 398 * U + r, 44 * U, k, { weight: 700, color: INK2, tight: -0.02 }); }
    end.small.forEach((l, i) => label(l, 62 * U, (1206 + i * 48) * U, 36 * U, last, { weight: 600, color: INK2, tight: -0.01 }));

    for (const say of late) say();
    // Station names, close up only. The map carries them past the edges and under the large words, so each one fades with the room it has left.
    const names = smooth((z1 - 1.25) / 0.35);
    for (const [d, text, dx, dy] of [[CLOVER, script.stations.clover, 52, -6], [OAK, script.stations.oak, 40, 17], [HOME, script.stations.home, 56, 17]]) {
      const p = toPage(RED.place(d)), x = p[0] + dx * U, y = p[1] + dy * U, size = (d === HOME ? 54 : 44) * U, tight = -0.025;
      const room = Math.min(x, W - x - wide(ctx, text, size, { tight }), y - size * 0.75 - deep, H - y - size * 0.25) - 16 * U;
      label(text, x, y, size, names * smooth(room / (60 * U)), { color: d === HOME ? INK : INK2, tight });
    }
    { const { x0, y0, x1, y1 } = FRAME, p = toPage([(x0 + x1) / 2, mix(y0, y1, 0.55)]); label(script.frame, p[0], p[1], 50 * U * (z1 / 1.2), Math.min(ease(t, ADS + 1.8, ADS + 2.2), 1 - ease(t, END - 0.5, END - 0.2)), { align: 'center', color: INK2, weight: 700, tight: -0.02 }); }
    const y = toPage(you), aboard = ease(t, T.cobalt + 0.1, T.cobalt + 0.5);
    label(script.you, y[0] + (youR * z + 16 * U), y[1] + 17 * U, 50 * U, Math.max(1 - ease(t, SHOWS - 0.1, SHOWS + 0.5), ease(t, T.home - 2.2, T.home - 1.8) * (1 - ease(t, BOARD - 0.3, BOARD))), { tight: -0.03 });
    label(script.you, y[0], y[1] - (youR * z + 20 * U), 50 * U, aboard, { align: 'center', tight: -0.03 });
  }
  return { draw, clashes };
}
