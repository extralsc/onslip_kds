import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Minimal self-contained server for the Docker image.
  output: 'standalone',
  // Trace workspace deps from the monorepo root.
  outputFileTracingRoot: repoRoot,
};

export default nextConfig;
