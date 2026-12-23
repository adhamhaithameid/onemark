/**
 * Loads the Node build of the engine. Used by tests and benchmarks.
 */

import { createRequire } from 'node:module';

import { WasmMarkdownEngine, type NoteLibraryWasm, type WasmExports } from './wasm-core.js';

export async function loadNodeEngine(): Promise<WasmMarkdownEngine> {
  return new WasmMarkdownEngine(loadWasm());
}

export function loadNodeNoteLibrary(): NoteLibraryWasm {
  return new (loadWasm().NoteLibrary)();
}

function loadWasm(): WasmExports {
  return createRequire(import.meta.url)('../wasm/nodejs/onemark_wasm.js') as WasmExports;
}
