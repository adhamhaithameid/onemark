import type { Metadata, Viewport } from 'next';
import './globals.css';

/** Where the site lives. The build for Cloudflare sets it. */
const SITE = process.env.ONEMARK_SITE_URL ?? 'https://adhamhaithameid.github.io/onemark/site/';
const title = 'OneMark: Markdown notes, drawn as GitHub draws them';
const description = 'Plain files in your own folder, with links, tags, quick notes and themes. No account, and no network needed.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: title, template: '%s · OneMark' },
  description,
  alternates: { canonical: SITE },
  openGraph: { title, description, url: SITE, siteName: 'OneMark', type: 'website', images: [{ url: new URL('shots/card.png', SITE).href, width: 1200, height: 630, alt: 'OneMark with a note open' }] },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = { colorScheme: 'light dark' };

/** Before the first paint, so a dark system never sees a white page. */
const SIDE = `document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SIDE }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
