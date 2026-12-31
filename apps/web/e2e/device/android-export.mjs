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

import { strFromU8, unzipSync } from 'fflate';

const APP = 'com.adhamhaithameid.onemark';
const REPORT = 'device-report';
const ORIGIN = 'http://tauri.localhost/';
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

/** Speaks to the page in the web view, as the inspector of Chrome does. */
async function connect() {
  const socket = await until('the web view', () => /webview_devtools_remote_\d+/.exec(shell('cat /proc/net/unix'))?.[0]);
  // A fixed port can belong to a browser of the user: `adb` takes a free one.
  const port = Number(adb('forward', 'tcp:0', `localabstract:${socket}`).toString());
  assert(port > 0, 'adb gave no port');
  const target = await until('the page', async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
    return list.find((item) => item.type === 'page' && item.url.startsWith(ORIGIN));
  });
  const line = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    line.onopen = resolve;
    line.onerror = () => reject(new Error('the web view refused the connection'));
  });
  const waiting = new Map();
  line.onmessage = ({ data }) => {
    const answer = JSON.parse(data);
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  };
  let last = 0;
  /** Runs a function in the page. */
  return async (work, ...values) => {
    const expression = `(${work})(...${JSON.stringify(values)})`;
    const answer = await new Promise((resolve) => {
      waiting.set((last += 1), resolve);
      line.send(JSON.stringify({ id: last, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    const failed = answer.error ?? answer.result.exceptionDetails;
    assert(!failed, JSON.stringify(failed));
    return answer.result.result.value;
  };
}

/** Presses what a user would find under this name. */
const press = (run, selector, name) =>
  until(name, () =>
    run(
      (query, text) => {
        const found = [...document.querySelectorAll(query)].find(
          (el) => el.checkVisibility() && (el.getAttribute('aria-label') ?? el.textContent).trim().startsWith(text),
        );
        found?.click();
        return found !== undefined;
      },
      selector,
      name,
    ),
  );
const sees = (run, text) => run((wanted) => document.body.innerText.includes(wanted), text);

async function chooseExport(run, kind) {
  say(`export: ${kind}`);
  await press(run, 'button', 'More actions');
  await press(run, '[role=menuitem]', 'Export…');
  await press(run, 'dialog button', kind);
}

/** Exports with the dialog and returns the bytes that the system holds. */
async function save(run, kind, name) {
  await chooseExport(run, kind);
  const [x, y] = await saveButton();
  shell(`input tap ${x} ${y}`);
  await until(`the message about ${name}`, () => sees(run, `Exported ${name}`));
  const places = exported(name);
  assert.equal(places.length, 1, `${name} is in one place: ${places}`);
  return adb('exec-out', `cat '${places[0]}'`);
}

async function main() {
  say('install');
  adb('install', '-r', apk);
  // Just after its start a new system still changes its settings, and then it
  // makes the screen of the app again. Tauri 2.11 loses the save dialog after
  // that (onemark-dap), which this test is not about.
  say('wait for the system to finish its start');
  try {
    execFileSync('adb', ['shell', 'am wait-for-broadcast-idle'], { timeout: 240_000 });
  } catch (error) {
    say(`the system is still busy, the test goes on: ${error.message.split('\n')[0]}`);
  }
  say('start');
  shell(`am start -W -n ${APP}/.MainActivity`);
  say('connect');
  const run = await connect();
  say('open the note');
  await press(run, '.om-row', 'Welcome');
  // The editor brings its own styles, and only a real app shows whether its
  // content policy lets them in: a browser test does not have that policy.
  await press(run, 'button', 'Edit');
  await until('the styles of the editor', () => run(() => getComputedStyle(document.querySelector('.cm-scroller') ?? document.body).display === 'flex'));
  await press(run, 'button', 'Read');

  const web = (await save(run, 'Web page (HTML)', 'Welcome.html')).toString();
  assert.match(web, /<h1[^>]*>.*Welcome to OneMark/s);
  assert.match(web, /<\/html>\s*$/);

  const word = unzipSync(await save(run, 'Word (DOCX)', 'Welcome.docx'));
  assert.match(strFromU8(word['word/document.xml']), /Welcome to OneMark/);

  await chooseExport(run, 'Book (EPUB)');
  await saveButton();
  // The first Back can close the keyboard of the dialog only.
  await until('the app', () => {
    if (!buttonOnScreen(/^save$/i)) return true;
    shell('input keyevent KEYCODE_BACK');
    return false;
  });
  await press(run, 'button', 'More actions');
  assert(!(await sees(run, 'Exported Welcome.epub')), 'a cancelled export says nothing');
  assert.deepEqual(exported('Welcome.epub'), [], 'a cancelled export leaves no file');
  say('saved a web page and a Word file, and cancelled a book');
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
  mkdirSync(REPORT, { recursive: true });
  writeFileSync(`${REPORT}/screen.png`, adb('exec-out', 'screencap -p'));
  writeFileSync(`${REPORT}/log.txt`, adb('logcat', '-d'));
  process.exit(1);
}
