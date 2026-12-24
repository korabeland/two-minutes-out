# Makes the film's music from arithmetic: plucked notes on a steady pulse. No samples, no borrowed tune and nothing like a door chime.
#   music.py OUT.wav
# The moments of the train and the scenes come from script.json, so the music follows the picture.
import json, pathlib, sys, wave
import numpy as np

script = json.loads((pathlib.Path(__file__).resolve().parent / 'script.json').read_text())
T, SCENES, END = script['train'], script['scenes'], script['seconds']
SR = 48000
S = 0.2                                      # one pulse: every event in the film falls on one
rng = np.random.default_rng(7)
mix = np.zeros((int(SR * (END + 4)), 2))
hz = lambda n: 440 * 2 ** ((n - 69) / 12)

def put(sig, at, gain, pan=0.0):
    i = int(at * SR); n = min(len(sig), len(mix) - i)
    mix[i:i+n, 0] += sig[:n] * gain * np.cos((pan + 1) * np.pi / 4); mix[i:i+n, 1] += sig[:n] * gain * np.sin((pan + 1) * np.pi / 4)

def wood(n, long=0.9):                       # a soft wooden bar
    t = np.arange(int(SR * long)) / SR; f = hz(n)
    s = np.sin(2*np.pi*f*t) * np.exp(-t*5.2) + 0.26*np.sin(2*np.pi*3.93*f*t) * np.exp(-t*17) + 0.07*np.sin(2*np.pi*9.2*f*t) * np.exp(-t*42)
    k = rng.standard_normal(len(t)) * np.exp(-t*420) * 0.10
    return (s + k) * np.minimum(1, t / 0.0025) * np.minimum(1, (long - t) / 0.05)

def pluck(n, long=1.5):                      # a plucked low string
    f = hz(n); P = int(SR / f); buf = rng.uniform(-1, 1, P); buf = np.convolve(buf, np.ones(9)/9, 'same'); out = np.empty(int(SR * long))
    for i in range(0, len(out), P):
        m = min(P, len(out) - i); out[i:i+m] = buf[:m]; buf = 0.994 * (0.5 * buf + 0.25 * np.roll(buf, 1) + 0.25 * np.roll(buf, -1))
    t = np.arange(len(out)) / SR; return out * np.exp(-t * 1.7) * np.minimum(1, (long - t) / 0.05) * 2.2

def bow(notes, long, rise=0.5, fall=0.9):    # quiet held strings
    t = np.arange(int(SR * long)) / SR; s = 0
    for n in notes:
        for d in (-0.06, 0.05): f = hz(n + d); s = s + sum(np.sin(2*np.pi*f*h*t + n + h) / h ** 2.1 for h in (1, 2, 3, 4))
    return s / len(notes) * np.minimum(1, t / rise) * np.clip((long - t) / fall, 0, 1)

p = lambda seconds: round(seconds / S)
clover, go1, oak, go2, home, go3, cobalt = (p(T[k]) for k in ('clover', 'leaveClover', 'oak', 'leaveOak', 'home', 'leaveHome', 'cobalt'))
when, rows, ads, end = (p(SCENES[k]['from']) for k in ('when', 'list', 'ads', 'end'))
D, Bm, G, A, Em = (38, (62, 66, 69)), (35, (62, 66, 71)), (43, (62, 67, 71)), (45, (64, 69, 73)), (40, (64, 67, 71))
half = lambda a, b: (a + b) // 2
third = lambda a, b, n: a + (b - a) * n // 3

# from pulse, to pulse, chord, the notes the pulse walks through, how loud, a note on every how many pulses, the lower second voice
PARTS = [
    (0, half(0, when), D, (69, 74, 76), 0.80, 2, False),                             # Where is your train? Sparse.
    (half(0, when), when, Bm, (71, 74, 78), 0.84, 2, False),
    (when, clover, G, (71, 74, 79, 74, 76), 0.88, 1, False),                         # the train turns black, and the pulse sets in
    (clover, go1, Em, (71, 76), 0.80, 2, False),                                     # thin while the train stands
    (go1, half(go1, oak), G, (71, 74, 79, 74, 76), 0.95, 1, False),
    (half(go1, oak), oak, A, (73, 76, 81, 76, 78), 0.98, 1, False),
    (oak, go2, Bm, (74, 78), 0.86, 2, False),
    (go2, third(go2, home, 1), G, (71, 74, 79, 74, 76), 1.00, 1, True),              # the ride to your station builds
    (third(go2, home, 1), third(go2, home, 2), Em, (71, 76, 79, 76, 78), 1.06, 1, True),
    (third(go2, home, 2), home, A, (73, 76, 81, 76, 79), 1.14, 1, True),
    (go3, rows + 7, D, (69, 74, 78, 74, 76), 0.92, 1, False),                        # off again
    (rows + 7, third(rows + 7, ads, 1) + 3, G, (71, 74, 79, 74, 76), 0.95, 1, True), # trains and buses: a second voice at its own step
    (third(rows + 7, ads, 1) + 3, third(rows + 7, ads, 2) + 2, Bm, (71, 74, 78, 74, 76), 0.95, 1, True),
    (third(rows + 7, ads, 2) + 2, ads, A, (73, 76, 81, 76, 78), 0.95, 1, True),
    (end, half(end, cobalt), G, (71, 74, 79, 74, 76), 0.92, 1, False),               # the whole map again
    (half(end, cobalt), cobalt, A, (73, 76, 81, 76, 78), 1.00, 1, True),
]
for a, b, (bass, held), walk, loud, every, second in PARTS:
    put(bow(held, (b - a) * S + 0.7), a * S, 0.045); put(pluck(bass), a * S, 0.30, -0.1)
    if b - a > 6: put(pluck(bass + 7), half(a, b) * S, 0.20, 0.12)
    for k in range(a, b):
        if (k - a) % every: continue
        accent = 1.0 if (k - a) % 8 in (0, 3, 6) else 0.62
        put(wood(walk[(k - a) // every % len(walk)]), k * S, 0.17 * accent * loud, 0.35 * np.sin(k * 1.7))
        if second and (k - a) % 3 == 0: put(wood(walk[(k - a) // 3 % len(walk)] - 12), k * S, 0.12 * loud, -0.35)

# the minutes counted: three knocks for 3, two for 2, one for 1. The same note each time, so that it is no chime.
for at, n in ((when + 1, 3), (go1 + 1, 2), (go2 + 1, 1)):
    for k in range(n): put(wood(86, 0.7), (at + k) * S, 0.085, 0.1)

def rest(at, high=74):                       # the pulse stops on one open chord
    put(pluck(38, 3.2), at * S, 0.42); put(bow((62, 66, 69, high), 3.6, 0.12, 2.2), at * S, 0.075)
    for i, n in enumerate((62, 69, 74, 78)): put(wood(n, 1.6), at * S + i * 0.012, 0.17, -0.3 + 0.2 * i)
rest(home)                                   # your train is here, then a light note for each rider who boards and a brighter one for you
for k, n in ((3, 74), (4, 76), (5, 78), (7, 81)): put(wood(n, 1.2), (home + k) * S, 0.12, 0.2)

# No ads: the music leaves room as well
put(pluck(38, 3.2), ads * S, 0.30); put(bow((62, 69), (end - ads) * S + 0.8, 0.8, 1.6), ads * S, 0.040)
for k, n in ((5, 81), (12, 78), (19, 76)): put(wood(n, 1.6), (ads + k) * S, 0.10, 0.15)

rest(cobalt)
for k, n in ((5, 66), (6, 74), (10, 81)): put(wood(n, 1.8), (cobalt + k) * S, 0.12, 0.1)

# wheels: soft brushed noise that follows the train's speed
t = np.arange(int(SR * END)) / SR; n = rng.standard_normal(len(t)); F = np.fft.rfft(n); f = np.fft.rfftfreq(len(n), 1/SR); n = np.fft.irfft(F * np.exp(-((f - 900) / 700) ** 2), len(n)); n /= np.abs(n).max()
points = [(0, 0.6), (T['clover'] - 1.6, 0.6), (T['clover'], 0), (T['leaveClover'], 0), (T['leaveClover'] + 1.2, 0.9), (T['oak'] - 1.2, 1), (T['oak'], 0), (T['leaveOak'], 0),
          (T['leaveOak'] + 1.5, 1), (T['home'] - 1.6, 1), (T['home'], 0), (T['leaveHome'], 0), (T['leaveHome'] + 2.5, 0.8), (T['cobalt'] - 3, 0.7), (T['cobalt'], 0), (END, 0)]
speed = np.interp(t, *zip(*points)); tick = 0.55 + 0.45 * np.exp(-((t % S) / 0.05))
mix[:len(t)] += (n * speed * tick * 0.028)[:, None]

# a small room, then level
wet = np.zeros_like(mix)
for d, g in ((0.031, .22), (0.047, .18), (0.071, .14), (0.103, .10), (0.151, .07), (0.211, .05)):
    i = int(d * SR); wet[i:] += mix[:-i][:, ::-1] * g
out = (mix + wet)[:int(SR * END)]; at = np.arange(len(out)) / SR; out *= np.clip((END - at) / 1.4, 0, 1)[:, None]
out = np.tanh(out / np.abs(out).max() * 1.35); out *= 0.80 / np.abs(out).max()
with wave.open(sys.argv[1], 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((out * 32767).astype('<i2').tobytes())
