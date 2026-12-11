# Loudness to -14 LUFS / -1 dBTP (two-pass loudnorm, video copied) and QA numbers for each delivered cut.
import json, subprocess, sys, re, os
def run(c): return subprocess.run(c, capture_output=True, text=True)
def norm(src, dst):
    r = run(["ffmpeg", "-hide_banner", "-i", src, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"])
    m = json.loads(r.stderr[r.stderr.rindex("{"):])
    af = f"loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
    tmp = dst[:-4] + ".tmp.mp4"
    r = run(["ffmpeg", "-v", "error", "-y", "-i", src, "-map", "0:v", "-map", "0:a", "-c:v", "copy", "-af", af, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp])
    if r.returncode: sys.exit(r.stderr)
    os.replace(tmp, dst)
def qa(path):
    p = json.loads(run(["ffprobe", "-v", "error", "-show_entries", "format=duration,size:stream=codec_name,width,height,pix_fmt,r_frame_rate,sample_rate,channels", "-of", "json", path]).stdout)
    v = [s for s in p["streams"] if "width" in s][0]; a = [s for s in p["streams"] if "sample_rate" in s][0]
    black = run(["ffmpeg", "-i", path, "-vf", "blackdetect=d=0.3:pix_th=0.06", "-an", "-f", "null", "-"]).stderr
    blacks = re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", black)
    sil = run(["ffmpeg", "-i", path, "-af", "silencedetect=n=-45dB:d=1.5", "-vn", "-f", "null", "-"]).stderr
    sils = re.findall(r"silence_start: ([\d.]+)", sil)
    l = run(["ffmpeg", "-hide_banner", "-i", path, "-af", "loudnorm=print_format=json", "-vn", "-f", "null", "-"]).stderr
    lm = json.loads(l[l.rindex("{"):])
    # audio and video lengths agree (a sync sanity check)
    va = run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=duration", "-of", "csv=p=0", path]).stdout.strip()
    aa = run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=duration", "-of", "csv=p=0", path]).stdout.strip()
    return dict(file=os.path.basename(path), duration=round(float(p["format"]["duration"]), 2), size_mb=round(int(p["format"]["size"]) / 1e6, 1),
                video=f'{v["codec_name"]} {v["width"]}x{v["height"]} {v["pix_fmt"]} {v["r_frame_rate"]}', audio=f'{a["codec_name"]} {a["sample_rate"]} Hz {a["channels"]} ch',
                video_s=float(va), audio_s=float(aa), black=blacks, silence_starts=sils, lufs=float(lm["input_i"]), true_peak=float(lm["input_tp"]))
if __name__ == "__main__":
    out = []
    for src, dst in zip(sys.argv[1::2], sys.argv[2::2]):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        norm(src, dst); out.append(qa(dst))
    print(json.dumps(out, indent=1))
