/**
 * The box around one plugin (ADR-0037). QuickJS is a JavaScript engine inside
 * WebAssembly: the code in it has no page, no network, no files and no clock
 * beyond what this module hands in, and that is text in and text out.
 */
import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from 'quickjs-emscripten-core';

import moment from 'moment/min/moment.min.js?raw';

import { createIntlBridge } from './intl-bridge.js';
import api from './obsidian-api.js?raw';

const MEMORY_BYTES = 64 * 1024 * 1024;
/** Small, so that the engine ends deep calls before the browser does. */
const STACK_BYTES = 256 * 1024;
const MAX_TIMERS = 200;
const MIN_WAIT_MS = 4;
const MAX_WAIT_MS = 2 ** 31 - 1;

export interface Sandbox {
  /** One message for the plugin, as JSON. */
  receive(json: string): void;
  destroy(): void;
}

export interface SandboxHooks {
  /** One message from the plugin, as JSON. The plugin can send anything. */
  send(json: string): void;
  /** The plugin used too much time or memory. The box is closed already. */
  onCrash(reason: string): void;
  /** How long the plugin may work without a pause. */
  turnMs?: number;
}

export function createSandbox(quickjs: QuickJSWASMModule, { send, onCrash, turnMs = 5000 }: SandboxHooks): Sandbox {
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(STACK_BYTES);
  let deadline = 0;
  // An async function of the plugin swallows the error of an interrupt, so the
  // interrupt itself is what counts.
  let isLate = false;
  runtime.setInterruptHandler(() => (isLate ||= Date.now() > deadline));
  const context: QuickJSContext = runtime.newContext();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let isOpen = true;

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    // The memory of the box goes with its worker. After a crash the engine
    // still holds objects, and it aborts when someone frees it then.
  }

  /** One turn: the call, all promises that it settles, and then the result. */
  function turn(name: 'receive' | 'fire', argument: QuickJSHandle): void {
    if (!isOpen) return argument.dispose();
    deadline = Date.now() + turnMs;
    try {
      callGuest(name, argument);
      while (runtime.hasPendingJob()) context.unwrapResult(runtime.executePendingJobs(100));
      callGuest('flush');
      if (isLate) throw new Error();
    } catch (error) {
      close();
      onCrash(isLate ? 'it worked too long without a pause' : error instanceof Error ? error.message : String(error));
    } finally {
      argument.dispose();
    }
  }
  function callGuest(name: string, ...args: QuickJSHandle[]): void {
    const run = context.getProp(guest, name);
    try {
      context.unwrapResult(context.callFunction(run, context.undefined, ...args)).dispose();
    } finally {
      run.dispose();
    }
  }

  const sendHandle = context.newFunction('send', (text) => {
    // After an interrupt the plugin would report a reason of the engine.
    if (isOpen && !isLate) send(context.getString(text));
  });
  const timerHandle = context.newFunction('startTimer', (id, ms) => {
    if (timers.size >= MAX_TIMERS) throw new Error('too many timers');
    const key = context.getNumber(id);
    const wait = Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, context.getNumber(ms)));
    const timer = setTimeout(() => {
      timers.delete(timer);
      turn('fire', context.newNumber(key));
    }, wait);
    timers.add(timer);
  });
  const libraryHandle = context.newFunction('library', () => context.newString(moment));
  const answerIntl = createIntlBridge();
  const intlHandle = context.newFunction('intl', (request) => context.newString(answerIntl(context.getString(request))));
  deadline = Date.now() + turnMs;
  const make = context.unwrapResult(context.evalCode(api, 'obsidian-api.js'));
  const guest = context.unwrapResult(context.callFunction(make, context.undefined, sendHandle, timerHandle, libraryHandle, intlHandle));
  make.dispose();
  sendHandle.dispose();
  timerHandle.dispose();
  libraryHandle.dispose();
  intlHandle.dispose();

  return {
    receive: (json) => turn('receive', context.newString(json)),
    destroy: close,
  };
}
