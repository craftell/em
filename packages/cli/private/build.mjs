import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const privateDir = import.meta.dirname;
const repository = fs.realpathSync(path.resolve(privateDir, '../../..'));
const requested = process.argv[2];
if (process.platform !== 'linux' || process.argv.length !== 3 || !path.isAbsolute(requested)) {
  throw new Error('Pass a new absolute directory outside the checkout for the private Linux build.');
}
const target = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
const relative = path.relative(repository, target);
if (!relative.startsWith(`..${path.sep}`)) throw new Error('The private build must stay outside the checkout.');
fs.mkdirSync(target);

try {
  await build({
    entryPoints: [path.resolve(privateDir, '../src/index.ts')],
    inject: [path.join(privateDir, 'screen-mock-startup.mjs')],
    outfile: path.join(target, 'index.mjs'),
    bundle: true, platform: 'node', target: 'node20', format: 'esm',
    define: { __EMVIZ_SCREEN_MOCK_FIXTURE__: 'undefined' },
    banner: { js: 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);' },
  });
  for (const program of ['screen-mock-local', 'screen-mock-launch']) {
    execFileSync('cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-O2', '-static',
      path.resolve(privateDir, '../native', `${program}.c`), '-o', path.join(target, program)], { stdio: 'inherit' });
  }
  fs.copyFileSync(path.join(privateDir, 'screen-mock-svg.py'), path.join(target, 'screen-mock-svg.py'));
  fs.cpSync(path.resolve(privateDir, '../../app/dist'), path.join(target, 'app'), { recursive: true });
} catch (error) {
  fs.rmSync(target, { recursive: true });
  throw error;
}
