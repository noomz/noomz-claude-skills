#!/usr/bin/env bash
# Mic + app-tap check for --tap-app's sources.wav (left = mic, right = app).
# Run it in your own terminal: the shell needs microphone permission, or the mic records silence.
#   bash test-sources.sh "APP NAME" [SECONDS]
# While it records: play audio in APP (a video, a song, a test call) and talk into the mic.
# Pass: sources.wav is 16 kHz stereo; mic and app levels > -60 dBFS; sources.wav and the joined
# 20 s chunks (= full.wav) differ by <= 1 frame; full.wav = mic + app sample by sample (|err| <= 2 LSB).
set -euo pipefail
app=${1:?usage: bash test-sources.sh "APP NAME" [SECONDS]}
secs=${2:-30}
here=$(cd "$(dirname "$0")" && pwd)
export MEETING_HOME=$(mktemp -d "${TMPDIR:-/tmp}/meeting-sources-test.XXXXXX")
name=test-sources
mdir=$MEETING_HOME/$name

python3 "$here/meeting.py" start "$name" --tap-app "$app" >/dev/null
echo "recording ${secs}s into $mdir — play audio in '$app' and talk now"
for ((s = secs; s > 0; s--)); do printf '\r%3d s left ' "$s"; sleep 1; done
printf '\rstopping (the last chunk is transcribed first)...\n'
python3 "$here/meeting.py" stop >/dev/null


echo "--- recorder.log levels"
grep -E 'capturing|levels:|stopped|error|failed' "$mdir/recorder.log" || true

python3 - "$mdir" <<'PY'
import array, math, pathlib, sys, wave
mdir = pathlib.Path(sys.argv[1])
src = mdir / "sources.wav"
if not src.exists():
    sys.exit("FAIL: no sources.wav (old meeting-capture binary? it rebuilds when meeting-capture.swift is newer)")
raw = src.read_bytes()
hdr = raw[:44]
ch, rate, bits = int.from_bytes(hdr[22:24], "little"), int.from_bytes(hdr[24:28], "little"), int.from_bytes(hdr[34:36], "little")
data_size = int.from_bytes(hdr[40:44], "little")
st = array.array("h", raw[44:44 + (len(raw) - 44) // 4 * 4])
frames = len(st) // 2
full = array.array("h")  # the chunks joined, as `meeting.py final` builds full.wav
for c in sorted((mdir / "chunks").glob("*.wav")):
    with wave.open(str(c)) as w:
        full.frombytes(w.readframes(w.getnframes()))
mic, tap = st[0::2], st[1::2]

def dbfs(x):
    if not x:
        return float("-inf")
    ms = sum(v * v for v in x) / len(x)
    return 20 * math.log10(math.sqrt(ms) / 32768) if ms else float("-inf")

n = min(frames, len(full))
err = [abs(full[k] - max(-32768, min(32767, mic[k] + tap[k]))) for k in range(n)]
worst = max(err, default=0)
lm, lt = dbfs(mic), dbfs(tap)
checks = [
    ("format 16 kHz stereo s16", ch == 2 and rate == 16000 and bits == 16, f"{ch} ch, {rate} Hz, {bits} bit"),
    ("header size patched", data_size == frames * 4, f"data {data_size} B vs {frames * 4} B on disk"),
    ("mic level > -60 dBFS", lm > -60, f"{lm:.1f} dBFS"),
    ("app level > -60 dBFS", lt > -60, f"{lt:.1f} dBFS"),
    ("frame mismatch <= 1", abs(frames - len(full)) <= 1, f"sources {frames} vs full {len(full)} ({frames / 16000:.1f} s)"),
    ("full = mic + app (<= 2 LSB)", worst <= 2, f"max |err| {worst}, {sum(e > 2 for e in err)} samples over"),
]
print("--- checks")
for label, ok, detail in checks:
    print(f"{'PASS' if ok else 'FAIL'}  {label:30} {detail}")
print(f"files: {mdir}")
sys.exit(0 if all(ok for _, ok, _ in checks) else 1)
PY
