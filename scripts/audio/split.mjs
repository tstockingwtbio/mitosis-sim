// Cuts ElevenLabs batch takes into one file per line, ready for the sim.
//   npm run audio:split                   (all Building batches that have a take)
//   npm run audio:split -- --batch 07     (one batch)
//   npm run audio:split -- --level beginning
//   npm run audio:split -- --dry          (report only, write no audio)
//
// For each recordings/<level>/takes/batch-NN.mp3 (or .wav/.m4a/.ogg):
//  1. Whisper (local, scripts/audio/transcribe.py) finds when every word is said.
//  2. The heard words are lined up with the batch script word by word, so a
//     [pause] inside a line is never taken for the gap between two lines.
//  3. ffmpeg cuts each line, levels it to about -16 LUFS, and saves mono
//     44.1 kHz 128 kbps MP3 (the bible's export settings) to public/audio/txt/.
// Lines that can't be placed with confidence are not written; they are listed
// in recordings/<level>/report.md to regenerate on their own.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const level = opt('level', 'building');
const only = opt('batch', null);
const model = opt('model', 'base.en');
const dry = args.includes('--dry');
const dir = path.join('recordings', level);
const outDir = opt('out', path.join('public', 'audio', 'txt'));
const MIN_MATCH = 0.6;


// ---------- Text to comparable words ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ''}`;
  if (n < 1e6) return `${words(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${words(n % 1000)}` : ''}`;
  return String(n);
}
export function tokens(text) {
  return text
    .replace(/\[[^\]]*\]/g, ' ')
    .toLowerCase()
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => `${words(Number(a))} point ${b.split('').map((d) => ONES[Number(d)]).join(' ')}`)
    .replace(/\d+/g, (n) => ` ${words(Number(n))} `)
    .replace(/%/g, ' percent ')
    .replace(/[’']/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}
const subCost = (a, b) => (a === b ? 0 : a.length >= 4 && lev(a, b) <= 1 ? 0.4 : 1);

/**
 * Line up the script words (with the line each belongs to) and the heard
 * words, allowing skipped, extra and misheard words. Returns, for each
 * script word, the index of the heard word it matched (or -1).
 */
export function align(script, heard) {
  // Small enough: line up everything at once.
  if (script.length * heard.length < 4e6) return alignBlock(script, heard);
  // One long take (the whole script): go through it in pieces, each searched
  // in a window of heard words just after where the last piece ended.
  const match = new Array(script.length).fill(-1);
  let cursor = 0;
  for (let s = 0; s < script.length; s += 500) {
    const piece = script.slice(s, s + 500);
    const window = heard.slice(cursor, cursor + Math.round(piece.length * 1.6) + 150);
    const res = alignBlock(piece, window);
    let last = -1;
    res.forEach((j, k) => {
      if (j >= 0) {
        match[s + k] = cursor + j;
        last = Math.max(last, j);
      }
    });
    cursor += last >= 0 ? last + 1 : piece.length;
  }
  return match;
}

/**
 * Line up one stretch of script with heard words. Extra heard words before
 * and after it are free (the window may hold a little of the next lines).
 */
function alignBlock(script, heard) {
  const n = script.length;
  const m = heard.length;
  const W = m + 1;
  const cost = new Float32Array((n + 1) * W);
  const move = new Uint8Array((n + 1) * W); // 1 diagonal, 2 skip script word, 3 skip heard word
  for (let i = 1; i <= n; i++) (cost[i * W] = i), (move[i * W] = 2);
  for (let j = 1; j <= m; j++) (cost[j] = 0), (move[j] = 3);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const diag = cost[(i - 1) * W + j - 1] + subCost(script[i - 1], heard[j - 1]);
      const up = cost[(i - 1) * W + j] + 1;
      const left = cost[i * W + j - 1] + 1;
      const best = Math.min(diag, up, left);
      cost[i * W + j] = best;
      move[i * W + j] = best === diag ? 1 : best === up ? 2 : 3;
    }
  const match = new Array(n).fill(-1);
  let i = n;
  let j = 0;
  for (let k = 1; k <= m; k++) if (cost[n * W + k] < cost[n * W + j]) j = k;
  while (i > 0) {
    const mv = move[i * W + j];
    if (mv === 1) {
      if (subCost(script[i - 1], heard[j - 1]) < 1) match[i - 1] = j - 1;
      i--;
      j--;
    } else if (mv === 2) i--;
    else j--;
  }
  return match;
}

/** Start and end time of every line, or why it can't be placed. */
export function placeLines(lines, heardWords, silences = []) {
  const script = [];
  const owner = [];
  lines.forEach((l, li) =>
    tokens(l.text).forEach((w) => {
      script.push(w);
      owner.push(li);
    }),
  );
  const heard = [];
  const time = [];
  for (const w of heardWords)
    for (const t of tokens(w.word)) {
      heard.push(t);
      time.push(w);
    }
  const match = align(script, heard);
  const placed = lines.map((l, li) => {
    const idx = script.map((_, k) => k).filter((k) => owner[k] === li);
    const hit = idx.map((k) => match[k]).filter((x) => x >= 0);
    const ratio = idx.length ? hit.length / idx.length : 0;
    if (!hit.length) return { ...l, ok: false, ratio, why: 'not found in the take' };
    const first = Math.min(...hit);
    const last = Math.max(...hit);
    return {
      ...l,
      ratio,
      start: time[first].start,
      end: time[last].end,
      heard: heardWords.length ? heard.slice(first, last + 1).join(' ') : '',
      ok: ratio >= MIN_MATCH,
      why: ratio >= MIN_MATCH ? '' : `only ${Math.round(ratio * 100)}% of the words heard`,
    };
  });
  // Lines must come in order and must not overlap.
  for (let k = 1; k < placed.length; k++) {
    const a = placed[k - 1];
    const b = placed[k];
    if (a.end !== undefined && b.start !== undefined && b.start < a.end) {
      b.ok = false;
      b.why ||= 'overlaps the line before';
    }
  }
  // Cut points. Whisper's word times can be a few tenths of a second off, so
  // cut in the middle of the real silence between two lines when there is one.
  // The silence nearest the midpoint between two lines (not the longest one: a
  // one-word line sits between two silences, and the longest may be on its far side).
  const gapCut = (from, to) => {
    const centre = (from + to) / 2;
    const near = silences.filter((s) => s.end > from - 0.6 && s.start < to + 0.6);
    if (!near.length) return null;
    const mid = (s) => (s.start + s.end) / 2;
    return mid(near.reduce((a, b) => (Math.abs(mid(b) - centre) < Math.abs(mid(a) - centre) ? b : a)));
  };
  placed.forEach((p, k) => {
    if (p.start === undefined) return;
    const prev = placed.slice(0, k).reverse().find((q) => q.end !== undefined);
    const next = placed.slice(k + 1).find((q) => q.start !== undefined);
    const before = prev ? gapCut(prev.end, p.start) : gapCut(0, p.start);
    const after = next ? gapCut(p.end, next.start) : gapCut(p.end, p.end + 2);
    p.cutStart = Math.max(0, before ?? (prev ? (prev.end + p.start) / 2 : p.start - 0.15));
    p.cutEnd = after ?? (next ? (p.end + next.start) / 2 : p.end + 0.4);
    // Keep a lead-in and tail of silence, at most this long.
    p.cutStart = Math.max(p.cutStart, p.start - 0.4);
    p.cutEnd = Math.min(p.cutEnd, p.end + 0.6);
    // A clip shorter than its own words means the cuts went wrong: fall back to Whisper's times.
    if (p.cutEnd - p.cutStart < Math.max(0.25, (p.end - p.start) * 0.8)) {
      p.cutStart = Math.min(p.cutStart, Math.max(0, p.start - 0.15));
      p.cutEnd = Math.max(p.cutEnd, p.end + 0.3);
    }
  });
  return placed;
}

/** Quiet stretches in a recording (ffmpeg silencedetect). */
function findSilences(take) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', take, '-af', 'silencedetect=noise=-40dB:d=0.12', '-f', 'null', '-'], { encoding: 'utf8' });
  const out = [];
  let start = null;
  for (const line of (r.stderr ?? '').split('\n')) {
    const s = line.match(/silence_start: ([\d.]+)/);
    const e = line.match(/silence_end: ([\d.]+)/);
    if (s) start = Number(s[1]);
    if (e && start !== null) {
      out.push({ start, end: Number(e[1]) });
      start = null;
    }
  }
  return out;
}

// ---------- Run ----------
function takeFor(name) {
  for (const ext of ['mp3', 'wav', 'm4a', 'ogg']) {
    const f = path.join(dir, 'takes', `${name}.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

function transcribe(take) {
  const json = take.replace(/\.[^.]+$/, `.${model}.json`);
  if (fs.existsSync(json) && fs.statSync(json).mtimeMs > fs.statSync(take).mtimeMs) return JSON.parse(fs.readFileSync(json, 'utf8')).words;
  const py = process.env.PYTHON ?? (process.platform === 'win32' ? 'py' : 'python3');
  const pre = py === 'py' ? ['-3'] : [];
  console.log(`  listening to ${path.basename(take)} (Whisper ${model})...`);
  const r = spawnSync(py, [...pre, path.join('scripts', 'audio', 'transcribe.py'), take, json, model], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (r.status !== 0) throw new Error(`Whisper failed on ${take}`);
  return JSON.parse(fs.readFileSync(json, 'utf8')).words;
}

function cut(take, p) {
  const dur = Math.max(0.2, p.cutEnd - p.cutStart);
  const fadeOut = Math.max(0, dur - 0.04).toFixed(3);
  const r = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-ss', p.cutStart.toFixed(3), '-t', dur.toFixed(3), '-i', take,
      '-af', `loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOut}:d=0.04`,
      '-ac', '1', '-ar', '44100', '-b:a', '128k', path.join(outDir, p.file)],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${p.file}`);
}

/**
 * Whisper sometimes skips a few words on a long take. For each run of lines
 * it couldn't place between two lines it did place, listen again to just
 * that stretch, which usually hears them.
 */
function retryGaps(take, placed, silences) {
  let k = 0;
  while (k < placed.length) {
    if (placed[k].ok) {
      k++;
      continue;
    }
    let end = k;
    while (end < placed.length && !placed[end].ok) end++;
    const before = placed[k - 1];
    const after = placed[end];
    if (before?.ok && after?.ok && after.cutStart - before.cutEnd < 90) {
      const from = before.cutEnd;
      const to = after.cutStart;
      const seg = path.join(path.dirname(take), `.retry-${from.toFixed(2)}-${to.toFixed(2)}.wav`);
      spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', from.toFixed(3), '-t', (to - from).toFixed(3), '-i', take, seg]);
      const words = transcribe(seg).map((w) => ({ ...w, start: w.start + from, end: w.end + from }));
      fs.rmSync(seg, { force: true });
      const again = placeLines(placed.slice(k, end), words, silences);
      again.forEach((p, i) => {
        if (!p.ok) return;
        p.cutStart = Math.max(p.cutStart, from);
        p.cutEnd = Math.min(p.cutEnd, to);
        placed[k + i] = p;
      });
    }
    k = end;
  }
}

function main() {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error(`No ${manifestPath}. Run \`npm run audio:batches\` first.`);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^﻿/, ''));
  fs.mkdirSync(outDir, { recursive: true });
  const report = [];
  let written = 0;
  let flagged = 0;
  const allLines = manifest.batches.flatMap((b) => b.lines);
  // The whole script in long takes: all.mp3 (or part-01.mp3), then part-02.mp3 and on,
  // each carrying on from where the one before stopped.
  const parts = ['all', ...Array.from({ length: 99 }, (_, i) => `part-${String(i + 1).padStart(2, '0')}`)].filter((n) => takeFor(n));
  let notRecorded = [];
  // plan.json (npm run audio:parts) lists the lines of each planned part.
  const planPath = path.join(dir, 'plan.json');
  const plan = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : {};
  if (parts.length && !only) {
    let cursor = 0;
    for (const name of parts) {
      const take = takeFor(name);
      const planned = plan[name] ? allLines.filter((l) => plan[name].includes(l.file)) : null;
      if (!planned && cursor >= allLines.length) break;
      const lines = planned ?? allLines.slice(cursor);
      console.log(planned ? `${name}: ${lines.length} planned lines` : `${name}: carries on from line ${cursor + 1} of ${allLines.length}`);
      const silences = findSilences(take);
      const placed = placeLines(lines, transcribe(take), silences);
      retryGaps(take, placed, silences);
      const lastOk = placed.map((p) => p.ok).lastIndexOf(true);
      if (lastOk < 0) {
        console.log(`  no script lines found in ${path.basename(take)}: is it the right take?`);
        continue;
      }
      // Lines up to the last one found are this take's; the next take starts right after
      // (including a line this take cut off partway through).
      const mine = placed.slice(0, lastOk + 1);
      for (const p of mine) {
        if (p.ok && !dry) cut(take, p);
        if (p.ok) written++;
        else flagged++;
      }
      report.push({ batch: name, placed: mine });
      if (!planned) cursor += lastOk + 1;
    }
    // Still to record: every line with no clip yet (cut off, flagged, or never reached).
    const done = new Set(report.flatMap((r) => r.placed.filter((p) => p.ok).map((p) => p.file)));
    notRecorded = allLines.filter((l) => !done.has(l.file) && !fs.existsSync(path.join(outDir, l.file)));
    // Planned parts with no take yet come first; otherwise one script with everything left.
    const waiting = Object.keys(plan).filter((k) => !takeFor(k));
    if (waiting.length) {
      notRecorded.nextName = waiting[0];
      notRecorded.waiting = waiting;
      fs.rmSync(path.join(dir, 'next-part.txt'), { force: true });
    } else {
      notRecorded.nextName = `part-${String(Math.max(0, ...parts.map((p) => Number(p.slice(5)) || 1)) + 1).padStart(2, '0')}`;
      if (notRecorded.length) fs.writeFileSync(path.join(dir, 'next-part.txt'), notRecorded.map((l) => l.text).join('\n\n') + '\n');
      else fs.rmSync(path.join(dir, 'next-part.txt'), { force: true });
    }
  } else {
    for (const batch of manifest.batches) {
      if (only && batch.name !== `batch-${String(only).padStart(2, '0')}`) continue;
      const take = takeFor(batch.name);
      if (!take) {
        report.push({ batch: batch.name, missing: true, lines: batch.lines.length });
        continue;
      }
      console.log(`${batch.name}: ${batch.lines.length} lines`);
      const silences = findSilences(take);
      const placed = placeLines(batch.lines, transcribe(take), silences);
      retryGaps(take, placed, silences);
      for (const p of placed) {
        if (p.ok && !dry) cut(take, p);
        if (p.ok) written++;
        else flagged++;
      }
      report.push({ batch: batch.name, placed });
    }
  }

  const rows = [];
  for (const r of report) {
    if (r.missing) {
      rows.push(`| ${r.batch} | (no take yet: ${r.lines} lines) | | | |`);
      continue;
    }
    for (const p of r.placed)
      rows.push(
        `| ${r.batch} | \`${p.file}\` | ${p.ok ? 'ok' : p.notRecorded ? 'not recorded yet' : `**check:** ${p.why}`} | ${Math.round(p.ratio * 100)}% | ${p.start !== undefined ? `${p.cutStart.toFixed(2)}–${p.cutEnd.toFixed(2)} s` : ''} |`,
      );
  }
  const flaggedList = report.flatMap((r) => (r.placed ?? []).filter((p) => !p.ok));
  const md = [
    `# Recording report (${level})`,
    '',
    `Made by \`npm run audio:split\`. ${written} lines ${dry ? 'would be' : 'were'} saved to ${outDir}; ${flagged} need checking; ${notRecorded.length} are not in the take yet.`,
    notRecorded.waiting
      ? `\n**Next:** record ${notRecorded.waiting.map((k) => `\`${k}.txt\``).join(', ')} and save each download as \`takes/<same name>.mp3\`. Lines a take misses or cuts off go into a new next-part.txt once those are done.`
      : notRecorded.length
      ? `\n**Next:** paste \`${dir.replace(/\\/g, '/')}/next-part.txt\` (${notRecorded.length} lines) into ElevenLabs and save the download as \`takes/${notRecorded.nextName}.mp3\`. It starts: "${notRecorded[0].text.slice(0, 90)}"`
      : '',
    '',
    flaggedList.length ? '## Regenerate these lines on their own' : '',
    flaggedList.length ? 'Make each one in ElevenLabs by itself and save it straight to public/audio/txt/ with the file name shown.' : '',
    '',
    ...flaggedList.map((p) => `- \`${p.file}\`: ${p.why}\n  - Script: ${p.text}\n  - Heard: ${p.heard || '(nothing)'}`),
    '',
    '## Every line',
    '',
    '| Batch | File | Result | Words heard | Cut |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'report.md'), md);
  console.log(`${written} lines ${dry ? 'would be ' : ''}saved, ${flagged} to check, ${notRecorded.length} not in the take yet. See ${path.join(dir, 'report.md')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
