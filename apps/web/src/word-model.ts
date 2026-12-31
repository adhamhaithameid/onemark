/**
 * Learns which words the user writes, and which word follows which. It lives
 * in memory on this device: nothing is stored and nothing is sent.
 */
const WORD = /[\p{L}\p{M}][\p{L}\p{M}\p{N}'’]*/gu;
const MOST_WORDS = 60_000;

/** Text that is not language: front matter, code, links, HTML. */
const NOISE = [/^---\n[\s\S]*?\n---\n/, /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1|(?![\s\S]))/gm, /`[^`\n]*`/g, /\]\([^)\s]*\)/g, /\b[a-z][a-z+.-]*:\/\/\S+/gi, /<[^>\n]*>/g];

/** For the first days: with few notes there is little to learn from. */
const COMMON =
  'about above across actually after again against almost already although always another answer anything around because become before begin behind believe better between business called change children company complete consider continue could country course create current decision design develop different difficult during early email enough everyone everything example experience family finally finish first follow following friend future general getting group happen having health however idea important include information instead interest interesting itself language later learn letter level little local longer looking maybe meeting member message minute moment money month morning mother moving nothing number office often online other outside people perhaps person phone picture place please point possible present probably problem process product program project provide public question quickly rather ready really reason receive remember report research result return review right school second section service several should simple since small social something sometimes special start still story student support system table teacher their themselves there these thing think third this those though thought three through today together tomorrow tonight toward trying turned under understand university until update using usually value version waiting watching water website weekend where whether which while without woman working would write writing written wrong yesterday yourself';

export interface WordModel {
  learn(text: string): void;
  /** What to add after this text, or an empty string. */
  suggest(before: string): string;
}

type Counts = Map<string, number>;
const add = (counts: Counts, word: string): void => void counts.set(word, (counts.get(word) ?? 0) + 1);
const bucketOf = (word: string): string => [...word].slice(0, 2).join('');

function best(counts: Counts | undefined, least: number, share: number): string | undefined {
  if (!counts) return undefined;
  let [found, most, all] = [undefined as string | undefined, 0, 0];
  for (const [word, count] of counts) {
    all += count;
    if (count > most) [found, most] = [word, count];
  }
  return most >= least && most / all >= share ? found : undefined;
}

export function createWordModel(language = 'en'): WordModel {
  const words: Counts = new Map();
  /** Words by their first two letters: a key press looks at a few hundred. */
  const buckets = new Map<string, string[]>();
  const pairs = new Map<string, Counts>();
  const triples = new Map<string, Counts>();

  function count(word: string): void {
    if (!words.has(word)) {
      if (words.size >= MOST_WORDS) return;
      const key = bucketOf(word);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(word);
      else buckets.set(key, [word]);
    }
    add(words, word);
  }
  function follow(from: Map<string, Counts>, key: string, word: string): void {
    let counts = from.get(key);
    if (!counts) {
      if (from.size >= MOST_WORDS) return;
      counts = new Map<string, number>();
      from.set(key, counts);
    }
    add(counts, word);
  }
  if (language.startsWith('en')) COMMON.split(' ').forEach(count);

  return {
    learn(text) {
      const clean = NOISE.reduce((left, noise) => left.replace(noise, ' \n'), text.replace(/\r\n?/g, '\n'));
      // A word at the start of a sentence does not follow the one before it.
      for (const sentence of clean.split(/[.!?;:()[\]|\n#*_~>"“”،؟]+/)) {
        let [second, last] = ['', ''];
        for (const [raw] of sentence.matchAll(WORD)) {
          const word = raw.toLowerCase();
          count(word);
          if (last !== '') follow(pairs, last, word);
          if (second !== '') follow(triples, `${second} ${last}`, word);
          [second, last] = [last, word];
        }
      }
    },
    suggest(before) {
      const line = before.slice(before.lastIndexOf('\n') + 1);
      const sentence = line.split(/[.!?;:()[\]|#*_~>"“”،؟]/).at(-1) as string;
      const found = [...sentence.matchAll(WORD)];
      const lastMatch = found.at(-1);
      if (!lastMatch) return '';
      const typed = lastMatch[0];
      const rest = sentence.slice(lastMatch.index + typed.length);
      const said = found.map(([word]) => word.toLowerCase());

      if (rest === '') {
        const start = said.at(-1) as string;
        if ([...start].length < 2 || (typed.length > 1 && typed === typed.toUpperCase() && typed !== typed.toLowerCase())) return '';
        const after = pairs.get(said.at(-2) ?? '');
        let [word, most] = ['', 0];
        for (const other of buckets.get(bucketOf(start)) ?? []) {
          // One more letter is faster to type than to accept.
          if (other.length < start.length + 2 || !other.startsWith(start)) continue;
          const score = (words.get(other) as number) + 20 * (after?.get(other) ?? 0);
          if (score > most) [word, most] = [other, score];
        }
        // A short start fits many words: then the notes must know the word well.
        return most >= ([...start].length === 2 ? 3 : 1) ? word.slice(start.length) : '';
      }
      if (!/^,? $/.test(rest)) return '';
      const last = said.at(-1) as string;
      return best(triples.get(`${said.at(-2)} ${last}`), 2, 0.3) ?? best(pairs.get(last), 3, 0.25) ?? '';
    },
  };
}
