import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { build as buildViewer } from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const cliRoot = join(repo, 'packages/cli');
const appRoot = join(repo, 'packages/app');
const { build } = createRequire(join(cliRoot, 'package.json'))('esbuild');
const evidence = process.env.EMVIZ_EVIDENCE_DIR;
const slicePath = 'event-model/features/cart/cart.slice.yaml';
const reference = 'cart.jpg';
const imagePath = `event-model/mocks/${reference}`;
const model = `slice: Update the shopping cart
screen:
  type: user
  name: Cart
  mock: ${reference}
  executes: [UpdateCart]
commands:
  - name: UpdateCart
    fields: "items: string[]"
    produces: [CartUpdated]
`;
const files = {
  '.event-modeling/config.yaml': 'paths:\n  event_model_dir: ./event-model\n  events_file: event-model/events.yaml\n  stories_dir: event-model/stories\n',
  'event-model/events.yaml': 'events:\n  CartUpdated:\n    fields: "items: string[]"\n',
  'event-model/stories/checkout.yaml': `name: Checkout\nslices: [${slicePath}]\n`,
  [slicePath]: model,
};

async function jpeg(page, label) {
  return page.evaluate((text) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 168;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#eef4ff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#172845';
    ctx.font = '24px sans-serif';
    ctx.fillText('Shopping cart', 24, 49);
    ctx.font = '17px sans-serif';
    ctx.fillText(text, 24, 86);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  }, label);
}

async function seed(project) {
  for (const [name, text] of Object.entries(files)) {
    const file = join(project, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
}

async function candidateCli(folder, project, images) {
  const entry = join(folder, 'index.mjs');
  await build({
    entryPoints: [join(cliRoot, 'src/index.ts')], outfile: entry, bundle: true, platform: 'node', format: 'esm', target: 'node20',
    define: { __EMVIZ_SCREEN_MOCK_FIXTURE__: 'undefined' },
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    plugins: [{ name: 'memory-image-source', setup(builder) {
      builder.onResolve({ filter: /^\.\/screenMockSource\.js$/ }, () => ({ path: 'screen-mock-source', namespace: 'memory-image-source' }));
      builder.onLoad({ filter: /.*/, namespace: 'memory-image-source' }, () => ({ contents: `
        import { writeFileSync } from 'node:fs';
        const images = ${JSON.stringify(images)};
        const receipt = process.env.EMVIZ_CANDIDATE_OPEN_PID;
        if (receipt && process.argv[2] === 'serve') writeFileSync(receipt, String(process.pid), { flag: 'wx' });
        let image = 0;
        const held = new Set();
        const observe = message => { if (process.connected) process.send(message); };
        process.on('message', message => {
          image = message.image;
          if (image !== -2) for (const release of held) release();
          observe({ image });
        });
        process.channel?.unref();
        export const projectScreenMockSource = root => {
          if (root !== ${JSON.stringify(project)}) return;
          if (image !== -2 && !images[image]) throw new Error('Cannot establish image source for ' + root);
          return async (reference, limit, signal) => {
            const waiting = image === -2;
            observe({ imageRequest: reference });
            if (reference !== ${JSON.stringify(imagePath)}) return 'missing';
            if (waiting) {
              await new Promise(resolve => {
                const release = () => { held.delete(release); resolve(); };
                held.add(release);
                signal.addEventListener('abort', () => observe({ aborted: reference }), { once: true });
              });
              observe({ released: reference });
            }
            return { mime: 'image/jpeg', bytes: Buffer.from(images[waiting ? 0 : image], 'base64') };
          };
        };
      ` }));
    }}],
  });
  await cp(join(cliRoot, 'dist/app'), join(folder, 'app'), { recursive: true });
  return entry;
}

async function waitForServerExit(pid) {
  const deadline = AbortSignal.timeout(5000);
  for (;;) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return; throw error; }
    await delay(25, undefined, { signal: deadline }).catch(() => { throw new Error('The candidate server did not stop'); });
  }
}

function launch(script, args, cwd, env) {
  const openReceipt = args[0] === 'open' ? join(dirname(script), 'open-server.pid') : undefined;
  const child = spawn(process.execPath, [script, ...args, '--host', '127.0.0.1'], {
    cwd, env: openReceipt ? { ...env, EMVIZ_CANDIDATE_OPEN_PID: openReceipt } : env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const closed = once(child, 'close');
  const reads = [];
  let output = '';
  let errors = '';
  let info;
  function nextMessage(label, matches) {
    return new Promise((resolve, reject) => {
      const listener = message => {
        if (!matches(message)) return;
        clearTimeout(timer);
        child.off('message', listener);
        resolve(message);
      };
      const timer = setTimeout(() => {
        child.off('message', listener);
        reject(new Error(`The memory source did not report ${label}`));
      }, 6500);
      child.on('message', listener);
    });
  }
  child.stderr.on('data', data => { errors += data; });
  child.on('message', (message) => { if (message.imageRequest) reads.push(message.imageRequest); });
  const ready = new Promise((resolve, reject) => {
    const publish = () => {
      if (args[0] === 'open') {
        const line = output.split('\n').slice(0, -1).find(line => line.startsWith('{'));
        if (line) { info = JSON.parse(line); resolve(info); }
        return;
      }
      const viewerUrl = output.match(/Local:[ \t]+(http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\r?\n/)?.[1];
      if (viewerUrl && (info || !args.length || args[0] === 'diff')) resolve({ ...info, viewerUrl, url: info?.url ?? viewerUrl });
    };
    child.on('message', message => { if (message.url) { info = message; publish(); } });
    child.stdout.on('data', data => { output += data; publish(); });
    void closed.then(([code]) => reject(new Error(`The CLI stopped before readiness (${code}): ${errors}`)), reject);
    // open owns its 15-second startup deadline and must finish handing off its server before cleanup.
    if (!openReceipt) AbortSignal.timeout(8000).addEventListener('abort', () => reject(new Error('The CLI did not become ready')), { once: true });
  });
  return { reads, ready, nextMessage, async changeImage(image) {
    const acknowledged = nextMessage(`image selection ${image}`, message => message.image === image);
    child.send({ image });
    await acknowledged;
  }, async close() {
    if (openReceipt) {
      const [code] = await closed;
      const pid = Number(await readFile(openReceipt, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return '';
        throw error;
      }));
      if (!pid && !info && code !== 0) return;
      assert.ok(Number.isSafeInteger(pid) && pid > 0, 'the detached fixture server did not record its PID');
      let closing = false;
      try {
        if (info) {
          assert.equal(info.pid, pid, 'open returned the detached fixture server PID');
          await api(info, '/api/feedback/close', { body: {} });
          closing = true;
        }
      } finally {
        if (!closing) {
          try { process.kill(pid, 'SIGTERM'); }
          catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
        await waitForServerExit(pid);
      }
      return;
    }
    child.kill('SIGTERM');
    const [code, signal] = await closed;
    assert.deepEqual([code, signal], [0, null], 'the candidate CLI did not shut down cleanly');
  } };
}

async function api(session, path, { withToken = true, body } = {}) {
  const response = await fetch(new URL(path, session.url), {
    headers: { ...(withToken ? { 'X-Emviz-Token': session.token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    signal: AbortSignal.timeout(5000), ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

async function viewer(browser, session, outbound) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', acceptDownloads: true, serviceWorkers: 'block' });
  await page.route(/^https?:/, (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin === new URL(session.url).origin) return route.continue();
    outbound.push(origin);
    return route.abort('blockedbyclient');
  });
  await page.goto(session.viewerUrl);
  return page;
}

async function selectCart(page) {
  await page.getByRole('textbox', { name: 'Search event model' }).fill('Cart', { timeout: 5000 });
  await page.getByRole('button', { name: 'Cart screen', exact: true }).click();
  await page.getByRole('heading', { name: 'Cart', exact: true }).waitFor();
}

async function waitForImage(page, bytes) {
  const selector = `.screen-mock img[src="data:image/jpeg;base64,${bytes}"]`;
  const images = [page.locator('.react-flow').locator(selector), page.getByRole('complementary', { name: 'Node details' }).locator(selector)];
  try {
    await Promise.all(images.map(image => image.waitFor({ timeout: 5000 })));
  } catch (error) {
    if (evidence) {
      await capture(page, 'mock-render-failure');
      const frames = await page.locator('.screen-mock img').evaluateAll(nodes => nodes.map(node => ({
        visibility: getComputedStyle(node).visibility, size: [node.offsetWidth, node.offsetHeight],
        naturalSize: [node.naturalWidth, node.naturalHeight],
        flowNodeStyle: node.closest('.react-flow__node')?.getAttribute('style'),
      })));
      await writeFile(join(evidence, 'mock-render-failure.json'), JSON.stringify(frames, null, 2));
    }
    throw error;
  }
  for (const image of images) {
    assert.deepEqual(await image.evaluate(async node => {
      await node.decode();
      return [node.naturalWidth, node.naturalHeight];
    }), [320, 168]);
  }
}

async function save(page) {
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Export/ }).click();
  return readFile(await (await pending).path(), 'utf8');
}

async function capture(page, label) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, `${label}.png`), animations: 'disabled' });
}

test('candidate CLI supplies memory-only images through Current, not through the model API or Diff', { timeout: 45_000 }, async () => {
  // The retrieval contract excludes file access from this journey so only the Current connection is under test.
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-mock-candidate-'));
  const project = join(scratch, 'project');
  const home = join(scratch, 'home');
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: scratch, GIT_CONFIG_NOSYSTEM: '1' };
  const servers = [];
  const outgoing = [];
  let browser;
  try {
    await mkdir(home);
    await seed(project);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=emviz verification', '-c', 'user.email=verification@example.invalid',
      '-c', 'commit.gpgsign=false', ...args], { cwd: project, env, stdio: 'pipe' }).toString().trim();
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'Add the Checkout model');
    browser = await chromium.launch();
    const memory = await browser.newPage();
    const images = [await jpeg(memory, 'Coffee beans × 1'), await jpeg(memory, 'Coffee beans × 2')];
    await memory.close();

    const baseline = launch(join(cliRoot, 'dist/index.js'), ['serve', project], project, env);
    servers.push(baseline);
    const standard = await baseline.ready;
    assert.equal(standard.viewerUrl, standard.url);
    assert.equal(Object.hasOwn(await api(standard, '/api/session?view=current'), 'mocks'), false);

    const script = await candidateCli(scratch, project, images);
    const server = launch(script, ['serve', project], project, env);
    servers.push(server);
    const session = await server.ready;
    assert.equal(Object.hasOwn(await api(session, '/api/session?view=current', { withToken: false }), 'mocks'), false);
    assert.deepEqual(server.reads, [], 'adding the candidate does not change the existing token requirement');
    const initial = await api(session, '/api/session?view=current');
    assert.equal(initial.mocks?.entries[reference]?.base64, images[0], 'the regular CLI Current response contains the supplied JPEG');
    assert.deepEqual(server.reads, [imagePath]);
    const modelResponse = await api(session, '/api/model');
    assert.equal(Object.hasOwn(modelResponse, 'mocks'), false);
    assert.equal(JSON.stringify(modelResponse).includes(images[0]), false);
    const page = await viewer(browser, session, outgoing);
    await selectCart(page);
    try { await waitForImage(page, images[0]); }
    catch (error) { await capture(page, 'cli-current-without-mock'); throw error; }
    await capture(page, 'cli-current');
    const html = await save(page);
    assert.equal(html.split(images[0]).length - 1, 1);
    assert.equal(html.includes(project), false);

    await server.changeImage(1);
    const updated = await api(session, '/api/session?view=current');
    assert.equal(updated.revision, initial.revision);
    assert.notEqual(updated.mockRevision, initial.mockRevision);
    await waitForImage(page, images[1]);
    await page.close();

    for (const args of [[project], ['open', project]]) {
      const launcher = launch(script, args, project, env);
      servers.push(launcher);
      const opened = await viewer(browser, await launcher.ready, outgoing);
      await selectCart(opened);
      await waitForImage(opened, images[0]);
      await opened.close();
    }

    await server.changeImage(-2);
    const [bounded] = await Promise.all([
      api(session, '/api/session?view=current'),
      server.nextMessage('the held request cancellation', message => message.aborted === imagePath),
    ]);
    assert.equal(bounded.revision, initial.revision, 'a held source cannot prevent the Current model response');
    assert.ok(bounded.project.nodes.some(node => node.type === 'screen' && node.label === 'Cart'));
    assert.equal(Object.hasOwn(bounded, 'mocks'), false);
    await Promise.all([
      server.nextMessage('the late response release', message => message.released === imagePath),
      server.changeImage(-1),
    ]);

    const beforeDiff = server.reads.length;
    await server.changeImage(-1);
    const unavailable = await api(session, '/api/session?view=current');
    assert.equal(unavailable.revision, initial.revision, 'an unavailable source does not break the model response');
    assert.equal(unavailable.error, undefined);
    assert.equal(Object.hasOwn(unavailable, 'mocks'), false);
    assert.equal(server.reads.length, beforeDiff);
    await server.changeImage(1);
    await writeFile(join(project, slicePath), 'slice: Update the shopping cart\nscreen: [\n');
    const stale = await api(session, '/api/session?view=current');
    assert.equal(stale.stale, true);
    assert.equal(stale.revision, initial.revision);
    assert.equal(Object.hasOwn(stale, 'mocks'), false);
    assert.equal(server.reads.length, beforeDiff, 'a stale Current did not reach the byte source');
    await writeFile(join(project, slicePath), model);

    const nodeId = initial.project.nodes.find(node => node.type === 'command' && node.label === 'UpdateCart')?.id;
    assert.ok(nodeId);
    const job = await api(session, '/api/feedback/request', { body: {
      nodeId, clientRequestId: crypto.randomUUID(), revision: initial.revision, message: 'Add the cart identifier to UpdateCart.',
    } });
    const agent = 'checkout-candidate-verifier';
    const editable = await api(session, `/api/feedback/poll?agent=${agent}`);
    assert.equal(editable.request.id, job.id);
    assert.ok(images.every(image => !JSON.stringify(editable).includes(image)));
    await writeFile(join(project, slicePath), model.replace('items: string[]', 'cartId: uuid, items: string[]'));
    await api(session, '/api/feedback/reply', { body: { id: job.id, agent, reply: 'Added a cart identifier.' } });
    for (const view of ['session', 'turn']) {
      const response = await api(session, `/api/session?view=${view}`);
      assert.equal(response.diff?.nodeStatus[nodeId], 'changed');
      assert.equal(Object.hasOwn(response, 'mocks'), false);
    }
    assert.equal(server.reads.length, beforeDiff, 'Session and Turn requests did not reach the byte source');
    const diff = launch(script, ['diff', '--from', 'HEAD', '--to', project], project, env);
    servers.push(diff);
    const diffSession = await diff.ready;
    const diffPage = await viewer(browser, diffSession, outgoing);
    await diffPage.locator('.diff-panel').waitFor();
    await selectCart(diffPage);
    assert.equal(await diffPage.locator('.screen-mock').count(), 0);
    assert.deepEqual(diff.reads, []);
    const diffHtml = await save(diffPage);
    assert.ok(images.every(image => !diffHtml.includes(image)));
    await capture(diffPage, 'git-ref');
    assert.deepEqual(outgoing, []);
    if (evidence) await writeFile(join(evidence, 'cli-observation.json'), JSON.stringify({
      baselineTable: false, currentJpegFrames: 2, exportCopies: 1, currentReferences: [...new Set(server.reads)],
      launchers: ['serve', 'positional', 'open'], heldSourceAborted: true, heldSourceInResponse: false,
      modelRevisionUnchanged: true, imageRevisionChanged: true, unavailableSourceCalls: 0, staleSourceCalls: 0, agentImageBytes: false,
      sessionAndTurnSourceCalls: 0, gitRefSourceCalls: 0,
      gitRefFrames: 0, gitRefExportCopies: 0, outbound: outgoing,
    }, null, 2));
  } finally {
    await browser?.close();
    await Promise.all(servers.map(server => server.close()));
    await rm(scratch, { recursive: true, force: true });
  }
});

async function importModel(page, kind, bytes) {
  const input = page.locator(kind === 'folder' ? 'input[webkitdirectory]' : 'input[accept]');
  await input.evaluate((element, { files, imagePath, bytes }) => {
    const toBytes = (data) => Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const images = [imagePath, 'event-model/mocks/shipping.jpg'];
    const selected = new DataTransfer();
    // Register only the disposable image Files created here, not files that a native picker might supply.
    globalThis.mockFolderFiles = new WeakSet();
    for (const [name, data] of [...Object.entries(files), ...images.map(path => [path, toBytes(bytes)])]) {
      const file = new File([data], name.split('/').at(-1));
      // Preserve model paths in both tests so the chosen input, not a parser error, decides whether images are available.
      Object.defineProperty(file, 'webkitRelativePath', { value: `Checkout/${name}` });
      if (images.includes(name)) globalThis.mockFolderFiles.add(file);
      selected.items.add(file);
    }
    element.files = selected.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, { files, imagePath, bytes });
  await selectCart(page);
}

test('candidate folder input supplies the selected memory mock without changing the manual file input', { timeout: 45_000 }, async () => {
  // The retrieval contract gives the folder selection, not the YAML or the individual file input, authority over the candidate images.
  const scratch = await mkdtemp(join(process.env.EMVIZ_TEMP_DIR ?? tmpdir(), 'emviz-mock-folder-'));
  const home = join(scratch, 'home');
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: scratch };
  const servers = [];
  const outgoing = [];
  let browser;
  try {
    await mkdir(home);
    browser = await chromium.launch();
    const memory = await browser.newPage();
    const bytes = await jpeg(memory, 'Coffee beans × 1');
    await memory.close();
    const standard = launch(join(cliRoot, 'dist/index.js'), [], scratch, env);
    servers.push(standard);
    const before = await viewer(browser, await standard.ready, outgoing);
    await importModel(before, 'folder', bytes);
    assert.equal(await before.locator('.screen-mock').count(), 0);
    await before.close();

    await cp(join(cliRoot, 'dist/index.js'), join(scratch, 'index.mjs'));
    await buildViewer({
      root: appRoot, configFile: join(appRoot, 'vite.config.ts'), logLevel: 'error',
      build: { outDir: join(scratch, 'app'), emptyOutDir: true },
      plugins: [{ name: 'memory-folder-image-source', enforce: 'pre',
        resolveId(id) { if (id === './screenMockFolderReader') return '\0memory-folder-image-source'; },
        load(id) { if (id === '\0memory-folder-image-source') return `
          export async function verifySelectedMock(file, limit, signal) {
            if (!globalThis.mockFolderFiles.has(file)) return 'unreadable';
            (globalThis.mockFolderReads ??= []).push(file.webkitRelativePath);
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (globalThis.holdMockFolderImage) {
              await new Promise(resolve => {
                globalThis.releaseMockFolderImage = resolve;
                signal.addEventListener('abort', () => { globalThis.mockFolderAborted = true; }, { once: true });
              });
            }
            return { mime: 'image/jpeg', bytes };
          }
        `; },
      }],
    });
    const candidate = launch(join(scratch, 'index.mjs'), [], scratch, env);
    servers.push(candidate);
    const session = await candidate.ready;
    const folder = await viewer(browser, session, outgoing);
    const picker = folder.locator('input[webkitdirectory]');
    await picker.waitFor({ state: 'attached' });
    assert.equal(await picker.count(), 1);
    await importModel(folder, 'folder', bytes);
    await waitForImage(folder, bytes);
    const reads = await folder.evaluate(() => globalThis.mockFolderReads);
    assert.deepEqual(reads, [`Checkout/${imagePath}`], 'only the referenced image from the selected folder was supplied');
    const saved = await save(folder);
    assert.equal(saved.split(bytes).length - 1, 1);
    await capture(folder, 'import-folder');

    const held = await viewer(browser, session, outgoing);
    await held.evaluate(() => { globalThis.holdMockFolderImage = true; });
    try { await importModel(held, 'folder', bytes); }
    catch (error) { await capture(held, 'import-folder-waiting'); throw error; }
    await held.waitForFunction(() => typeof globalThis.releaseMockFolderImage === 'function');
    assert.equal(await held.evaluate(() => globalThis.mockFolderAborted), undefined, 'folder import renders before the source deadline');
    assert.equal(await held.locator('.screen-mock').count(), 0, 'the model is usable with no image result');
    await capture(held, 'import-folder-without-mock');
    await held.waitForFunction(() => globalThis.mockFolderAborted, undefined, { timeout: 5000 });
    await held.evaluate(async () => { globalThis.releaseMockFolderImage(); });
    const heldExport = await save(held);
    assert.equal(await held.locator('.screen-mock').count(), 0);
    assert.equal(heldExport.includes(bytes), false, 'the result arriving after the deadline is never exported');

    const explicit = await viewer(browser, session, outgoing);
    await importModel(explicit, 'files', bytes);
    assert.equal(await explicit.locator('.screen-mock').count(), 0);
    assert.equal(await explicit.evaluate(() => globalThis.mockFolderReads), undefined);
    assert.deepEqual(outgoing, []);
    if (evidence) await writeFile(join(evidence, 'folder-observation.json'), JSON.stringify({
      standardFrames: 0, selectedImages: reads, currentJpegFrames: 2, exportCopies: 1,
      heldSourceAborted: true, heldSourceFrames: 0, heldSourceExportCopies: 0,
      importFilesFrames: 0, importFilesSourceCalls: 0, outbound: outgoing,
    }, null, 2));
  } finally {
    await browser?.close();
    await Promise.all(servers.map(server => server.close()));
    await rm(scratch, { recursive: true, force: true });
  }
});
