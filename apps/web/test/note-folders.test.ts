import { expect, it } from 'vitest';

import { noteFolders } from '../src/note-folders.js';

const folder = (path: string) => ({ path, kind: 'folder' });
const file = (path: string) => ({ path, kind: 'file' });

it('shows folders with notes below them, and empty ones', () => {
  const entries = [
    folder('new'), folder('new/inside'), folder('work'), folder('work/deep'), file('work/deep/a.MD'), folder('boards'), file('boards/b.canvas'),
    folder('code'), folder('code/src'), file('code/src/main.rs'), folder('mixed'), file('mixed/a.png'), file('mixed/b.md'), folder('work/assets'), file('root.md'),
  ];
  expect(noteFolders(entries)).toEqual(['new', 'new/inside', 'work', 'work/deep', 'boards', 'mixed']);
});
