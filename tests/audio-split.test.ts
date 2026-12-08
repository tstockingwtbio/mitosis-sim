import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS build script
import { placeLines, tokens } from '../scripts/audio/split.mjs';

const at = (text: string, start: number) =>
  tokens(text).map((w: string, i: number) => ({ word: w, start: start + i * 0.3, end: start + i * 0.3 + 0.25 }));

describe('cutting a batch take into lines', () => {
  it('reads tags, numbers and punctuation the way Whisper writes them', () => {
    expect(tokens('[warm] Hatchling 2 has 4,096 eggs!')).toEqual(['hatchling', 'two', 'has', 'four', 'thousand', 'ninety', 'six', 'eggs']);
  });

  it('places each line, cuts in the silence between them, and flags a missing line', () => {
    const lines = [
      { file: 'a.mp3', text: '[warm] One from each pair.' },
      { file: 'b.mp3', text: 'This line was never read aloud at all.' },
      { file: 'c.mp3', text: '[pleased] Every extra pair doubles the number.' },
    ];
    const heard = [...at('One from each pair.', 0.5), ...at('Every extra pair doubles the number.', 3)];
    const [a, b, c] = placeLines(lines, heard, [{ start: 1.8, end: 2.8 }]);
    expect(a.ok).toBe(true);
    expect(c.ok).toBe(true);
    expect(b.ok).toBe(false);
    expect(a.cutEnd).toBeCloseTo(2.3); // middle of the silence
    expect(c.cutStart).toBeCloseTo(2.4); // 0.6 s lead-in at most
  });
});

describe('checking a cut clip', () => {
  // @ts-expect-error plain JS build script
  const load = () => import('../scripts/audio/split.mjs');
  it('passes a clean clip, even with names Whisper mishears', async () => {
    const { edgesMatch } = await load();
    expect(edgesMatch('[curious] Tomás still says someone swapped the eggs.', 'Thomas still says someone swapped the eggs.')).toBe(true);
    expect(edgesMatch('Meiosis makes identical copies, like mitosis.', 'Myosis makes identical copies like mitosis.')).toBe(true);
  });
  it("fails a clip with a neighbour's words or a missing first word", async () => {
    const { edgesMatch } = await load();
    expect(edgesMatch('[warm] A with E, and a with e.', 'A with E and a with E. One.')).toBe(false);
    expect(edgesMatch('[gently] You already made that egg. Try a different mix.', 'made that egg. Try a different mix.')).toBe(false);
  });
});

describe('checking a cut clip: run-together words', () => {
  // @ts-expect-error plain JS build script
  const load = () => import('../scripts/audio/split.mjs');
  it('accepts two last words heard as one', async () => {
    const { edgesMatch } = await load();
    expect(edgesMatch('Yes: if the mother sat under the lamp, the young inherit it.', 'Yes, if the mother sat under the lamp, the young inherited.')).toBe(true);
  });
});
