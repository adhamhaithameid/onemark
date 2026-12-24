/// <reference lib='webworker' />
/** One worker for one plugin: a plugin that hangs or grows stops alone. */
import variant from '@jitl/quickjs-wasmfile-release-sync';
import wasmUrl from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';

import { createSandbox } from './sandbox.js';

const ready = newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmLocation: wasmUrl })).then((quickjs) =>
  createSandbox(quickjs, {
    send: (json) => self.postMessage(json),
    onCrash: (reason) => self.postMessage(JSON.stringify({ type: 'crashed', message: reason })),
  }),
);

self.onmessage = async (event: MessageEvent<string>): Promise<void> => {
  try {
    (await ready).receive(event.data);
  } catch (error) {
    self.postMessage(JSON.stringify({ type: 'crashed', message: error instanceof Error ? error.message : String(error) }));
  }
};
