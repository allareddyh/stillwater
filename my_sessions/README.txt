Your own sessions go here as .txt files. build_audio.py turns each one into a track.

Format:
  # Title shown in the app
  > One-line description
  A line of text that will be spoken.
  (pause 20)          <- silence after the line above, in seconds
  Another spoken line. (it gets the default pause, 8s, unless you add a (pause N) line)
  // lines starting with two slashes are ignored

Tips for a 10-minute session: about 150 spoken words is 1 minute, so mix about 12 to 16
short lines with pauses of 20 to 45 seconds between the reflective ones.
Build with:  python3 tools/build_audio.py --only custom-<file-name-without-.txt>
