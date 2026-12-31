// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createVoiceTyping, type VoiceTyping } from '../../src/shell/voice-typing.js';

/** A recogniser of a browser that cannot say if it works on the device. */
class Recogniser {
  static last: Recogniser | undefined;
  static fails = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start(): void {
    if (Recogniser.fails) throw new Error('no microphone');
    Recogniser.last = this;
  }
  stop(): void {
    this.onend?.();
  }
  hear(transcript: string, isFinal: boolean): void {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
  }
}

describe('the bar of voice typing', () => {
  let voice: VoiceTyping;
  let isAllowed = false;
  const insert = vi.fn();
  const allowOnline = vi.fn(() => void (isAllowed = true));
  const bar = (): HTMLElement | null => document.querySelector('.om-voice');
  const press = (name: string): void =>
    [...document.querySelectorAll('button')].find((button) => button.textContent === name)!.click();
  /** jsdom has no forms in dialogs, so this does what the button does. */
  const answer = (value: 'ok' | ''): void => document.querySelector('dialog')!.close(value);
  const asked = () => vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull());

  beforeAll(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement, value?: string) {
      if (value !== undefined) this.returnValue = value;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });
  beforeEach(() => {
    vi.stubGlobal('SpeechRecognition', Recogniser);
    Recogniser.last = undefined;
    Recogniser.fails = false;
    isAllowed = false;
    vi.clearAllMocks();
    voice = createVoiceTyping({ language: () => 'en-GB', isOnlineAllowed: () => isAllowed, allowOnline });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('starts nothing when the user says no', async () => {
    const started = voice.toggle({ insert });
    await asked();
    answer('');
    await started;
    expect(allowOnline).not.toHaveBeenCalled();
    expect(document.querySelector('.om-toast')).toBeNull();
    expect(Recogniser.last).toBeUndefined();
    expect(bar()).toBeNull();
  });

  it('asks once, shows what it hears, and Stop ends it', async () => {
    const started = voice.toggle({ insert });
    await asked();
    void voice.toggle({ insert }); // a second press while it asks changes nothing
    expect(document.querySelectorAll('dialog')).toHaveLength(1);
    answer('ok');
    await started;
    expect(allowOnline).toHaveBeenCalledOnce();
    expect(bar()?.querySelector('[role=status]')?.textContent).toContain('Listening');

    Recogniser.last!.hear('hello wor', false);
    expect(bar()?.querySelector('.om-voice-guess')?.textContent).toBe('hello wor');
    expect(insert).not.toHaveBeenCalled();
    Recogniser.last!.hear('hello world', true);
    expect(insert).toHaveBeenCalledWith('hello world');
    expect(bar()?.querySelector('.om-voice-guess')?.textContent).toBe('Listening…');
    press('Stop');
    expect(bar()).toBeNull();

    // The answer stays, and the same key stops it too.
    await voice.toggle({ insert });
    expect(allowOnline).toHaveBeenCalledOnce();
    expect(bar()).not.toBeNull();
    await voice.toggle({ insert });
    expect(bar()).toBeNull();
  });

  it('shows the bar in the dialog that has the field, and stops with it', async () => {
    isAllowed = true;
    const host = document.body.appendChild(document.createElement('section'));
    await voice.toggle({ insert, host });
    expect(bar()?.parentElement).toBe(host);
    voice.stop();
    expect(bar()).toBeNull();
  });

  it('says why it stopped or did not start', async () => {
    isAllowed = true;
    await voice.toggle({ insert });
    Recogniser.last!.onerror?.({ error: 'audio-capture' });
    Recogniser.last!.stop();
    expect(document.querySelector('.om-toast')?.textContent).toContain('no microphone');
    expect(bar()).toBeNull();
    Recogniser.fails = true;
    await voice.toggle({ insert });
    expect(document.body.textContent).toContain('Voice typing did not start.');
    expect(bar()).toBeNull();
  });
});
