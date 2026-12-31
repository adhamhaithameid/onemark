import type { Metadata } from 'next';
import { ThemePicker } from './theme-picker';

export const metadata: Metadata = {
  title: { absolute: 'OneMark: Markdown notes, drawn as GitHub draws them' },
};

const REPO = 'https://github.com/adhamhaithameid/onemark';
/** `../app/` on GitHub Pages, where the site is below the hub; `./app/` on its own domain. */
const APP = process.env.ONEMARK_APP_PATH ?? '../app/';
const IMAGES = `${(process.env.ONEMARK_BASE ?? '').replace(/\/+$/, '')}/shots`;

const PROOF = [
  ['CommonMark 0.31.2 tests', '652 of 652'],
  ['GitHub Flavored Markdown tests', '22 of 22'],
  ['Real documents that match GitHub', '49 of 49'],
  ['Script attacks blocked, in 3 browser engines', '93 of 93'],
  ['First load, compressed', '1.0 MB'],
] as const;

const WRITING = [
  ['It finishes your words', 'OneMark learns from your own notes, on your device, and shows the rest of the word in grey. Press Tab to take it.'],
  ['It writes what you say', 'Speak, and the text goes in your note. OneMark uses the recogniser on your device when there is one, and asks you before anything else.'],
  ['It works with Shortcuts', 'The Mac app opens onemark:// links, so a shortcut can add a quick note. Siri can run a shortcut by its name.'],
  ['It works from the keyboard', 'Every command has a place in the command palette, and most have a key.'],
] as const;

const COMPARE = [
  ['Draws Markdown as GitHub does', 'Yes, tested', 'Its own style', 'Its own style'],
  ['Notes are plain files', 'Yes', 'Yes', 'No, a database'],
  ['Links, tags and a graph', 'Yes', 'Yes', 'Links and tags'],
  ['Plugins', 'Obsidian plugins, in a closed box', 'Yes, with full access', 'No'],
] as const;

const FAQ = [
  {
    q: 'What does “as GitHub draws them” mean?',
    a: 'We send real documents to GitHub’s own renderer and compare its HTML with ours. 49 documents must match before a change goes in. Another 25 have a known difference, and each one is written down in the repository.',
  },
  {
    q: 'Where are my notes?',
    a: 'In a folder that you choose, as .md files. Every other editor can open them. In a browser without folder access, they stay in the storage of that browser.',
  },
  {
    q: 'Does OneMark send my notes anywhere?',
    a: 'No. There is no account and no OneMark server. The network is used only for pictures that a note links to, and for voice typing if your device cannot do it alone and you agree.',
  },
  {
    q: 'Which systems does it run on?',
    a: 'The web app runs in any modern browser, also without a network. The Mac, Windows, Linux, iOS and Android apps build from the same source. They have no signed download yet.',
  },
  {
    q: 'Can I use it at work?',
    a: 'Personal and noncommercial use is free, under the PolyForm Noncommercial licence. Commercial use needs permission.',
  },
] as const;

function Shot({ name, alt, isFirst = false, className = '' }: { name: string; alt: string; isFirst?: boolean; className?: string }) {
  return (
    <picture>
      <source srcSet={`${IMAGES}/${name}-dark.webp`} media="(prefers-color-scheme: dark)" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`${IMAGES}/${name}-light.webp`}
        alt={alt}
        width={1360}
        height={850}
        loading={isFirst ? 'eager' : 'lazy'}
        fetchPriority={isFirst ? 'high' : 'auto'}
        className={`h-auto w-full rounded-xl border border-edge shadow-lg ${className}`}
      />
    </picture>
  );
}

const button = 'inline-flex min-h-11 items-center rounded-lg px-5 font-semibold transition-colors';

export default function Page() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-raised focus:p-3">
        Go to the content
      </a>
      <nav aria-label="Main" className="mx-auto flex max-w-6xl items-center gap-2 px-5 py-4">
        <a href="#main" className="mr-auto flex min-h-11 items-center gap-2 text-lg font-bold">
          <span aria-hidden className="grid h-7 w-7 place-items-center rounded-md bg-primary font-mono text-xs font-bold text-on-primary">
            1M
          </span>
          OneMark
        </a>
        <div className="hidden items-center md:flex">
          {[
            ['#quick', 'Quick notes'],
            ['#themes', 'Themes'],
            ['#proof', 'Proof'],
            ['#questions', 'Questions'],
          ].map(([href, label]) => (
            <a key={href} href={href} className="flex min-h-11 items-center px-3 text-sm font-medium text-ink-muted hover:text-ink">
              {label}
            </a>
          ))}
        </div>
        <a href={REPO} className="flex min-h-11 items-center px-3 text-sm font-medium text-ink-muted hover:text-ink">
          GitHub
        </a>
      </nav>

      <main id="main">
        <header className="mx-auto max-w-6xl px-5 pb-20 pt-10 md:pt-16">
          <h1 className="max-w-4xl text-balance text-4xl font-bold leading-[1.08] md:text-6xl">
            Markdown notes, drawn exactly as GitHub draws them
          </h1>
          <p className="mt-5 max-w-[60ch] text-pretty text-lg leading-relaxed text-ink-muted">
            OneMark keeps your notes as plain files in your own folder. Read them, link them and write them, with no account and no network.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <a href={APP} className={`${button} bg-primary text-on-primary hover:bg-primary-hover`}>
              Open OneMark
            </a>
            <a href={REPO} className={`${button} border border-edge-strong hover:bg-surface`}>
              Read the source
            </a>
          </div>
          <p className="mt-3 text-sm text-ink-muted">It runs in your browser. There is nothing to install.</p>
          <div className="mt-12">
            <Shot name="library" isFirst alt="OneMark with the library on the left, a list of notes, and a launch plan with tasks, a table and code" />
          </div>
        </header>

        <section id="quick" className="border-y border-edge bg-surface">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 lg:grid-cols-[2fr_3fr]">
            <div>
              <h2 className="text-balance text-3xl font-bold md:text-4xl">Quick notes for what cannot wait</h2>
              <p className="mt-4 max-w-[52ch] text-lg leading-relaxed text-ink-muted">
                Press one key, write, and give it a colour. Show only the pink ones, tick a task on the card, or open a card as a full note. Each card is a
                Markdown file, like everything else.
              </p>
            </div>
            <Shot name="quick" alt="The quick notes board: a field for a new note, colour filters, and seven coloured cards" />
          </div>
        </section>

        <section id="themes" className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-balance text-3xl font-bold md:text-4xl">Pick a theme. This page wears it too.</h2>
          <p className="mt-4 max-w-[60ch] text-lg leading-relaxed text-ink-muted">
            14 sets of colours, each with a light and a dark side, in OneMark’s own style, Liquid Glass or Material 3. Or choose three colours, and OneMark
            makes a readable theme that you can share as a file.
          </p>
          <ThemePicker />
        </section>

        <section className="border-y border-edge bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="max-w-2xl text-balance text-3xl font-bold md:text-4xl">Less typing between the thought and the note</h2>
            <dl className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
              {WRITING.map(([title, text]) => (
                <div key={title}>
                  <dt className="text-lg font-semibold">{title}</dt>
                  <dd className="mt-1 max-w-[56ch] leading-relaxed text-ink-muted">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="proof" className="mx-auto grid max-w-6xl gap-10 px-5 py-20 lg:grid-cols-[2fr_3fr]">
          <div>
            <h2 className="text-balance text-3xl font-bold md:text-4xl">The match is tested, on every change</h2>
            <p className="mt-4 max-w-[52ch] text-lg leading-relaxed text-ink-muted">
              A README that looks right here looks right on GitHub. The tests and the documents are in the{' '}
              <a href={`${REPO}/tree/master/fidelity`} className="text-primary underline underline-offset-4">
                fidelity folder
              </a>
              .
            </p>
          </div>
          <dl className="divide-y divide-edge border-y border-edge">
            {PROOF.map(([what, result]) => (
              <div key={what} className="flex items-baseline justify-between gap-6 py-3">
                <dt className="text-ink-muted">{what}</dt>
                <dd className="whitespace-nowrap text-lg font-semibold tabular-nums">{result}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-y border-edge bg-surface">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-3xl font-bold md:text-4xl">Beside the apps you know</h2>
            <div className="mt-8 overflow-x-auto" tabIndex={0} role="region" aria-label="Comparison">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-edge-strong">
                    <th scope="col" className="py-3 pr-4 font-semibold">
                      <span className="sr-only">What</span>
                    </th>
                    {['OneMark', 'Obsidian', 'Bear'].map((name) => (
                      <th scope="col" key={name} className="py-3 pr-4 font-semibold">
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE.map(([what, ...cells]) => (
                    <tr key={what} className="border-b border-edge">
                      <th scope="row" className="py-3 pr-4 font-normal text-ink-muted">
                        {what}
                      </th>
                      {cells.map((cell, i) => (
                        <td key={i} className={`py-3 pr-4 ${i === 0 ? 'font-semibold' : 'text-ink-muted'}`}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="questions" className="mx-auto max-w-3xl px-5 py-20">
          <h2 className="text-3xl font-bold md:text-4xl">Questions</h2>
          <div className="mt-8 divide-y divide-edge border-y border-edge">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-lg font-semibold">
                  {q}
                  <span aria-hidden className="text-2xl font-normal text-ink-muted transition-transform group-open:rotate-45 motion-reduce:transition-none">
                    +
                  </span>
                </summary>
                <p className="max-w-[65ch] pb-5 leading-relaxed text-ink-muted">{a}</p>
              </details>
            ))}
          </div>
          <a href={APP} className={`${button} mt-10 bg-primary text-on-primary hover:bg-primary-hover`}>
            Open OneMark
          </a>
        </section>
      </main>

      <footer className="border-t border-edge">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-sm text-ink-muted">
          <p className="mr-auto">OneMark by Adham Haitham Eid. Free for noncommercial use.</p>
          <a href={REPO} className="py-2 hover:text-ink">
            Source
          </a>
          <a href={`${REPO}/blob/master/LICENSE.md`} className="py-2 hover:text-ink">
            Licence
          </a>
          <a href={`${REPO}/issues`} className="py-2 hover:text-ink">
            Report a problem
          </a>
        </div>
      </footer>
    </>
  );
}
