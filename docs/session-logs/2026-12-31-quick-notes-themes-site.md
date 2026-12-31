# 2026-12-31: quick notes, themes, voice, suggestions, website

Epic `onemark-1u9`. Nothing is committed. Branch: `master`, uncommitted.

## Published

- Cloudflare Pages project `onemark`, production: <https://onemark.pages.dev>. `/` website, `/app/` app, `/links/` sends to the Repodeck page, which is the root of GitHub Pages (<https://adhamhaithameid.github.io/onemark/>).
- It was built from the uncommitted work. All files on the site were compared with the local build: identical.
- Next publish: `./scripts/build-site.sh`, then `npx wrangler pages deploy dist-site --project-name onemark --branch master`. It needs `wrangler login` one time.

## Checks

| Check | Result |
|---|---|
| Unit tests, web | 857 of 858 pass. The other one is `onemark-vh0`: it fails on Node 25 and later. Two more failed at a load of 90 and passed alone. |
| Token tests | 152 of 152. 512 choices of three colours for each side stay readable. |
| Rust tests, format, clippy | 43 of 43, clean |
| Browser, Chromium | Old tests: 73 passed, 6 skipped, 2 failed at a load of 90 and passed alone. New tests: 6 of 6. |
| Browser, WebKit | New tests: 6 of 6. The old tests did not run there. Firefox and phones did not run. |
| WCAG 2.2 AA (axe) | 3 styles, 14 palettes, light and dark, quick notes, website: no violation |
| Built Mac app | A real `onemark://quick-note` link saved a file |
| Bundle | 0.99 MB of 2 MB |

## Not tested

- Voice typing with a real microphone. The tests use a simulated recogniser.
- A shortcut run by Siri. iOS and Android builds.

## Blast radius

- Every user of the app gets a new Settings order, suggestions that are on, and a new Tab meaning while a suggestion shows.
- Text of messages (danger, warning) changed a little in the four old palettes, because it was under 4.5:1.
- Menus and messages now open inside an open dialog. Before, they were dead there.

## Rollback

- Site: Cloudflare dashboard, `onemark`, delete the project. There is no earlier version to go back to.
- Code: nothing is committed, so `git stash -u` puts all of it aside.
