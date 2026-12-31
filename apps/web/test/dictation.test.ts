import { afterEach, describe, expect, it, vi } from 'vitest';

import { hasDictation, joinSpoken, startDictation } from '../src/dictation.js';

class Fake {
  static last: Fake;
  static available: ((options: unknown) => Promise<string>) | undefined;
  lang = '';
  continuous = false;
  interimResults = false;
  processLocally = false;
  isRunning = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    Fake.last = this;
  }
  start(): void {
    this.isRunning = true;
  }
  stop(): void {
    this.isRunning = false;
    this.onend?.();
  }
  abort(): void {}
  hear(...parts: Array<[string, boolean]>): void {
    const results = parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal }));
    this.onresult?.({ resultIndex: 0, results });
  }
}
const hooks = (allow: boolean) => ({
  language: 'en-US',
  allowOnline: vi.fn(async () => allow),
  onText: vi.fn(),
  onGuess: vi.fn(),
  onEnd: vi.fn(),
});
afterEach(() => {
  vi.unstubAllGlobals();
  Fake.available = undefined;
});

describe('voice to text', () => {
  it('is not there without a recogniser', async () => {
    expect(hasDictation()).toBe(false);
    expect(await startDictation(hooks(true))).toBeUndefined();
  });

  it('asks before the sound can leave the device, and stays silent after a no', async () => {
    vi.stubGlobal('webkitSpeechRecognition', Fake);
    Fake.last = undefined as unknown as Fake;
    const no = hooks(false);
    expect(await startDictation(no)).toBeUndefined();
    expect(no.allowOnline).toHaveBeenCalledOnce();
    expect(Fake.last).toBeUndefined();
  });

  it('does not ask when the device does it alone', async () => {
    vi.stubGlobal('SpeechRecognition', Fake);
    Fake.available = async () => 'available';
    const on = hooks(false);
    expect(await startDictation(on)).toBeDefined();
    expect(on.allowOnline).not.toHaveBeenCalled();
    expect(Fake.last).toMatchObject({ processLocally: true, isRunning: true, lang: 'en-US' });
  });

  it('gives the words that are sure, shows the others, and ends once', async () => {
    vi.stubGlobal('SpeechRecognition', Fake);
    const on = hooks(true);
    const dictation = await startDictation(on);
    Fake.last.hear(['hello world', true], ['how are', false]);
    expect(on.onText.mock.calls).toEqual([['hello world']]);
    expect(on.onGuess).toHaveBeenLastCalledWith('how are');
    dictation!.stop();
    expect(on.onEnd.mock.calls).toEqual([[undefined]]);
  });

  it('says why it stopped, and is quiet about silence', async () => {
    vi.stubGlobal('SpeechRecognition', Fake);
    const on = hooks(true);
    await startDictation(on);
    Fake.last.onerror?.({ error: 'no-speech' });
    Fake.last.onend?.();
    expect(on.onEnd).toHaveBeenLastCalledWith(undefined);
    await startDictation(on);
    Fake.last.onerror?.({ error: 'not-allowed' });
    Fake.last.onend?.();
    expect(on.onEnd.mock.lastCall![0]).toContain('microphone');
  });
});

it.each([
  ['', 'hello', 'Hello'],
  ['Hello', 'world', ' world'],
  ['Hello', ', world', ', world'],
  ['Done.', 'next one', ' Next one'],
  ['Done. ', 'next one', 'Next one'],
  ['a\n', ' b ', 'B'],
  ['a', '  ', ''],
])('joins %j and %j', (before, spoken, insert) => {
  expect(joinSpoken(before, spoken)).toBe(insert);
});
