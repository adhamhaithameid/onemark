/**
 * Exports a note in the real Android app, through the real save dialog.
 * Browser tests cannot see that dialog, or the address that it gives back.
 *
 *   node apps/web/e2e/device/android-export.mjs <app.apk>
 *
 * Needs `adb` and one running emulator or phone with a debug build.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { _android, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

const APP = 'com.adhamhaithameid.onemark';
const REPORT = 'device-report';
const apk = process.argv[2];
assert(apk, 'give the path of the APK');

const adb = (...args) => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
const say = (text) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);
const shell = (command) => adb('shell', command).toString().trim();

/** Waits until `look` gives something. */
async function until(what, look, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`waited ${seconds} s for ${what}`);
    await sleep(1000);
  }
}

/** The middle of a button on the screen, outside the web view too. */
function buttonOnScreen(name) {
  let screen;
  try {
    screen = adb('exec-out', 'uiautomator dump /dev/tty').toString();
  } catch {
    return undefined; // the screen still moves
  }
  const node = [...screen.matchAll(/<node [^>]*>/g)].map(([text]) => text).find((text) => name.test(/ text="([^"]*)"/.exec(text)?.[1] ?? ''));
  const box = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? '')?.slice(1).map(Number);
  return box && [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2].map(Math.round);
}
const saveButton = () => until('the Save button of the system', () => buttonOnScreen(/^save$/i));
const exported = (name) => shell(`find /sdcard/ -name '${name}' 2>/dev/null || true`).split('\n').filter(Boolean);

async function chooseExport(page, kind) {
  say(`export: ${kind}`);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Export…' }).click();
  await page.getByRole('button', { name: kind }).click();
}

/** Exports with the dialog and returns the bytes that the system holds. */
async function save(page, kind, name) {
  await chooseExport(page, kind);
  const [x, y] = await saveButton();
  shell(`input tap ${x} ${y}`);
  await expect(page.getByText(`Exported ${name}`)).toBeVisible({ timeout: 30_000 });
  const places = exported(name);
  assert.equal(places.length, 1, `${name} is in one place: ${places}`);
  return adb('exec-out', `cat '${places[0]}'`);
}

async function main() {
  say('install');
  adb('install', '-r', apk);
  say('start');
  shell(`am start -W -n ${APP}/.MainActivity`);
  say('connect');
  const [device] = await _android.devices();
  assert(device, 'no device');
  try {
    const page = await (await device.webView({ pkg: APP }, { timeout: 120_000 })).page();
    say('open the note');
    await page.locator('.om-row', { hasText: 'Welcome' }).click({ timeout: 60_000 });

    const web = (await save(page, 'Web page (HTML)', 'Welcome.html')).toString();
    assert.match(web, /<h1[^>]*>.*Welcome to OneMark/s);
    assert.match(web, /<\/html>\s*$/);

    const word = unzipSync(await save(page, 'Word (DOCX)', 'Welcome.docx'));
    assert.match(strFromU8(word['word/document.xml']), /Welcome to OneMark/);

    await chooseExport(page, 'Book (EPUB)');
    await saveButton();
    // The first Back can close the keyboard of the dialog only.
    await until('the app', () => {
      if (!buttonOnScreen(/^save$/i)) return true;
      shell('input keyevent KEYCODE_BACK');
      return false;
    });
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Export…' })).toBeVisible();
    assert.deepEqual(exported('Welcome.epub'), [], 'a cancelled export leaves no file');
    console.log('Android: saved a web page and a Word file, and cancelled a book.');
  } catch (error) {
    say('failed');
    mkdirSync(REPORT, { recursive: true });
    writeFileSync(`${REPORT}/screen.png`, adb('exec-out', 'screencap -p'));
    writeFileSync(`${REPORT}/log.txt`, adb('logcat', '-d'));
    throw error;
  }
}

// A lost connection to the web view waits without an end.
const limit = sleep(8 * 60_000).then(() => {
  throw new Error('the export took more than 8 minutes');
});
try {
  await Promise.race([main(), limit]);
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
