/**
 * Voice to text, with the speech recogniser of the system or the browser.
 *
 * OneMark promises that notes stay on the device, and some recognisers send
 * the sound to a server. So it asks for the one on the device first. When
 * there is none, it starts only after the user agrees.
 */

/** The part of the Web Speech API that this uses; TypeScript has no types for it. */
interface Recogniser {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((event: RecogniserResult) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface RecogniserResult {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}
interface RecogniserClass {
  new (): Recogniser;
  available?(options: { langs: string[]; processLocally: boolean }): Promise<string>;
  install?(options: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}

const recogniserOf = (): RecogniserClass | undefined => {
  const scope = globalThis as { SpeechRecognition?: RecogniserClass; webkitSpeechRecognition?: RecogniserClass };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
};
export const hasDictation = (): boolean => recogniserOf() !== undefined;

const PROBLEMS: Readonly<Record<string, string>> = {
  'not-allowed': 'OneMark may not use the microphone. Allow it in the settings of your system or browser.',
  'service-not-allowed': 'Voice typing is off in the settings of your system or browser.',
  'audio-capture': 'OneMark finds no microphone.',
  network: 'Voice typing needs a network here, and there is none.',
  'language-not-supported': 'This device cannot write that language from your voice.',
};

export interface DictationHooks {
  language: string;
  /** Asks before the sound can leave the device. */
  allowOnline(): Promise<boolean>;
  /** Words that will not change again. */
  onText(text: string): void;
  /** Words that can still change. */
  onGuess(text: string): void;
  /** It stopped; `problem` is a sentence for the user. */
  onEnd(problem?: string): void;
}

export interface Dictation {
  stop(): void;
}

/** True when the recogniser on this device can take the language. */
async function isLocal(Recogniser: RecogniserClass, language: string): Promise<boolean> {
  const options = { langs: [language], processLocally: true };
  try {
    const state = await Recogniser.available?.(options);
    if (state === 'available') return true;
    if (state === 'downloadable' || state === 'downloading') return (await Recogniser.install?.(options)) === true;
  } catch {
    // an older browser: it has no answer, so it counts as online
  }
  return false;
}

/** Undefined when the user says no, or when there is no recogniser. */
export async function startDictation(hooks: DictationHooks): Promise<Dictation | undefined> {
  const Recogniser = recogniserOf();
  if (!Recogniser) return undefined;
  const local = await isLocal(Recogniser, hooks.language);
  if (!local && !(await hooks.allowOnline())) return undefined;

  const recogniser = new Recogniser();
  recogniser.lang = hooks.language;
  recogniser.continuous = true;
  recogniser.interimResults = true;
  if (local) recogniser.processLocally = true;
  let problem: string | undefined;
  recogniser.onresult = ({ results, resultIndex }) => {
    let guess = '';
    for (let i = resultIndex; i < results.length; i++) {
      const result = results[i]!;
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) hooks.onText(text);
      else guess += text;
    }
    hooks.onGuess(guess);
  };
  recogniser.onerror = ({ error }) => {
    // Silence, or our own stop.
    if (error === 'no-speech' || error === 'aborted') return;
    problem = PROBLEMS[error] ?? 'Voice typing stopped.';
  };
  recogniser.onend = () => hooks.onEnd(problem);
  recogniser.start();
  return { stop: () => recogniser.stop() };
}

/** Joins new words to a text: one space between words, and none before a comma. */
export function joinSpoken(before: string, spoken: string): string {
  const text = spoken.trim();
  if (text === '') return '';
  const needsSpace = before !== '' && !/\s$/.test(before) && !/^[,.;:!?،؟]/.test(text);
  const startsSentence = /(?:^|\n|[.!?؟]\s*)$/.test(before);
  const shown = startsSentence ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text;
  return needsSpace ? ` ${shown}` : shown;
}
