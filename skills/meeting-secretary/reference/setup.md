# Setup — first run and permission errors

macOS only (the live phase also needs Claude Code, see SKILL.md): the mic is captured by a small native helper (`scripts/capture/meeting-capture.swift`,
built on first live start with `swiftc` from the Xcode command line tools; ffmpeg's `avfoundation` input drops ~12%
of audio), window capture uses `screencapture` and CoreGraphics. Apple Silicon is assumed for speed.
Speech windows come from Silero VAD: `curl -L -o ~/.local/share/transcribe.cpp/models/silero-vad-v6.2-F32.gguf https://huggingface.co/handy-computer/silero-vad-v6.2-gguf/resolve/main/silero-vad-v6.2-F32.gguf`.

## Install

1. ffmpeg: `brew install ffmpeg`
2. transcribe.cpp (the local recognizer), built into `~/.local/share/transcribe.cpp` by
   default (anywhere else works with `TCPP_HOME`):

   ```bash
   git clone https://github.com/handy-computer/transcribe.cpp ~/.local/share/transcribe.cpp
   cd ~/.local/share/transcribe.cpp && cmake -B build && cmake --build build -j
   ```

3. The model (2.2 GB):

   ```bash
   mkdir -p ~/.local/share/transcribe.cpp/models
   curl -L -o ~/.local/share/transcribe.cpp/models/Qwen3-ASR-1.7B-Q8_0.gguf \
     https://huggingface.co/handy-computer/Qwen3-ASR-1.7B-gguf/resolve/main/Qwen3-ASR-1.7B-Q8_0.gguf
   ```

4. Optional, the Thai fine-tune r2 (not published; built from the r2 training checkpoint):

   ```bash
   cd ~/.local/share/transcribe.cpp
   uv run --no-project --with numpy --with torch --with safetensors --with gguf --with librosa \
     python scripts/convert-qwen3_asr.py <r2-checkpoint-dir> models/qwen3-asr-1.7b-r2-BF16.gguf --variant qwen3-asr-1.7b
   build/bin/transcribe-quantize models/qwen3-asr-1.7b-r2-BF16.gguf models/qwen3-asr-1.7b-r2-Q8_0.gguf --quant Q8_0
   ```

   When `models/qwen3-asr-1.7b-r2-Q8_0.gguf` exists, both passes use it. r2 trained with an
   empty system prompt, so any vocab prompt costs it about 4 CER points; the generic list buys
   nothing, but project terms bring names back. r2 therefore gets the vocab prompt only when
   `.claude/meeting-vocab.txt` or the meeting's `vocab-extra.txt` has terms. On two project meetings
   with the project list: CER 38.4 vs 41.7 for stock + vocab, project terms 19 vs 22 of 74.
   Remove or rename the file, or set `MEETING_MODEL`, to go back to stock.

`MEETING start` and `MEETING final` check for `build/bin/transcribe-cli` and the model
and print these steps when either is missing.

## Environment variables

| Variable | Default | Use |
|---|---|---|
| `TCPP_HOME` | `~/.local/share/transcribe.cpp` | where transcribe.cpp is built |
| `MEETING_HOME` | `<project>/.meetings` | data root for all meetings |
| `MEETING_DEVICE` | `default` (the system input) | default audio input when `--device` is not given |
| `MEETING_MODEL` | r2 GGUF if present, else stock | ASR GGUF path; with the r2 file the vocab prompt is sent only if project or meeting terms exist |

## Permissions

The terminal app that runs the agent (Claude Code, Codex, or Pi; Terminal, iTerm2, Ghostty, ...) needs, in
System Settings → Privacy & Security:

- **Microphone** — without it the recorder exits at once and `recorder.log` says
  `ERROR recorder exited by itself`.
- **Screen Recording** — only for screen video. Without it `snap` returns
  `blank: true` and `windows` shows no titles. Restart the terminal after granting.

## Recording the other side of an online call

The mic alone picks up remote speakers faintly from the speakers, and not at all on
headphones. Install a system-audio loopback device (BlackHole, eqMac or Loopback),
route the call's output through it (or into an aggregate device with the mic), and record that
one device: two live mics mixed give steady noise, so `--device` twice is refused.

Simpler, with no loopback driver: `--tap-app "Microsoft Teams"` taps the app's audio output
digitally through a Core Audio process tap and mixes it with the one `--device` mic (the call
stays audible). It needs the **System Audio Recording** permission for the terminal app
(Privacy & Security > Screen & System Audio Recording); the first run may prompt. The tap is
clocked by `BuiltInSpeakerDevice` (override with `--tap-clock <device UID>`); a virtual output
such as eqMac as the clock delivers no audio. `recorder.log` shows per-source levels every 30 s.

## Test without a meeting

Replay any recording through the live pipeline (`--rate 4` plays it 4× faster):

```bash
MEETING start test-replay --replay ~/some-call.wav --rate 4
MEETING status
MEETING stop && MEETING final test-replay
```

Delete `<root>/test-replay/` afterwards.
