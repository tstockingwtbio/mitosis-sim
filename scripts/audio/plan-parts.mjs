// Splits the lines still to record into N part scripts of about equal length.
//   npm run audio:parts -- 6
// Writes recordings/<level>/part-NN.txt (numbered after the takes you already
// have) and plan.json, which tells `npm run audio:split` exactly which lines
// each part holds, so a part that stops early never shifts the others.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 6);
const li = args.indexOf('--level');
const level = li >= 0 ? args[li + 1] : 'building';
const dir = path.join('recordings', level);
const outDir = path.join('public', 'audio', 'txt');

const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^﻿/, ''));
const todo = manifest.batches.flatMap((b) => b.lines).filter((l) => !fs.existsSync(path.join(outDir, l.file)));
if (!todo.length) {
  console.log('Every line is recorded.');
  process.exit(0);
}

// Next part number: after the takes already saved and any part already planned.
const planPath = path.join(dir, 'plan.json');
const plan = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : {};
const taken = fs.existsSync(path.join(dir, 'takes')) ? fs.readdirSync(path.join(dir, 'takes')).map((f) => f.match(/^part-(\d+)\./)?.[1]).filter(Boolean).map(Number) : [];
// Plans for parts with no take yet are replaced.
for (const k of Object.keys(plan)) if (!taken.includes(Number(k.slice(5)))) delete plan[k];
for (const f of fs.readdirSync(dir)) if (/^part-\d+\.txt$/.test(f) && !taken.includes(Number(f.slice(5, -4)))) fs.rmSync(path.join(dir, f));
let next = taken.length ? Math.max(...taken) + 1 : 1;

const total = todo.reduce((s, l) => s + l.text.length, 0);
const target = total / n;
const parts = [];
let cur = [];
let chars = 0;
for (const l of todo) {
  if (cur.length && chars + l.text.length / 2 > target && parts.length < n - 1) {
    parts.push(cur);
    cur = [];
    chars = 0;
  }
  cur.push(l);
  chars += l.text.length;
}
parts.push(cur);

for (const lines of parts) {
  const name = `part-${String(next++).padStart(2, '0')}`;
  fs.writeFileSync(path.join(dir, `${name}.txt`), lines.map((l) => l.text).join('\n\n') + '\n');
  plan[name] = lines.map((l) => l.file);
  const len = lines.reduce((s, l) => s + l.text.length, 0);
  console.log(`${name}.txt: ${lines.length} lines, ${len} characters, starts "${lines[0].text.slice(0, 50)}..."`);
}
fs.writeFileSync(planPath, JSON.stringify(plan, null, 2) + '\n');
fs.rmSync(path.join(dir, 'next-part.txt'), { force: true });
