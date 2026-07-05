import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../');
const isDev = process.env.NODE_ENV !== 'production';

// In dev, proxy the API + WebSocket through this Next server so the browser only
// talks to one origin (:3000). Production uses Caddy for the same single origin.
const apiProxyTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:8080';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: repoRoot,
  // Don't 308-redirect `/socket.io/` — socket.io needs the trailing slash intact.
  skipTrailingSlashRedirect: true,
  // Always serve the freshest bundle — the KDS is a live display, and stale
  // caches made UI changes invisible without a hard refresh.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store, must-revalidate' }],
      },
    ];
  },
  async rewrites() {
    if (!isDev) return [];
    const to = (source, dest = source) => ({ source, destination: `${apiProxyTarget}${dest}` });
    return {
      beforeFiles: [
        // Socket.IO (the client hits bare `/socket.io`; the API needs the slash).
        to('/socket.io', '/socket.io/'),
        to('/socket.io/:path*'),
        // REST endpoints.
        to('/health'),
        to('/orders'),
        to('/items/:path*'),
        to('/tables/:path*'),
        to('/stations/:path*'),
        to('/pass/state'),
      ],
    };
  },
};

export default nextConfig;
