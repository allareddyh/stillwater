#!/usr/bin/env python3
"""
Build narrated Stillwater sessions as finished audio tracks.

For every session it: speaks each line with a neural voice (edge-tts, free, no API key),
inserts your pauses as real silence, lays a generated stereo ambient bed underneath (pads, sub
drone, soft keys, air, reverb; it swells in the pauses and ducks under the voice), and writes one MP3 plus audio/manifest.json.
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


# Spoken-only respellings so the voice says Pali/Sanskrit/etc. terms properly.
# The on-screen cue text keeps the real spelling; only what is sent to the TTS changes.
PRON = {
    'upekkha': 'oo-PEK-kha', 'sati': 'SAH-tee', 'anapanasati': 'ah-nah-pah-nah-SAH-tee',
    'kayagatasati': 'kah-yah-gah-tah-SAH-tee', 'ma': 'mah', 'sakshi': 'SAHK-shee',
    'wu wei': 'woo way', 'shabbat': 'shah-BAHT', 'vedana': 'veh-DAH-nah',
    'bhumisparsha': 'boo-mee-SPAR-shah', 'upadana': 'oo-pah-DAH-nah',
    'sampajanna': 'sahm-pah-JAHN-nah', 'ishvara pranidhana': 'EESH-vah-rah prah-nee-DAH-nah',
    'pranayama': 'prah-nah-YAH-mah', 'metta': 'MET-tah', 'santosha': 'sahn-TOH-shah',
    'ahimsa': 'ah-HIM-sah', "ho'oponopono": 'hoh-oh-poh-noh-POH-noh', 'karuna': 'kah-ROO-nah',
    'mudita': 'moo-DEE-tah', 'ubuntu': 'oo-BOON-too', 'sthira': 'STEE-rah', 'sukha': 'SOO-khah',
    'khanti': 'KAHN-tee', 'sankalpa': 'sahn-KAHL-pah', 'anicca': 'ah-NEE-chah',
    'pratyahara': 'prah-tyah-HAH-rah', 'shoshin': 'SHOH-sheen', 'pali': 'PAH-lee',
    'zulu': 'ZOO-loo', 'xhosa': 'KHOH-sah', 'sutras': 'SOO-trahs', 'thich nhat hanh': 'tik nyaht HAHN',
}
_PRON_RE = re.compile(r'\b(' + '|'.join(sorted(map(re.escape, PRON), key=len, reverse=True)) + r')\b', re.I)


def spoken(text):
    return _PRON_RE.sub(lambda m: PRON[m.group(1).lower()], text)


def synth(text, args):
    os.makedirs(CACHE, exist_ok=True)
    key = hashlib.sha1(f'{args.voice}|{args.rate}|{text}'.encode()).hexdigest()[:16]
    path = os.path.join(CACHE, key + '.mp3')
    if not os.path.exists(path):  # cached, so re-builds only re-speak lines you changed
        import asyncio, edge_tts
        for attempt in range(3):
            try:
                asyncio.run(edge_tts.Communicate(spoken(text), args.voice, rate=args.rate).save(path))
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
# A stereo bed in five layers, all synthesized (no samples, no licensing):
#   1. warm pad     - the chord loop, 2 detuned voices per note, slow per-voice swells, panned wide
#   2. sub drone    - the chord root an octave down, felt more than heard
#   3. shimmer      - a quiet octave-up veil that breathes slowly
#   4. soft keys    - a sparse, stepwise, piano-like melody with long decays (rests included)
#   5. air          - very quiet filtered breath that drifts left and right
# then a wide stereo reverb. The voice is mixed in the centre and the bed ducks under it.
def _pan(p):
    th = (p + 1) * np.pi / 4
    return np.cos(th), np.sin(th)


def _chord_segment(chord, rng, dur=24.0):
    """One crossfadable chord block (stereo). 8 s fade in, 8 s hold, 8 s fade out."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    L = np.zeros(n); R = np.zeros(n)
    for i, m in enumerate(chord):
        amp = 0.03 if i < 2 else 0.026
        for side in (-1, 1):
            f = mtof(m) * 2 ** (side * rng.uniform(4, 8) / 1200)
            ph = 2 * np.pi * f * t + rng.uniform(0, 6.28)
            w = np.sin(ph) + 0.30 * np.sin(2 * ph + rng.uniform(0, 6.28))
            w *= 1 + 0.28 * np.sin(2 * np.pi * rng.uniform(0.05, 0.12) * t + rng.uniform(0, 6.28))
            gl, gr = _pan(side * rng.uniform(0.25, 0.9))
            L += amp * gl * w; R += amp * gr * w
    # sub drone on the root, one octave under the lowest chord note
    ph = 2 * np.pi * mtof(chord[0] - 12) * t
    d = 0.03 * np.sin(ph) * (1 + 0.15 * np.sin(2 * np.pi * 0.07 * t))
    L += d; R += d
    # upper pad: the whole chord an octave up, so the music still sounds on a phone speaker
    for m in chord:
        ph = 2 * np.pi * mtof(m + 12) * t + rng.uniform(0, 6.28)
        w = (np.sin(ph) + 0.25 * np.sin(2 * ph + rng.uniform(0, 6.28))) * \
            (1 + 0.3 * np.sin(2 * np.pi * rng.uniform(0.05, 0.11) * t + rng.uniform(0, 6.28)))
        gl, gr = _pan(rng.uniform(-0.9, 0.9))
        L += 0.026 * gl * w; R += 0.026 * gr * w
    # shimmer: top two notes an octave up, slow tremolo, opposite sides
    for j, m in enumerate(chord[-2:]):
        ph = 2 * np.pi * mtof(m + 12) * t + rng.uniform(0, 6.28)
        trem = 0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(0.04, 0.09) * t + rng.uniform(0, 6.28))
        w = 0.018 * np.sin(ph) * trem
        gl, gr = _pan(-0.7 if j == 0 else 0.7)
        L += gl * w; R += gr * w
    ramp = np.clip(t / 8.0, 0, 1)
    fall = np.clip((dur - t) / 8.0, 0, 1)
    env = np.sin(ramp * np.pi / 2) ** 2 * np.sin(fall * np.pi / 2) ** 2
    return (L * env).astype(np.float32), (R * env).astype(np.float32)


def _key(m, vel, pan, rng):
    """One soft, piano-ish note: fast-but-gentle attack, long exponential decay."""
    t = np.arange(int(6 * SR)) / SR
    f = mtof(m)
    ph = 2 * np.pi * f * t
    w = np.sin(ph) + 0.45 * np.sin(2 * ph) + 0.22 * np.sin(3.003 * ph) + 0.10 * np.sin(4.01 * ph)
    w *= np.exp(-t * (0.95 + (m - 60) / 60.0)) * (1 - np.exp(-t * 140))
    gl, gr = _pan(pan)
    w = (0.085 * vel * w).astype(np.float32)
    return gl * w, gr * w


def _air(seconds, rng):
    """Quiet filtered breath: circularly periodic 30 s noise, tiled and swelled slowly."""
    n = 30 * SR
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    spec *= (1 / (1 + (f / 900.0) ** 2)) * (f > 120)
    x = np.fft.irfft(spec, n)
    x /= np.sqrt((x ** 2).mean()) + 1e-9
    reps = int(seconds * SR) // n + 2
    a = np.tile(x, reps)[:int(seconds * SR)]
    b = np.tile(np.roll(x, 7 * SR), reps)[:int(seconds * SR)]
    t = np.arange(len(a)) / SR
    swell = 0.55 + 0.45 * np.sin(2 * np.pi * t / 19.0)
    return (a * swell).astype(np.float32), (b * (1.1 - swell * 0.7)).astype(np.float32)


def make_music(seconds, rng):
    n = int(seconds * SR)
    L = np.zeros(n, np.float32); R = np.zeros(n, np.float32)
    segs = [[_chord_segment(c, rng) for _ in range(2)] for c in CHORDS]
    k, start = 0, 0.0
    key_notes = []                      # (time, midi) chosen per chord block
    walk = 3
    while start < seconds:
        sl, sr = segs[k % len(CHORDS)][(k // len(CHORDS)) % 2]
        i0 = int(start * SR); i1 = min(n, i0 + len(sl))
        L[i0:i1] += sl[:i1 - i0]; R[i0:i1] += sr[:i1 - i0]
        chord = CHORDS[k % len(CHORDS)]
        scale = sorted({m + o for m in chord for o in (12, 24)} | {chord[0] + 14 + 12})
        scale = [m for m in scale if 62 <= m <= 88]
        bt = start + rng.uniform(1.5, 3.5)
        while bt < start + 16:
            if rng.random() < 0.28:           # let it breathe: a longer rest
                bt += rng.uniform(4, 7); continue
            walk = int(np.clip(walk + rng.choice([-2, -1, -1, 1, 1, 2]), 0, len(scale) - 1))
            key_notes.append((bt, scale[walk], rng.uniform(0.6, 1.0)))
            if rng.random() < 0.22 and walk + 1 < len(scale):   # occasional two-note figure
                key_notes.append((bt + rng.uniform(0.5, 0.8), scale[walk + 1], rng.uniform(0.4, 0.7)))
            bt += rng.uniform(3.2, 6.5)
        start += 16; k += 1
    for bt, m, vel in key_notes:
        kl, kr = _key(m, vel, rng.uniform(-0.6, 0.6), rng)
        j0 = int(bt * SR); j1 = min(n, j0 + len(kl))
        if j0 < n:
            L[j0:j1] += kl[:j1 - j0]; R[j0:j1] += kr[:j1 - j0]
    al, ar = _air(seconds, rng)
    pad_rms = np.sqrt(((L ** 2).mean() + (R ** 2).mean()) / 2) + 1e-9
    L += al[:n] * pad_rms * 0.10; R += ar[:n] * pad_rms * 0.10
    return L, R


def reverb(x, rng, wet=0.65, decay=1.4, length=4.0):
    """Convolution reverb with its own noise IR; call once per channel for stereo width."""
    Ln = int(length * SR)
    ir = rng.standard_normal(Ln) * np.exp(-np.arange(Ln) / SR * decay)
    ir[:int(0.025 * SR)] *= np.linspace(0, 1, int(0.025 * SR))
    S = np.fft.rfft(ir)
    S *= 1 / (1 + (np.fft.rfftfreq(Ln, 1 / SR) / 3500.0) ** 2)     # darker tail
    ir = np.fft.irfft(S, Ln).astype(np.float32)
    ir /= np.sqrt((ir ** 2).sum())
    B, nfft = 1 << 18, 1 << 19
    H = np.fft.rfft(ir, nfft)
    y = np.zeros(len(x) + Ln, dtype=np.float32)
    for i in range(0, len(x), B):
        seg = x[i:i + B]
        c = np.fft.irfft(np.fft.rfft(seg, nfft) * H, nfft)[:len(seg) + Ln - 1]
        y[i:i + len(c)] += c.astype(np.float32)
    return x + wet * y[:len(x)]


def duck_curve(voice, depth=0.5):
    blk = SR // 10
    nb = len(voice) // blk + 1
    m = np.pad(np.abs(voice), (0, nb * blk - len(voice))).reshape(nb, blk).max(1)
    sm = np.convolve((m > 0.02).astype(float), np.ones(10) / 10, 'same')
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
    n = len(voice)

    L, R = make_music(n / SR + 1, rng)
    L = reverb(L, rng)[:n]; R = reverb(R, rng)[:n]
    rms = np.sqrt(((L ** 2).mean() + (R ** 2).mean()) / 2) + 1e-9
    g = args.music_level * 0.30 / rms                  # level by loudness, not by peaks
    duck = duck_curve(voice)
    fi, fo = int(3 * SR), int(6 * SR)
    fade = np.ones(n, np.float32); fade[:fi] = np.linspace(0, 1, fi); fade[-fo:] = np.linspace(1, 0, fo)
    L = L * g * duck * fade; R = R * g * duck * fade

    mix = np.stack([voice + L, voice + R], axis=1)     # voice dead-centre, music wide
    mix = mix / max(1e-6, np.abs(mix).max()) * 0.9
    return mix.astype(np.float32), cues


def write_mp3(samples, path):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-',
                    '-codec:a', 'libmp3lame', '-b:a', '80k', path],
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
