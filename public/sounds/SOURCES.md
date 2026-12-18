# Sound sources

The match-screen sounds (`*.ogg`) are excerpts of two recordings from Wikimedia Commons, converted to mono Vorbis, 44.1 kHz. The Welsh club names (`clubs/*.mp3`) are synthesised speech, see the last section.

## whistle.ogg

- Source: "File:218318 splicesound referee-whistle-blow-gymnasium.wav" by SpliceSound, https://commons.wikimedia.org/wiki/File:218318_splicesound_referee-whistle-blow-gymnasium.wav
- License: CC0 1.0 (public domain dedication)
- Excerpt: 0.05-1.0 s, faded out, loudness-normalised.

## Crowd sounds (adapted, CC BY 4.0)

Source: "File:WWS FootballAustriavs.Sweden.ogg" by Work With Sounds, https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg

License: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/

The three files below are adapted (modified) excerpts of that recording, licensed under CC BY 4.0. Changes: cut, crossfaded, faded in/out, compressed and loudness-normalised as listed.

- crowd-ambience.ogg: excerpt 100-122 s, fades, normalised quieter.
- goal-roar.ogg: excerpt 57.5-63 s crossfaded into 78-87 s, compressed, normalised louder, fades.
- crowd-oh.ogg: excerpt 129-134 s, fades, normalised.

## Welsh club names (clubs/*.mp3)

Synthetic speech, not recordings of a person reading these names. Made once with [Piper](https://github.com/OHF-Voice/piper1-gpl) 1.9.2 (only the tool; it is not part of this repository) and the voice `cy_GB-bu_tts-medium`, speaker 0 (`benyw-de-pro`), https://huggingface.co/rhasspy/piper-voices/tree/main/cy/cy_GB/bu_tts/medium

| File          | Spoken text    | Club           |
| ------------- | -------------- | -------------- |
| caerdydd.mp3  | Dinas Caerdydd | Cardiff City   |
| abertawe.mp3  | Dinas Abertawe | Swansea City   |
| wrecsam.mp3   | Wrecsam        | Wrexham        |
| casnewydd.mp3 | Sir Casnewydd  | Newport County |

Credits and licences of the voice:

- Voice data: "Bangor University Text to Speech Welsh - English" (bu-tts-cy-en), Language Technologies Unit, Bangor University, https://huggingface.co/datasets/techiaith/bu-tts-cy-en. The voice's model card states CC BY, the dataset page CC0 1.0; this project follows the stricter one, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- Base model data: "Hi-Fi Multi-Speaker English TTS Dataset" by Bakhturina, Lavrukhin, Ginsburg and Zhang, https://www.openslr.org/109/, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- Voice files: the piper-voices repository, MIT.

Changes to the synthesised audio: silence trimmed, loudness matched (about -19 LUFS, peaks limited), converted to mono MP3, 44.1 kHz, 64 kbit/s.

To make a file again (`pip install piper-tts`, voice files downloaded; the output differs slightly each time):

```bash
echo "Sir Casnewydd." | python -m piper -m cy_GB-bu_tts-medium.onnx -s 0 -f casnewydd.wav
```
