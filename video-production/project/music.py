# Music beds synthesised in numpy (no samples): a warm kalimba groove, a bright driving pluck track, and a
# trailer score with pulses, risers and impacts on given beats. All return float32 stereo at 48 kHz.
import numpy as np

SR = 48000


def note(n):  # MIDI → Hz
    return 440.0 * 2 ** ((n - 69) / 12)


def _t(d):
    return np.arange(int(d * SR)) / SR


def _place(buf, start, sig):
    i = int(start * SR)
    if i >= len(buf):
        return
    m = min(len(sig), len(buf) - i)
    buf[i : i + m] += sig[:m]


def lowpass(x, cutoff):
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    # vectorised one-pole via scipy-free block trick is overkill: a short python loop over blocks
    from scipy.signal import lfilter

    return lfilter([1 - a], [1, -a], x).astype(np.float32)


def pad(freqs, d, bright=0.5):
    t = _t(d)
    s = np.zeros_like(t)
    for f in freqs:
        for det in (-0.12, 0.0, 0.11):
            ff = f * 2 ** (det / 12)
            for h, amp in ((1, 1.0), (2, 0.35 * bright), (3, 0.18 * bright), (4, 0.08 * bright)):
                s += amp * np.sin(2 * np.pi * ff * h * t + det * 7)
    env = np.minimum(1, t / 1.2) * np.minimum(1, (d - t) / 1.0)
    return (s * env / (len(freqs) * 3)).astype(np.float32)


def kalimba(f, d=1.4):
    t = _t(d)
    s = np.sin(2 * np.pi * f * t) * np.exp(-t * 4) + 0.35 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 14)
    s *= np.minimum(1, t / 0.004)
    return s.astype(np.float32)


def pluck(f, d=0.5, bright=1.0):
    t = _t(d)
    s = np.zeros_like(t)
    for h in range(1, 7):
        s += (bright ** (h - 1)) / h * np.sin(2 * np.pi * f * h * t) * np.exp(-t * (6 + h * 4))
    return (s * np.minimum(1, t / 0.003)).astype(np.float32)


def kick(d=0.45, punch=1.0):
    t = _t(d)
    f = 45 + 95 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t * 7) * punch).astype(np.float32)


def shaker(d=0.09, seed=0):
    t = _t(d)
    n = np.random.default_rng(seed).normal(0, 1, len(t))
    n = lowpass(n - np.convolve(n, np.ones(4) / 4, mode="same"), 9000)  # band-limited hiss
    return (n * np.exp(-t * 60) * 0.18 * np.minimum(1, t / 0.002)).astype(np.float32)


def clap(d=0.2, seed=3):
    t = _t(d)
    n = np.random.default_rng(seed).normal(0, 1, len(t))
    env = np.exp(-t * 25) + 0.6 * np.exp(-((t - 0.012) ** 2) / 0.00002)
    return (n * env * 0.3).astype(np.float32)


def stereo(x, width=0.0, pan=0.0):
    l = x * (1 - max(0, pan)) ; r = x * (1 + min(0, pan))
    return np.stack([l, r], 1)


def warm(d, bpm=92):
    """Kalimba groove over a soft pad: Am7 – Fmaj7 – Cmaj7 – G6, two bars each."""
    beat = 60 / bpm
    out = np.zeros((int(d * SR) + SR * 2, 2), np.float32)
    chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 59, 64], [55, 59, 62, 64]]
    bars = 2
    pent = [69, 72, 74, 76, 79, 81]
    rng = np.random.default_rng(4)
    t = 0.0
    k = 0
    while t < d:
        ch = chords[k % 4]
        seg = bars * 4 * beat
        out += 0  # keep shape
        _place(out[:, 0], t, pad([note(n) for n in ch], seg + 1.0, 0.45) * 0.5)
        _place(out[:, 1], t, pad([note(n + 12) for n in ch[:2]], seg + 1.0, 0.3) * 0.25)
        # sub bass on the root, beats 1 and 3
        for b in range(bars * 4):
            if b % 2 == 0:
                bs = pluck(note(ch[0] - 24), beat * 1.8, 0.2) * 0.55
                _place(out[:, 0], t + b * beat, bs)
                _place(out[:, 1], t + b * beat, bs)
            # kalimba eighths, chord tones + pentatonic colour
            for e in range(2):
                if rng.random() < (0.85 if e == 0 else 0.55) and t > 2.0:
                    n = rng.choice(ch[1:] + [p for p in pent if p % 12 in [c % 12 for c in ch]] or ch) + 12
                    s = kalimba(note(n)) * (0.33 if e == 0 else 0.22)
                    pan = rng.uniform(-0.5, 0.5)
                    _place(out[:, 0], t + b * beat + e * beat / 2, s * (1 - max(0, pan)))
                    _place(out[:, 1], t + b * beat + e * beat / 2, s * (1 + min(0, pan)))
            # soft shaker on the off-beats after the intro
            if t > 6.0:
                sh = shaker(seed=b + k * 8)
                _place(out[:, 0], t + b * beat + beat / 2, sh * 0.8)
                _place(out[:, 1], t + b * beat + beat / 2, sh)
                if b % 4 == 0 and t > 10.0:
                    kk = kick(0.4, 0.55)
                    _place(out[:, 0], t + b * beat, kk)
                    _place(out[:, 1], t + b * beat, kk)
        t += seg
        k += 1
    out /= max(1e-6, np.abs(out).max())
    return out[: int(d * SR)] * 0.8


def drive(d, bpm=118):
    """Bright pluck arpeggios, four-on-the-floor kick and claps: F#m – D – A – E."""
    beat = 60 / bpm
    out = np.zeros((int(d * SR) + SR * 2, 2), np.float32)
    chords = [[54, 57, 61], [50, 54, 57], [57, 61, 64], [52, 56, 59]]
    t = 0.0
    k = 0
    while t < d:
        ch = chords[k % 4]
        seg = 4 * beat
        _place(out[:, 0], t, pad([note(n) for n in ch], seg + 0.6, 0.6) * 0.35)
        _place(out[:, 1], t, pad([note(n) for n in ch], seg + 0.6, 0.6) * 0.35)
        arp = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 24]
        for s16 in range(16):
            n = arp[s16 % 4]
            p = pluck(note(n), 0.35, 0.8) * (0.28 if s16 % 4 == 0 else 0.18)
            pan = -0.35 if s16 % 2 else 0.35
            _place(out[:, 0], t + s16 * beat / 4, p * (1 - max(0, pan)))
            _place(out[:, 1], t + s16 * beat / 4, p * (1 + min(0, pan)))
        if t >= 4 * beat * 2:
            for b in range(4):
                kk = kick(0.4, 0.9)
                _place(out[:, 0], t + b * beat, kk)
                _place(out[:, 1], t + b * beat, kk)
                sh = shaker(seed=b + k)
                _place(out[:, 0], t + b * beat + beat / 2, sh)
                _place(out[:, 1], t + b * beat + beat / 2, sh)
            for b in (1, 3):
                c = clap(seed=k + b)
                _place(out[:, 0], t + b * beat, c)
                _place(out[:, 1], t + b * beat, c * 0.9)
        bs = pluck(note(ch[0] - 12), beat * 3.5, 0.3) * 0.5
        _place(out[:, 0], t, bs)
        _place(out[:, 1], t, bs)
        t += seg
        k += 1
    out /= max(1e-6, np.abs(out).max())
    return out[: int(d * SR)] * 0.8


def trailer(d, hits=(), bpm=96, rise_to=None):
    """Low drone, a pulse that tightens, risers into `hits` (seconds) with braams and impacts, a final rise."""
    beat = 60 / bpm
    n = int(d * SR) + SR * 4
    out = np.zeros((n, 2), np.float32)
    t = _t(d + 4)
    # drone in D: root + fifth, slowly opening filter
    drone = (np.sin(2 * np.pi * note(38) * t) + 0.6 * np.sin(2 * np.pi * note(45) * t) + 0.3 * np.sin(2 * np.pi * note(50) * t * 1.002))
    drone *= 0.35 * np.minimum(1, t / 3)
    out[:, 0] += drone[:n]
    out[:, 1] += drone[:n] * 0.97
    # pulse: sixteenth-note low synth, louder as time goes on
    tt = 0.0
    while tt < d:
        prog = tt / d
        div = 2 if prog < 0.35 else 4
        p = pluck(note(50 if int(tt / (beat * 8)) % 2 == 0 else 46), 0.18, 0.5) * (0.15 + 0.25 * prog)
        _place(out[:, 0], tt, p)
        _place(out[:, 1], tt, p)
        if prog > 0.3 and abs((tt / beat) % 1) < 1e-6:
            kk = kick(0.5, 0.5 + 0.6 * prog)
            _place(out[:, 0], tt, kk)
            _place(out[:, 1], tt, kk)
        tt += beat / div
    for h in hits:
        # riser into the hit
        rd = 2.2
        rt = _t(rd)
        noise = np.random.default_rng(int(h * 10)).normal(0, 1, len(rt))
        # filtered noise opening up: four bands, each fading in as the riser climbs
        riser = np.zeros_like(rt)
        for j, fc in enumerate((300, 900, 2500, 6000)):
            riser += lowpass(noise, fc) * np.clip((rt / rd) * 4 - j, 0, 1) ** 2 * 0.06
        sweep = np.sin(2 * np.pi * np.cumsum(200 + 1800 * (rt / rd) ** 2) / SR) * (rt / rd) ** 2 * 0.08
        _place(out[:, 0], h - rd, (riser + sweep).astype(np.float32))
        _place(out[:, 1], h - rd, (riser * 0.9 + sweep).astype(np.float32))
        # braam: low brassy chord with growl
        bd = 3.0
        bt = _t(bd)
        braam = np.zeros_like(bt)
        for f in (note(38), note(45), note(50), note(53)):
            for hh in range(1, 9):
                braam += np.sin(2 * np.pi * f * hh * bt + hh) / hh ** 1.1
        braam *= np.exp(-bt * 1.1) * np.minimum(1, bt / 0.03) * 0.18
        imp = np.zeros_like(braam)
        k1 = kick(1.4, 1.6)
        imp[: len(k1)] = k1
        _place(out[:, 0], h, (braam + imp).astype(np.float32))
        _place(out[:, 1], h, (braam * 0.95 + imp).astype(np.float32))
    out /= max(1e-6, np.abs(out).max())
    return out[: int(d * SR)] * 0.85
