import fs from 'node:fs';

for (const target of ['dist', 'server.mjs']) {
  fs.rmSync(target, { recursive: true, force: true });
}
