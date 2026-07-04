// Copy non-TS assets (JSON) from src/ to dist/ after tsc, since tsc does not emit
// them. Keeps `import x from './y.json'` working in the compiled package.
import { readdirSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const srcDir = join(root, 'src');
const dstDir = join(root, 'dist');

function copyJson(src, dst) {
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name);
    const d = join(dst, entry.name);
    if (entry.isDirectory()) copyJson(s, d);
    else if (entry.name.endsWith('.json')) {
      mkdirSync(dst, { recursive: true });
      copyFileSync(s, d);
    }
  }
}

copyJson(srcDir, dstDir);
