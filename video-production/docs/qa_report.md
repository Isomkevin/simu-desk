# Simu Desk Live: QA

Measured with ffprobe and ffmpeg (blackdetect d≥0.3 s, silencedetect −45 dB d≥1.5 s, loudnorm). Loudness normalised to −14 LUFS integrated, true peak under −1 dBTP. Frames sampled across each cut and checked by eye: captions sit clear of the evidence, text readable at 1080p (small UI text is reframed with push-ins).

| File | Duration | Video | Audio | Loudness | True peak | Black frames | Silence ≥1.5 s | A/V length |
|---|---|---|---|---|---|---|---|---|
| simu-desk-live_submission_v1.mp4 | 69.9 s | h264 1920x1080 yuv420p 30/1 | aac 48000 Hz 2 ch | -14.16 LUFS | -1.32 dBTP | none | none | 69.70 / 69.90 s |
| simu-desk-live_extended_2m05.mp4 | 125.4 s | h264 1920x1080 yuv420p 30/1 | aac 48000 Hz 2 ch | -14.12 LUFS | -1.31 dBTP | none | none | 125.27 / 125.40 s |

Plays end to end; audio and video streams match in length (within one frame); no black frames; no silent gaps.
