# Stillwater

A calm-style PWA: daily guided session, sleep sound mixer with timer, and breathing guide.
Static files only. No server, no build step, no audio assets.

## Put it on your iPhone

1. Host the folder over HTTPS (a PWA will not install from a plain http address).
   - **GitHub Pages:** push this folder to a repo, then Settings → Pages → deploy from `main` / root.
   - **Netlify Drop:** drag the folder onto app.netlify.com/drop. Fastest, no account setup.
2. Open the HTTPS URL in **Safari** on the iPhone.
3. Share button → **Add to Home Screen**. Launch it from the new icon.

Chrome on iPhone can also add to the Home Screen, but it runs on the same WebKit engine with fewer PWA
features, so Safari is the safer install path.

## Run locally

    python3 -m http.server 8000      # then open http://localhost:8000

## Customise

- `scripts.js`: the guided sessions. Each line is `[text, pauseSeconds]`. Seven day-of-week sessions
  plus a bedtime one. Add lines to make them longer.
- `sounds.js`: the sound recipes (rain, ocean, wind, hum, fan) and the chord loop for the music.
- `sw.js`: bump `CACHE = 'stillwater-v1'` to `v2` after you change files, so phones refresh.

## Recorded narration (recommended on iPhone)

The live voice can stop when the screen locks. Recorded tracks are real audio files and keep playing.
`tools/build_audio.py` builds one MP3 per session: neural voice, your pauses as silence, and a soft
stereo ambient bed (warm pads, sub drone, soft piano-like keys, air, reverb) that swells in the pauses and ducks under the voice.

    brew install ffmpeg                       # Mac. Node and Python 3 are also needed.
    pip install -r tools/requirements.txt
    python3 tools/build_audio.py              # all sessions, writes audio/*.mp3 + audio/manifest.json
    python3 tools/build_audio.py --voice en-US-EmmaNeural --rate -25%   # other voice, slower

Then commit the new `audio/` folder with the rest of the app. Rebuilds are cached, so only lines you
changed are re-spoken. Sessions without a track still work with the live voice.

**Your own longer sessions:** put `.txt` files in `my_sessions/` (see the README there and the sample
`evening-reset.txt`, about 8 to 10 minutes). They are built the same way and show up in the app list.
Tune the music with `--music-level 0.15`, and every pause with `--pause-scale 1.3`.

## Known limits (test these on the real phone)

- The narrator uses the iPhone's built-in voice (`speechSynthesis`). iOS may pause speech when the
  screen locks, so the session keeps the screen awake with the Wake Lock API. Sounds and music are
  routed through a hidden audio element and should keep playing when locked.
- Download an Enhanced or Premium voice for a much nicer narrator: Settings → Accessibility →
  Spoken Content → Voices → English.
- If the narrated voice is not good enough, the upgrade is pre-rendered audio files for each session
  (generated once with a TTS service) played through the same audio element.

## Motion (transitions.dev)

UI motion uses the free, official recipes from https://github.com/Jakubantalik/transitions.dev (no animation library, no dependencies).

- `motion.css` is generated from the recipes by `python3 tools/build_motion_css.py` (recipe sources are in `docs/transitions-recipes/`, not deployed).
- `motion.js` is a small helper (`window.Motion`) used by `app.js`.
- `motion-demo.html` is the demo page: all 20 requested transitions, marked used-in-app / demo-only / Pro-unavailable. Open `/motion-demo.html`.
- Every recipe respects `prefers-reduced-motion`.
- The recipe licence requires keeping the transitions.dev attribution comments in `motion.css`.

**Uninstall:** delete `motion.css`, `motion.js`, `motion-demo.html`, `motion-demo.js`, `docs/transitions-recipes/`, `tools/build_motion_css.py`; remove the `motion.*` tags from `index.html`, the `t-*` classes and wrappers it added, the Motion block at the end of `style.css`, the `Motion.*` calls in `app.js`, and the two motion entries in `sw.js` (or simply `git revert` the motion commit).
