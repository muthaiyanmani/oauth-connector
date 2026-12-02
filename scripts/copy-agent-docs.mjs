// Copies the AI-assistant docs into dist/ so they ship next to the code
// (node_modules/oauth-connector/dist/AGENTS.md). Runs after `tsup` in `npm run build`.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const files = ['AGENTS.md', 'llms.txt'];

if (!existsSync(dist)) {
  mkdirSync(dist, { recursive: true });
}

for (const file of files) {
  const src = join(root, file);
  if (!existsSync(src)) {
    console.error(`copy-agent-docs: missing ${file}`);
    process.exit(1);
  }
  copyFileSync(src, join(dist, file));
  console.log(`copy-agent-docs: ${file} -> dist/${file}`);
}
