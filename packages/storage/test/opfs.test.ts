import { storageContract, treeContract } from './contract.js';
import { OpfsStorage } from '../src/index.js';
import { makeFakeHandleRoot } from './fake-handle-root.js';

/**
 * The OPFS provider runs the full contract suites against the shared handle
 * fake (`fake-handle-root.ts`), proving OPFS semantics outside a browser.
 */
storageContract('opfs (fake root)', async () => new OpfsStorage(makeFakeHandleRoot()));
treeContract('opfs (fake root)', async () => new OpfsStorage(makeFakeHandleRoot()));
