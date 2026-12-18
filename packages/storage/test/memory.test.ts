import { storageContract, treeContract } from './contract.js';
import { MemoryStorage } from '../src/index.js';

storageContract('memory', async () => new MemoryStorage());
treeContract('memory', async () => new MemoryStorage());
