/** Voice typing in the app: the question before it starts, and the bar while it listens. */
import { startDictation, type Dictation } from '../dictation.js';
import { el } from './dom.js';
import { confirmDialog, toast } from './overlays.js';

export interface VoiceTyping {
  /** Starts, or stops when it listens already. */
  toggle(target: { insert(text: string): void; host?: HTMLElement | undefined }): Promise<void>;
  stop(): void;
}

export function createVoiceTyping(settings: {
  language(): string;
  isOnlineAllowed(): boolean;
  allowOnline(): void;
}): VoiceTyping {
  let running: Dictation | undefined;
  let isStarting = false;

  async function toggle(target: { insert(text: string): void; host?: HTMLElement | undefined }): Promise<void> {
    if (running) {
      running.stop();
      return;
    }
    if (isStarting) return;
    isStarting = true;
    const guess = el('span', 'om-voice-guess', 'Listening…');
    guess.dir = 'auto';
    const stop = el('button', 'om-button', 'Stop');
    stop.type = 'button';
    stop.addEventListener('click', () => running?.stop());
    const said = el('span', 'om-visually-hidden');
    said.setAttribute('role', 'status');
    const bar = el('div', 'om-voice', el('span', 'om-voice-dot'), guess, stop, said);
    try {
      running = await startDictation({
        language: settings.language(),
        allowOnline: async () => {
          if (settings.isOnlineAllowed()) return true;
          const isSure = await confirmDialog({
            title: 'Send your voice to a speech service?',
            detail:
              'This device has no speech recognition of its own for this language. Your browser or system then sends the sound to its maker, for example Apple or Google, and gets text back. OneMark itself sends nothing.',
            action: 'Use voice typing',
          });
          if (isSure) settings.allowOnline();
          return isSure;
        },
        onText: (text) => target.insert(text),
        onGuess: (text) => (guess.textContent = text || 'Listening…'),
        onEnd: (problem) => {
          running = undefined;
          bar.remove();
          if (problem) toast(problem, undefined, 'error');
        },
      });
      if (!running) return;
      (target.host ?? document.body).append(bar);
      said.textContent = 'Listening. Press Stop when you are done.';
    } catch {
      running = undefined;
      bar.remove();
      toast('Voice typing did not start.', undefined, 'error');
    } finally {
      isStarting = false;
    }
  }
  return { toggle, stop: () => running?.stop() };
}
