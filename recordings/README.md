# Recording the panel text

The sim reads panel text aloud with recorded clips from `public/audio/txt/`. This folder lets you record those clips as a few long ElevenLabs takes; a script cuts them into the separate files.

## What to paste into ElevenLabs

`building/all-lines.txt` holds every needed line in one file, in order. The direction tags in square brackets ([warm], [pause] and so on) are for ElevenLabs v3: paste the text as it is.

If ElevenLabs won't take the whole file in one go, use the batches instead: `building/batch-01.txt` to `batch-22.txt`, each under 2,800 characters.

Use the same voice and settings for everything.

## Where to save the downloads

- Parts: `npm run audio:parts -- 6` splits whatever is still unrecorded into 6 scripts (`part-02.txt` to `part-07.txt`). Record each and save it as `takes/part-02.mp3` and so on, in any order. If a part stops early, the lines it missed go into `next-part.txt` once all the parts are in.
- The whole script: save the first download as `building/takes/part-01.mp3`. ElevenLabs may stop partway; that's fine. After `npm run audio:split`, paste `building/next-part.txt` (exactly the lines still to record, starting with any line that was cut off) and save that download as `part-02.mp3`, and so on.
- Batches: save each as `building/takes/batch-01.mp3`, `batch-02.mp3` and so on, matching the batch number.

WAV, M4A and OGG work too. The `takes` folder isn't uploaded to GitHub; only the cut clips are.

## Cutting the takes

```bash
npm run audio:split
```

The script listens with Whisper (on this computer), matches what it hears to the script line by line, cuts each line at the silence after it, levels it to about -16 LUFS, and saves it to `public/audio/txt/` with the right file name. Then:

```bash
npm run audio:list
```

to see what is still missing. `building/report.md` lists every line, and at the top, any line it couldn't place with confidence (a skipped line, a run-on, a mumble). Regenerate only those lines in ElevenLabs, one at a time, and save each straight into `public/audio/txt/` with the file name the report gives.

To redo one batch: replace its take and run `npm run audio:split -- --batch 07`.

## Don't

Don't run `npm run audio:batches` again while you are recording: batch numbers would change and stop matching your takes. It refuses unless you add `--force`, which rewrites the scripts but never deletes your takes.
