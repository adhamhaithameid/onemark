/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export for GitHub Pages. The dashboard hub owns the site root;
  // this site deploys under ONEMARK_BASE (deploy.yml sets /onemark/site/),
  // and its links into the app are relative one level up (../app/).
  output: 'export',
  basePath: (process.env.ONEMARK_BASE ?? '').replace(/\/+$/, ''),
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
