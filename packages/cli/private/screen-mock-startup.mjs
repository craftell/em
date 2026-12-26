import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FeedbackSession } from '../src/feedback.ts';
import { createPrivateMockFeedback } from './screen-mock-feedback.mjs';

const folderVariable = 'EMVIZ_PRIVATE_MOCK_FOLDER';
const bundleFile = name => fileURLToPath(new URL(name, import.meta.url));

function takeInheritedDirectory(approvedDirectory) {
  const inherited = 3;
  const procfs = '/proc/self/fd';
  const descriptor = `${procfs}/${inherited}`;
  let fd;
  try {
    try {
      const grant = fs.fstatSync(inherited, { bigint: true });
      if (!grant.isDirectory() || fs.statfsSync(procfs).type !== 0x9fa0 || fs.readlinkSync(descriptor) !== approvedDirectory) {
        throw new Error('The launcher directory grant does not match.');
      }
      // libuv opens with close-on-exec. Replace the inheritable launcher FD before any other child starts.
      fd = fs.openSync(descriptor, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      const owned = fs.fstatSync(fd, { bigint: true });
      if (!owned.isDirectory() || owned.dev !== grant.dev || owned.ino !== grant.ino) {
        throw new Error('The launcher directory grant changed.');
      }
    } finally { fs.closeSync(inherited); }
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    throw error;
  }
  let closed = false;
  return { fd, async close() {
    if (closed) return;
    closed = true;
    fs.closeSync(fd);
  } };
}

export async function __EMVIZ_PRIVATE_MOCK_STARTUP__(projectRoot) {
  const approvedDirectory = process.env[folderVariable];
  delete process.env[folderVariable];
  if (process.platform !== 'linux' || !approvedDirectory?.startsWith('/')) {
    throw new Error('A Linux launcher directory grant is required.');
  }

  const handle = takeInheritedDirectory(approvedDirectory);
  try {
    if (fs.realpathSync(projectRoot) !== projectRoot) throw new Error('The private project path is not canonical.');
    const connection = await createPrivateMockFeedback(FeedbackSession, {
      projectRoot, approvedDirectory, handle, executable: bundleFile('screen-mock-local'),
    }, { ffmpeg: '/usr/bin/ffmpeg', python: '/usr/bin/python3', limitProcess: '/usr/bin/prlimit', svgPolicy: bundleFile('screen-mock-svg.py') });
    if (!connection) throw new Error('The launcher directory grant could not be used.');
    return connection;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
