# A small film kit for the Burn the Chat videos: title cards drawn with PIL, screen-recording scenes composed
# with ffmpeg (framed window, captions, slow push-in), one encoded file per scene joined with the concat demuxer,
# and a soundtrack mixed in numpy (scene audio, voiceover with ducking, music bed, transition swells).
import json, math, os, subprocess, wave, hashlib
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, FPS, SR = 1920, 1080, 30, 48000
FONT_DIR = "/usr/share/fonts/opentype/inter/"
ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(FPS)]


def font(weight="Bold", size=60, display=True):
    return ImageFont.truetype(f"{FONT_DIR}{'InterDisplay' if display else 'Inter'}-{weight}.otf", size)


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(" ".join(cmd[:6]) + "…\n" + r.stderr[-1500:])
    return r


def duration(path):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).stdout.strip())


def ease(x):
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3


class Theme:
    def __init__(self, bg_top, bg_bottom, accent, ink="#FFFFFF", sub="#BFD3CA", glow=None):
        self.bg_top, self.bg_bottom, self.accent, self.ink, self.sub = bg_top, bg_bottom, accent, ink, sub
        self.glow = glow or accent


def hexrgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def background(theme, seed=0):
    """Deep gradient, soft accent glow, fine grain: drawn once per film."""
    top, bot = np.array(hexrgb(theme.bg_top), np.float32), np.array(hexrgb(theme.bg_bottom), np.float32)
    y = np.linspace(0, 1, H)[:, None, None]
    img = top * (1 - y) + bot * y
    img = np.repeat(img, W, axis=1)
    yy, xx = np.mgrid[0:H, 0:W]
    g = np.array(hexrgb(theme.glow), np.float32)
    for cx, cy, r, a in [(0.18, 0.12, 0.55, 0.22), (0.86, 0.95, 0.5, 0.16)]:
        d = np.sqrt(((xx / W - cx) * 1.6) ** 2 + (yy / H - cy) ** 2) / r
        img += g[None, None, :] * (a * np.clip(1 - d, 0, 1) ** 2)[:, :, None]
    v = np.sqrt(((xx / W - 0.5) * 1.2) ** 2 + (yy / H - 0.5) ** 2)
    img *= (1 - 0.35 * np.clip(v - 0.35, 0, 1))[:, :, None]
    rng = np.random.default_rng(seed)
    img += rng.normal(0, 2.2, (H, W, 1))
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


def rounded_mask(w, h, r):
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], r, fill=255)
    return m


def shadowed(bg, box, r=22, blur=40, alpha=150, offset=18):
    """The background with a soft shadow under a window at box=(x, y, w, h)."""
    x, y, w, h = box
    sh = Image.new("L", (W, H), 0)
    ImageDraw.Draw(sh).rounded_rectangle([x, y + offset, x + w, y + h + offset], r, fill=alpha)
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    out = bg.copy()
    out.paste(Image.new("RGB", (W, H), (0, 0, 0)), (0, 0), sh)
    # a hairline glow around the window
    rim = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(rim).rounded_rectangle([x - 1, y - 1, x + w, y + h], r + 1, outline=(255, 255, 255, 46), width=2)
    out = Image.alpha_composite(out.convert("RGBA"), rim).convert("RGB")
    return out


def text_size(draw, s, f):
    b = draw.textbbox((0, 0), s, font=f)
    return b[2] - b[0], b[3] - b[1]


def caption_png(path, title, sub, theme, width=1180, center=None):
    """A lower-third: accent bar, bold line, a softer second line, on frosted dark glass."""
    tf, sf = font("Bold", 46), font("Medium", 30, display=False)
    tmp = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    tw = max(text_size(tmp, title, tf)[0], text_size(tmp, sub, sf)[0] if sub else 0)
    bw, bh = min(width, tw + 110), 150 if sub else 104
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    cxm = center if center is not None else W // 2
    x, y = max(30, cxm - bw // 2), H - bh - 54
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([x, y, x + bw, y + bh], 26, fill=(8, 14, 12, 214))
    d.rounded_rectangle([x, y, x + bw, y + bh], 26, outline=(255, 255, 255, 40), width=2)
    d.rounded_rectangle([x + 28, y + 26, x + 36, y + bh - 26], 4, fill=hexrgb(theme.accent) + (255,))
    d.text((x + 62, y + 24), title, font=tf, fill=hexrgb(theme.ink) + (255,))
    if sub:
        d.text((x + 63, y + 88), sub, font=sf, fill=hexrgb(theme.sub) + (255,))
    im.save(path)


class Film:
    def __init__(self, name, out_dir, theme, music=None):
        self.name, self.dir, self.theme = name, out_dir, theme
        os.makedirs(out_dir, exist_ok=True)
        self.scenes = []  # (file, duration, audio spec)
        self.vo = []  # (time, wav path, gain)
        self.sfx = []  # (time, kind)
        self.t = 0.0
        self.bg = background(theme)
        self.bg_path = os.path.join(out_dir, "bg.png")
        self.bg.save(self.bg_path)
        self.music = music

    def _encode_frames(self, path, frames_fn, n):
        tmp = path[:-4] + ".tmp.mp4"
        p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", *ENC, tmp], stdin=subprocess.PIPE)
        for i in range(n):
            p.stdin.write(frames_fn(i).tobytes())
        p.stdin.close()
        if p.wait() != 0:
            raise RuntimeError("encode failed " + path)
        os.replace(tmp, path)

    # ── Title cards ──
    def _cached(self, path, sig):
        sigp = path[:-4] + ".sig"
        sig = hashlib.sha1(repr(sig).encode()).hexdigest()
        hit = os.path.exists(path) and os.path.exists(sigp) and open(sigp).read() == sig
        return hit, (lambda: open(sigp, "w").write(sig))

    def card(self, lines, dur=4.0, kicker=None, foot=None, align="center", vo=None, logo=None, weight="Black", upper=False, size=None):
        """Animated title: kicker, big lines rising in one by one, footer; fades in from and out to the background."""
        idx = len(self.scenes)
        path = os.path.join(self.dir, f"s{idx:02d}.mp4")
        hit, mark = self._cached(path, ("card", lines, dur, kicker, foot, self.theme.__dict__, weight, upper, size))
        if hit:
            self._add(path, dur, None, vo)
            self.sfx.append((self.t - dur, "swell"))
            return
        n = int(round(dur * FPS))
        if upper:
            lines = [l.upper() for l in lines]
        big = font(weight, size or (112 if max(len(l) for l in lines) < 22 else 84))
        kf, ff = font("SemiBold", 30, display=False), font("Medium", 30, display=False)
        base = self.bg.copy()
        d0 = ImageDraw.Draw(base)
        heights = [text_size(d0, l, big)[1] for l in lines]
        gap = 24
        total = sum(heights) + gap * (len(lines) - 1) + (70 if kicker else 0) + (90 if foot else 0)
        y0 = (H - total) // 2
        acc = hexrgb(self.theme.accent)

        def frame(i):
            t = i / FPS
            im = base.copy().convert("RGBA")
            layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            d = ImageDraw.Draw(layer)
            y = y0
            if kicker:
                a = ease((t - 0.1) / 0.5)
                kw = text_size(d, kicker.upper(), kf)[0] + 40
                kx = (W - kw) // 2
                d.rounded_rectangle([kx, y, kx + kw, y + 48], 24, fill=acc + (int(40 * a),), outline=acc + (int(200 * a),), width=2)
                d.text((kx + 20, y + 8), kicker.upper(), font=kf, fill=acc + (int(255 * a),))
                y += 70
            for j, l in enumerate(lines):
                a = ease((t - 0.25 - 0.22 * j) / 0.7)
                lw = text_size(d, l, big)[0]
                x = (W - lw) // 2
                hi = j == len(lines) - 1 and len(lines) > 1
                d.text((x, y + 30 * (1 - a)), l, font=big, fill=(acc if hi else hexrgb(self.theme.ink)) + (int(255 * a),))
                y += heights[j] + gap
            if foot:
                a = ease((t - 0.9) / 0.6)
                fw = text_size(d, foot, ff)[0]
                d.text(((W - fw) // 2, y + 40), foot, font=ff, fill=hexrgb(self.theme.sub) + (int(255 * a),))
            if logo is not None:
                a = ease((t - 0.05) / 0.6)
                lg = logo.copy()
                lg.putalpha(lg.getchannel("A").point(lambda v: int(v * a)))
                im.alpha_composite(lg, ((W - lg.width) // 2, max(40, y0 - lg.height - 50)))
            im.alpha_composite(layer)
            # fade from and to the bare background
            fade = min(1, t / 0.35, (dur - t) / 0.45)
            out = Image.blend(base.convert("RGB"), im.convert("RGB"), max(0, fade))
            # slow drift: a gentle zoom of the whole card
            z = 1 + 0.025 * t / dur
            if z > 1.001:
                cw, ch = int(W / z), int(H / z)
                out = out.crop(((W - cw) // 2, (H - ch) // 2, (W - cw) // 2 + cw, (H - ch) // 2 + ch)).resize((W, H), Image.BILINEAR)
            return out

        self._encode_frames(path, frame, n)
        mark()
        self._add(path, dur, None, vo)
        self.sfx.append((self.t - dur, "swell"))

    # ── Screen recordings ──
    def clip(self, src, a, b, crop=None, box=None, caption=None, speed=1.0, gain=1.0, push=0.035, vo=None, fade_in=0.0, fade_out=0.0, overlays=(), panes=None):
        """Part [a, b] of a recording, framed as one or more windows on the film background. `panes` is a list of
        (crop, box): crop (x, y, w, h) of the recording shown at box (x, y, w, h). With no panes, `crop` is fitted
        in a centred window. An optional lower-third caption (title, sub) and a slow push-in over the scene."""
        idx = len(self.scenes)
        path = os.path.join(self.dir, f"s{idx:02d}.mp4")
        dur = (b - a) / speed
        hit, mark = self._cached(path, ("clip", src, os.path.getmtime(src), a, b, crop, box, caption, speed, push, fade_in, fade_out, overlays, panes, self.theme.__dict__))
        if hit:
            self._add(path, dur, (src, a, b, speed, gain), vo)
            return
        if not panes:
            cx, cy, cw, ch = crop or (0, 0, W, H)
            if box is None:
                s = min(1680 / cw, (880 if caption else 940) / ch)
                bw, bh = int(cw * s) // 2 * 2, int(ch * s) // 2 * 2
                box = ((W - bw) // 2, (H - bh) // 2 - (40 if caption else 0), bw, bh)
            panes = [((cx, cy, cw, ch), box)]
        elif push == 0.035:
            push = 0.012
        bg = self.bg
        for _, bx in panes:
            bg = shadowed(bg, bx)
        bgp = os.path.join(self.dir, f"bg{idx:02d}.png")
        bg.save(bgp)
        inputs = ["-loop", "1", "-framerate", str(FPS), "-i", bgp, "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", src]
        k = 2
        f = [f"[1:v]setpts=(PTS-STARTPTS)/{speed},fps={FPS},split={len(panes)}" + "".join(f"[src{i}]" for i in range(len(panes)))]
        last = "0:v"
        for i, ((cx, cy, cw, ch), (x, y, bw, bh)) in enumerate(panes):
            maskp = os.path.join(self.dir, f"mask{idx:02d}_{i}.png")
            rounded_mask(bw, bh, 22).save(maskp)
            inputs += ["-loop", "1", "-framerate", str(FPS), "-i", maskp]
            f.append(f"[src{i}]crop={cw}:{ch}:{cx}:{cy},scale={bw}:{bh}:flags=lanczos,format=rgba[v{i}]")
            f.append(f"[{k}:v]format=gray[m{i}]")
            f.append(f"[v{i}][m{i}]alphamerge[vr{i}]")
            f.append(f"[{last}][vr{i}]overlay={x}:{y}:shortest=1[c{i}]")
            last = f"c{i}"
            k += 1
        for ov in overlays:  # (png, start, end) extra stills, e.g. a highlight ring
            png, s0, s1 = ov
            inputs += ["-loop", "1", "-framerate", str(FPS), "-i", png]
            f.append(f"[{k}:v]format=rgba,fade=in:st={s0}:d=0.3:alpha=1,fade=out:st={s1 - 0.3}:d=0.3:alpha=1[o{k}]")
            f.append(f"[{last}][o{k}]overlay=0:0[q{k}]")
            last = f"q{k}"
            k += 1
        if caption:
            capp = os.path.join(self.dir, f"cap{idx:02d}.png")
            ctr = panes[0][1][0] + panes[0][1][2] // 2 if len(panes) > 1 else None
            caption_png(capp, caption[0], caption[1] if len(caption) > 1 else "", self.theme, width=1240 if ctr else 1180, center=ctr)
            inputs += ["-loop", "1", "-framerate", str(FPS), "-i", capp]
            f.append(f"[{k}:v]format=rgba,fade=in:st=0.35:d=0.45:alpha=1,fade=out:st={max(0.5, dur - 0.55):.3f}:d=0.4:alpha=1[cap]")
            f.append(f"[{last}][cap]overlay=0:0[cc]")
            last = "cc"
            k += 1
        if push:
            f.append(f"[{last}]scale=w='trunc({W}*(1+{push}*t/{dur:.3f})/2)*2':h=-2:eval=frame,crop={W}:{H}:(iw-{W})/2:(ih-{H})/2[pz]")
            last = "pz"
        fades = []
        if fade_in:
            fades.append(f"fade=in:st=0:d={fade_in}")
        if fade_out:
            fades.append(f"fade=out:st={dur - fade_out:.3f}:d={fade_out}")
        f.append(f"[{last}]{','.join(fades) or 'null'},format=yuv420p[out]")
        tmp = path[:-4] + ".tmp.mp4"
        run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(f), "-map", "[out]", "-t", f"{dur:.3f}", *ENC, tmp])
        os.replace(tmp, path)
        mark()
        self._add(path, dur, (src, a, b, speed, gain), vo)

    def still(self, png_fn, dur, vo=None):
        idx = len(self.scenes)
        path = os.path.join(self.dir, f"s{idx:02d}.mp4")
        n = int(round(dur * FPS))
        self._encode_frames(path, lambda i: png_fn(i / FPS, dur), n)
        self._add(path, dur, None, vo)

    def _add(self, path, dur, audio, vo):
        real = duration(path)
        self.scenes.append((path, real, audio, self.t))
        if vo:
            for item in vo if isinstance(vo, list) else [vo]:
                off, wavp = item[0], item[1]
                self.vo.append((self.t + off, wavp, item[2] if len(item) > 2 else 1.0))
        self.t += real

    # ── Sound ──
    def render(self, out_path, music_gain=0.16, duck_to=0.28, vo_gain=1.0):
        lst = os.path.join(self.dir, "list.txt")
        with open(lst, "w") as fh:
            for p, *_ in self.scenes:
                fh.write(f"file '{os.path.abspath(p)}'\n")
        video = os.path.join(self.dir, "video.mp4")
        run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", video])
        total = duration(video)
        n = int(total * SR) + SR
        scene = np.zeros((n, 2), np.float32)
        for p, d, audio, t0 in self.scenes:
            if not audio:
                continue
            src, a, b, speed, gain = audio
            pcm = decode(src, a, b - a, speed)
            i = int(t0 * SR)
            m = min(len(pcm), n - i, int(d * SR))
            env = np.ones(m, np.float32)
            r = min(m, int(0.12 * SR))
            env[:r] = np.linspace(0, 1, r)
            env[m - r :] = np.linspace(1, 0, r)
            scene[i : i + m] += pcm[:m] * gain * env[:, None]
        vo = np.zeros((n, 2), np.float32)
        active = np.zeros(n, np.float32)
        for t, wavp, g in self.vo:
            pcm = read_wav(wavp)
            i = int(t * SR)
            m = min(len(pcm), n - i)
            vo[i : i + m] += pcm[:m] * g * vo_gain
            active[max(0, i - int(0.25 * SR)) : i + m + int(0.35 * SR)] = 1
        # smooth ducking envelope
        k = int(0.25 * SR)
        duck = np.convolve(active, np.ones(k) / k, mode="same")
        duck_env = 1 - (1 - duck_to) * np.clip(duck, 0, 1)
        mus = np.zeros((n, 2), np.float32)
        if self.music is not None:
            m = self.music(total + 1)
            mus[: min(n, len(m))] = m[: min(n, len(m))]
            mus *= music_gain * (1 - 0.45 * np.clip(duck, 0, 1))[:, None]
            # fade out at the end
            e = int(2.5 * SR)
            end = int(total * SR)
            mus[end - e : end] *= np.linspace(1, 0, e)[:, None]
            mus[end:] = 0
        sfx = np.zeros((n, 2), np.float32)
        for t, kind in self.sfx:
            s = swell() if kind == "swell" else hit()
            i = max(0, int((t - (0.5 if kind == "swell" else 0)) * SR))
            m = min(len(s), n - i)
            sfx[i : i + m] += s[:m]
        mix = scene * duck_env[:, None] + vo + mus + sfx * 0.5
        peak = np.abs(mix).max() or 1
        mix = np.tanh(mix / max(peak, 1e-6) * 1.15) * 0.89
        mix = mix[: int(total * SR)]
        wavp = os.path.join(self.dir, "mix.wav")
        write_wav(wavp, mix)
        tmp = out_path[:-4] + ".tmp.mp4"
        run(["ffmpeg", "-v", "error", "-y", "-i", video, "-i", wavp, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", tmp])
        os.replace(tmp, out_path)
        return total


def decode(src, start, length, speed=1.0):
    af = f"atempo={speed}" if speed != 1.0 else "anull"
    r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{start:.3f}", "-t", f"{length:.3f}", "-i", src, "-vn", "-af", af, "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True)
    return np.frombuffer(r.stdout, np.float32).reshape(-1, 2).copy()


def read_wav(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True)
    return np.frombuffer(r.stdout, np.float32).reshape(-1, 2).copy()


def write_wav(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def swell(d=1.1):
    t = np.linspace(0, d, int(d * SR), False)
    rng = np.random.default_rng(1)
    noise = rng.normal(0, 1, len(t))
    # band-limited rising whoosh: noise through a moving one-pole low-pass
    out = np.zeros_like(noise)
    y = 0.0
    cut = 0.02 + 0.25 * (t / d) ** 2
    for i in range(0, len(t)):
        y += cut[i] * (noise[i] - y)
        out[i] = y
    env = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 2
    s = out * env * 0.35
    return np.stack([s, s * 0.9], 1).astype(np.float32)


def hit(d=1.6):
    t = np.linspace(0, d, int(d * SR), False)
    body = np.sin(2 * np.pi * (48 + 60 * np.exp(-t * 18)) * t) * np.exp(-t * 3.2)
    rng = np.random.default_rng(2)
    crack = rng.normal(0, 1, len(t)) * np.exp(-t * 28) * 0.4
    s = (body + crack) * 0.7
    return np.stack([s, s], 1).astype(np.float32)


def say(text, voice, path, speed=1.0, server="http://127.0.0.1:8890"):
    """Voiceover line from the local Kokoro speech server, cached by text and voice."""
    if os.path.exists(path):
        return path
    import urllib.request
    req = urllib.request.Request(server + "/v1/audio/speech", data=json.dumps({"input": text, "voice": voice, "speed": speed}).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r, open(path, "wb") as f:
        f.write(r.read())
    return path


def wav_len(path):
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()
