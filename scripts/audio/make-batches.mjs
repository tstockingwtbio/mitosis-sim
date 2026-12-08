// Splits the panel-text recording list into batches to paste into ElevenLabs.
//   npm run audio:batches                 (Building lines)
//   npm run audio:batches -- --level beginning
//   npm run audio:batches -- --max 2000   (smaller batches if ElevenLabs refuses the length)
//
// Reads the "needed" rows of docs/read-aloud-script.md (run `npm run audio:list`
// first so it is current) and writes:
//   recordings/<level>/batch-NN.txt   paste each one into ElevenLabs as it is
//   recordings/<level>/manifest.json  which line is which file (the splitter reads it)
// Save each ElevenLabs download as recordings/<level>/takes/batch-NN.mp3,
// then run `npm run audio:split`.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const level = opt('level', 'building');
const max = Number(opt('max', 2800));
const force = args.includes('--force');
const dir = path.join('recordings', level);
const manifestPath = path.join(dir, 'manifest.json');

if (fs.existsSync(manifestPath) && !force) {
  console.error(`${manifestPath} already exists. Takes you saved are matched to it by batch number,`);
  console.error('so making new batches would mix them up. Run with --force to start over.');
  process.exit(1);
}

const md = fs.readFileSync('docs/read-aloud-script.md', 'utf8');
const row = new RegExp(`^\\| \\*\\*needed\\*\\* \\| \`(mm_txt_[^\`]+_en_${level}\\.mp3)\` \\| (.*) \\| ([^|]*) \\|$`);
const lines = [];
for (const l of md.split('\n')) {
  const m = l.match(row);
  if (m) lines.push({ file: m[1], text: m[2].trim(), where: m[3].trim() });
}
if (!lines.length) {
  console.log(`No ${level} lines are needed.`);
  process.exit(0);
}

// Fill each batch up to `max` characters, in script order (chapter by chapter).
const batches = [];
let cur = null;
for (const line of lines) {
  if (!cur || cur.chars + line.text.length + 2 > max) {
    cur = { name: `batch-${String(batches.length + 1).padStart(2, '0')}`, chars: 0, lines: [] };
    batches.push(cur);
  }
  cur.lines.push(line);
  cur.chars += line.text.length + 2;
}

// Replace old batch scripts only; saved takes are never deleted.
fs.mkdirSync(path.join(dir, 'takes'), { recursive: true });
for (const f of fs.readdirSync(dir)) if (/^batch-\d+\.txt$/.test(f)) fs.rmSync(path.join(dir, f));
for (const b of batches) fs.writeFileSync(path.join(dir, `${b.name}.txt`), b.lines.map((l) => l.text).join('\n\n') + '\n');
// The same lines in one file, for tools that take the whole script at once (save that take as takes/all.mp3).
fs.writeFileSync(path.join(dir, 'all-lines.txt'), lines.map((l) => l.text).join('\n\n') + '\n');
fs.writeFileSync(manifestPath, JSON.stringify({ level, made: new Date().toISOString().slice(0, 10), batches: batches.map(({ name, lines }) => ({ name, lines })) }, null, 2) + '\n');
console.log(`${lines.length} ${level} lines in ${batches.length} batches (up to ${max} characters each) in ${dir}/`);
