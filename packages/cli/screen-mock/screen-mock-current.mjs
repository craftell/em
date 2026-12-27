import { isMockUrl } from '@emviz/parser/screen-mock-view';
import { maxMockBytes } from './screen-mock-reader.mjs';

const tableLimit = 8 * 1024 * 1024;
const unavailable = reason => ({ status: 'unavailable', reason });

export async function preparePrivateCurrentMocks(project, privateReferences, reader, verify, signal, unavailableReason = "unreadable", remote) {
  if (signal.aborted) return;
  const references = new Map(project.slices.flatMap(({ path, screen }) => {
    if (screen.type !== 'user') return [];
    const reference = privateReferences.get(path) ?? screen.mock;
    return reference ? [[path, reference]] : [];
  }));
  remote?.retain(new Set([...references.values()].filter(isMockUrl)));
  const groups = new Map();
  const notAuthorized = [], urlsNotEnabled = [];
  for (const node of project.nodes) {
    const reference = node.type === 'screen' && node.screenType === 'user' && references.get(node.sourcePath);
    if (!reference) continue;
    const url = isMockUrl(reference);
    if (url && !remote) {
      urlsNotEnabled.push(node.id);
      continue;
    }
    const resolved = url ? { key: reference, url } : reader?.authorize(project.root, project.config.paths.eventModelDir, reference);
    if (!resolved) {
      notAuthorized.push(node.id);
      continue;
    }
    const group = groups.get(resolved.key);
    if (group) group.screens.push(node.id);
    else groups.set(resolved.key, { resolved, screens: [node.id] });
  }
  if (!groups.size && !notAuthorized.length && !urlsNotEnabled.length) return;

  const bindings = new Map(), entries = new Map();
  const include = (screens, entry) => {
    const id = `Image ${entries.size + 1}`;
    entries.set(id, entry);
    for (const screen of screens) bindings.set(screen, id);
  };
  let remaining = tableLimit;
  for (const key of [...groups.keys()].sort()) {
    if (signal.aborted) return;
    const { resolved, screens } = groups.get(key);
    if (resolved.url) {
      const bytes = !remaining ? 'total-limit' : remote.read(key);
      if (typeof bytes === 'string') {
        include(screens, unavailable(bytes));
      } else if (bytes.byteLength > remaining) {
        include(screens, unavailable('total-limit'));
      } else {
        remaining -= bytes.byteLength;
        include(screens, { status: 'unverified', base64: bytes.toString('base64') });
      }
      continue;
    }
    const bytes = !remaining ? 'total-limit' : verify.unavailableFor?.(key) ?? await resolved.read(signal);
    if (signal.aborted) return;
    const image = typeof bytes !== 'string' ? await verify(key, bytes, signal) : bytes;
    if (signal.aborted) return;
    if (typeof image === 'string') {
      include(screens, unavailable(image));
    } else if (image.bytes.byteLength > maxMockBytes) {
      include(screens, unavailable('file-limit'));
    } else if (image.bytes.byteLength > remaining) {
      include(screens, unavailable('total-limit'));
    } else {
      remaining -= image.bytes.byteLength;
      include(screens, { status: image.unchecked ? 'unverified' : 'ready', mime: image.mime, base64: Buffer.from(image.bytes).toString('base64') });
    }
  }
  if (urlsNotEnabled.length) include(urlsNotEnabled, unavailable('https-not-enabled'));
  if (notAuthorized.length) include(notAuthorized, unavailable(unavailableReason));
  return { bindings: Object.fromEntries(bindings), entries: Object.fromEntries(entries) };
}
