/** How long one key press takes in a big note on a slow computer. */
import { expect } from '@playwright/test';

import { edit, open, seed, start, test } from './helpers';

// The trace copies the whole page for each key press. That was a fifth of the
// time here, and no user has it: this test measures the app alone.
test.use({ trace: 'off' });

const PROSE = 'Some **bold** text with `code` and a [link](x.md). #tag\n\n';

test('typing stays usable on a CPU that is 6 times slower', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can slow the CPU');
  await start(page);
  await seed(page, { 'big.md': `# Big note\n\n${PROSE.repeat(2_000)}` });
  await open(page, 'Big note');
  await edit(page);
  await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  const from = Date.now();
  for (let i = 0; i < 40; i++) await page.keyboard.press('a');
  expect((Date.now() - from) / 40).toBeLessThan(100);
});
