#!/usr/bin/env python3
"""
Build narrated Stillwater sessions as finished audio tracks.

For every session it: speaks each line with a neural voice (edge-tts, free, no API key),
inserts your pauses as real silence, lays a generated ambient pad underneath (it swells in
the pauses and ducks under the voice), and writes one MP3 plus audio/manifest.json.
The app plays these through a normal <audio> element, which is what makes playback survive
a locked iPhone screen.

Setup (once):      pip install edge-tts numpy      (and have ffmpeg + node on your PATH)
Build all:         python3 tools/build_audio.py
One session:       python3 tools/build_audio.py --only kind
Pick a voice:      python3 tools/build_audio.py --voice en-US-EmmaNeural
List voices:       edge-tts --list-voices | grep en-
Test without TTS:  python3 tools/build_audio.py --fake      (placeholder tones, no internet)

Sources: the built-in sessions in scripts.js, plus any my_sessions/*.txt (see my_sessions/README).
"""
import argparse, hashlib, json, os, re, subprocess, sys, time, zlib
import numpy as np

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'audio')
CACHE = os.path.join(ROOT, 'tools', '.voice_cache')

# same chord loop as the live app (D major): Dmaj9 -> Bm9 -> Gmaj7 -> Asus
CHORDS = [[50, 57, 61, 64, 66], [47, 54, 57, 62, 64], [43, 50, 54, 59, 62], [45, 52, 59, 62, 64]]
BELLS = [74, 76, 78, 81, 83, 86]
mtof = lambda m: 440.0 * 2 ** ((m - 69) / 12)
slug = lambda x: re.sub(r'[^a-z0-9]+', '-', x.lower()).strip('-')


# ---------- reading sessions ----------
def load_builtin():
    js = os.path.join(ROOT, 'scripts.js')
    code = "eval(require('fs').readFileSync(process.argv[1],'utf8')+';console.log(JSON.stringify(SESSIONS))')"
    out = subprocess.run(['node', '-e', code, js], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def load_custom(default_pause):
    d = os.path.join(ROOT, 'my_sessions')
    sessions = []
    if not os.path.isdir(d):
        return sessions
    for fn in sorted(os.listdir(d)):
        if not fn.endswith('.txt'):
            continue
        base = os.path.splitext(fn)[0]
        title, blurb, lines = base.replace('-', ' ').title(), '', []
        for raw in open(os.path.join(d, fn), encoding='utf8'):
            s = raw.strip()
            if not s or s.startswith('//'):
                continue
            if s.startswith('# '):
                title = s[2:].strip(); continue
            if s.startswith('> '):
                blurb = s[2:].strip(); continue
            m = re.fullmatch(r'\(pause\s+(\d+(?:\.\d+)?)\)', s, re.I)
            if m:
                if lines:
                    lines[-1][1] = float(m.group(1))
                continue
            lines.append([s, default_pause])
        if lines:
            sessions.append({'id': 'custom-' + slug(base), 'title': title, 'blurb': blurb, 'lines': lines, 'custom': True})
    return sessions


# ---------- voice ----------
def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def synth(text, args):
    os.makedirs(CACHE, exist_ok=True)
    key = hashlib.sha1(f'{args.voice}|{args.rate}|{text}'.encode()).hexdigest()[:16]
    path = os.path.join(CACHE, key + '.mp3')
    if not os.path.exists(path):  # cached, so re-builds only re-speak lines you changed
        import asyncio, edge_tts
        for attempt in range(3):
            try:
                asyncio.run(edge_tts.Communicate(text, args.voice, rate=args.rate).save(path))
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2)
    return decode(path)


def prefetch(sessions, args, workers=4):
    """Speak every uncached line up front, a few at a time, so a 30-session build takes minutes."""
    from concurrent.futures import ThreadPoolExecutor
    texts = sorted({t for s in sessions for t, _ in s['lines']})
    todo = [t for t in texts if not os.path.exists(os.path.join(
        CACHE, hashlib.sha1(f'{args.voice}|{args.rate}|{t}'.encode()).hexdigest()[:16] + '.mp3'))]
    print(f'Speaking {len(todo)} new lines ({len(texts) - len(todo)} cached)...', flush=True)
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for i, _ in enumerate(ex.map(lambda t: synth(t, args), todo), 1):
            if i % 50 == 0:
                print(f'  {i}/{len(todo)}', flush=True)


def fake_voice(text):
    """Stand-in 'speech' for testing the pipeline offline: a soft pulsing tone."""
    dur = max(1.2, len(text.split()) / 2.2)
    t = np.arange(int(dur * SR)) / SR
    env = 0.5 * (1 + np.sin(2 * np.pi * 3.1 * t)) * np.minimum(1, np.minimum(t, dur - t) * 8)
    return (0.25 * np.sin(2 * np.pi * 180 * t) * env).astype(np.float32)


# ---------- music ----------
def make_pad(seconds, rng):
    n = int(seconds * SR)
    out = np.zeros(n, dtype=np.float32)
    t20 = np.arange(int(20.5 * SR)) / SR
    env = np.interp(t20, [0, 5, 10, 20, 20.5], [0, 1, 1, 0, 0]).astype(np.float32)
    tb = np.arange(int(5 * SR)) / SR
    k, start = 0, 0.0
    while start < seconds:
        seg = np.zeros(len(t20), dtype=np.float32)
        for i, m in enumerate(CHORDS[k % len(CHORDS)]):
            amp = 0.05 if i < 2 else 0.03
            for det in (-5, 5):
                f = mtof(m) * 2 ** (det / 1200)
                seg += (amp * np.sin(2 * np.pi * f * t20 + rng.uniform(0, 6.28))).astype(np.float32)
        seg *= env
        i0 = int(start * SR); i1 = min(n, i0 + len(seg))
        out[i0:i1] += seg[:i1 - i0]
        bt = start + 2 + rng.uniform(0, 3)
        while bt < start + 14:  # sparse bell notes
            f = mtof(BELLS[rng.integers(len(BELLS))])
            bell = 0.03 * np.sin(2 * np.pi * f * tb) * np.exp(-tb * 1.1) * (1 - np.exp(-tb * 400))
            j0 = int(bt * SR); j1 = min(n, j0 + len(bell))
            if j0 < n:
                out[j0:j1] += bell[:j1 - j0].astype(np.float32)
            bt += 3 + rng.uniform(0, 5)
        start += 16; k += 1
    return out


def reverb(x, rng, wet=0.6):
    L = int(3 * SR)
    ir = (rng.standard_normal(L) * np.exp(-np.arange(L) / SR * 1.6)).astype(np.float32)
    ir /= np.sqrt((ir ** 2).sum())
    B, nfft = 1 << 18, 1 << 19
    H = np.fft.rfft(ir, nfft)
    y = np.zeros(len(x) + L, dtype=np.float32)
    for i in range(0, len(x), B):
        seg = x[i:i + B]
        c = np.fft.irfft(np.fft.rfft(seg, nfft) * H, nfft)[:len(seg) + L - 1]
        y[i:i + len(c)] += c.astype(np.float32)
    return x + wet * y[:len(x)]


def duck_curve(voice, depth=0.55):
    blk = SR // 10
    nb = len(voice) // blk + 1
    m = np.pad(np.abs(voice), (0, nb * blk - len(voice))).reshape(nb, blk).max(1)
    sm = np.convolve((m > 0.02).astype(float), np.ones(8) / 8, 'same')
    return np.interp(np.arange(len(voice)) / blk, np.arange(nb) + 0.5, 1 - depth * sm).astype(np.float32)


# ---------- assembly ----------
def build_session(s, args):
    rng = np.random.default_rng(zlib.crc32(s['id'].encode()))
    parts = [np.zeros(int(args.lead * SR), np.float32)]
    cues, cur = [], args.lead
    for text, pause in s['lines']:
        v = fake_voice(text) if args.fake else synth(text, args)
        cues.append({'t': round(cur, 2), 'text': text})
        parts.append(v); cur += len(v) / SR
        p = pause * args.pause_scale
        parts.append(np.zeros(int(p * SR), np.float32)); cur += p
    parts.append(np.zeros(int(args.tail * SR), np.float32))
    voice = np.concatenate(parts)
    voice = voice / max(1e-6, np.abs(voice).max()) * 0.8

    pad = reverb(make_pad(len(voice) / SR + 1, rng), rng)[:len(voice)]
    pad = pad / max(1e-6, np.abs(pad).max()) * args.music_level
    pad *= duck_curve(voice)
    fi, fo = int(3 * SR), int(6 * SR)
    pad[:fi] *= np.linspace(0, 1, fi); pad[-fo:] *= np.linspace(1, 0, fo)

    mix = voice + pad
    mix = mix / max(1e-6, np.abs(mix).max()) * 0.9
    return mix.astype(np.float32), cues


def write_mp3(samples, path):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-codec:a', 'libmp3lame', '-b:a', '64k', path],
                   input=samples.tobytes(), check=True)


def main():
    ap = argparse.ArgumentParser(description='Build narrated Stillwater session tracks.')
    ap.add_argument('--voice', default='en-US-AvaNeural')
    ap.add_argument('--rate', default='-18%', help='speaking speed, e.g. -25%% for slower')
    ap.add_argument('--only', help='build just this session id (e.g. kind, sleep, custom-evening-reset)')
    ap.add_argument('--pause-scale', type=float, default=1.0, help='multiply every pause (1.5 = longer)')
    ap.add_argument('--default-pause', type=float, default=8.0, help='pause after lines in my_sessions files')
    ap.add_argument('--music-level', type=float, default=0.22, help='music loudness vs voice (0-1)')
    ap.add_argument('--lead', type=float, default=5.0, help='seconds of music before the first word')
    ap.add_argument('--tail', type=float, default=10.0, help='seconds of music after the last word')
    ap.add_argument('--fake', action='store_true', help='placeholder tones instead of speech (offline test)')
    args = ap.parse_args()

    sessions = load_builtin() + load_custom(args.default_pause)
    if args.only:
        sessions = [s for s in sessions if s['id'] == args.only]
        if not sessions:
            sys.exit(f'No session with id "{args.only}".')

    os.makedirs(OUT, exist_ok=True)
    mpath = os.path.join(OUT, 'manifest.json')
    old = {}
    if os.path.exists(mpath):
        old = {e['id']: e for e in json.load(open(mpath)).get('sessions', [])}

    if not args.fake:
        prefetch(sessions, args)
    for s in sessions:
        print(f'Building {s["id"]} ({len(s["lines"])} lines)...', flush=True)
        samples, cues = build_session(s, args)
        fn = f'audio/{s["id"]}.mp3'
        write_mp3(samples, os.path.join(ROOT, fn))
        old[s['id']] = {'id': s['id'], 'title': s['title'], 'blurb': s.get('blurb', ''), 'file': fn,
                        'duration': round(len(samples) / SR, 1), 'cues': cues, 'custom': bool(s.get('custom'))}
        print(f'  -> {fn}  {len(samples) / SR / 60:.1f} min')

    json.dump({'voice': args.voice, 'sessions': list(old.values())}, open(mpath, 'w'), indent=1)
    print('Wrote', mpath)


if __name__ == '__main__':
    main()
