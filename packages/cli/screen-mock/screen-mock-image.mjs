import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { maxMockBytes } from './screen-mock-reader.mjs';

const pngStart = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const jpegStart = Buffer.from('ffd8ff', 'hex');
const jpegEnd = Buffer.from('ffd9', 'hex');

function validateProcess(executable, args, input, signal) {
  if (signal.aborted) return Promise.resolve('unreadable');
  return new Promise(resolve => {
    const child = spawn(executable, args, { env: {}, stdio: ['pipe', 'ignore', 'ignore'] });
    let unavailable = false;
    const cancel = () => { child.kill('SIGKILL'); };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    child.once('error', () => { unavailable = true; });
    child.stdin.on('error', () => { unavailable = true; });
    child.once('close', (code, killed) => {
      signal.removeEventListener('abort', cancel);
      resolve(signal.aborted || unavailable || killed || code === 127 ? 'unreadable' : code === 0 ? undefined : 'invalid-image');
    });
    child.stdin.end(input);
  });
}

const extensionOf = name => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

// The type by name, and for PNG and JPEG a whole container. Says nothing about whether the image decodes.
function inspect(name, bytes) {
  if (bytes.byteLength > maxMockBytes) return 'file-limit';
  if (!bytes.byteLength) return 'invalid-image';
  const input = Buffer.from(bytes);
  const extension = extensionOf(name);
  if (extension === 'svg') return { mime: 'image/svg+xml', input };
  const codec = extension === 'png' ? { mime: 'image/png', format: 'png_pipe', name: 'png', start: pngStart, end: pngEnd } :
    ['jpg', 'jpeg'].includes(extension) ? { mime: 'image/jpeg', format: 'jpeg_pipe', name: 'mjpeg', start: jpegStart, end: jpegEnd } : undefined;
  if (!codec || !input.subarray(0, codec.start.length).equals(codec.start) || !input.subarray(-codec.end.length).equals(codec.end)) {
    return 'invalid-image';
  }
  return { mime: codec.mime, input, codec };
}

// For macOS and Windows, which need no installed decoder: the viewer's browser checks these bytes
// before it shows or saves them.
export function createContainerCheck() {
  return async (name, bytes, signal) => {
    if (signal.aborted) return 'unreadable';
    const image = inspect(name, bytes);
    return typeof image === 'string' ? image : { mime: image.mime, bytes: image.input, unchecked: true };
  };
}

export function createImageVerifier({ ffmpeg, python, svgPolicy, limitProcess }) {
  function decode(program, args, input, signal) {
    if (![program, limitProcess].every(path => typeof path === 'string' && path.startsWith('/'))) return 'unreadable';
    // Decoder CPU, address space and wall time are independent of the encoded-byte limit.
    return validateProcess(limitProcess, ['--as=1073741824', '--cpu=2:3', '--', program, ...args], input,
      AbortSignal.any([signal, AbortSignal.timeout(2000)]));
  }
  function refusal({ input, codec }, signal) {
    if (!codec) {
      if (typeof svgPolicy !== 'string' || !svgPolicy.startsWith('/')) return 'unreadable';
      return decode(python, ['-I', '-S', svgPolicy], input, signal);
    }
    return decode(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-abort_on', 'empty_output+empty_output_stream',
      '-protocol_whitelist', 'pipe', '-threads', '1', '-max_pixels', '16777216', '-err_detect', 'crccheck+explode',
      '-f', codec.format, '-c:v', codec.name, '-i', 'pipe:0', '-map', '0:v:0', '-f', 'null', '-',
    ], input, signal);
  }
  // Refusals are left out: a busy computer can cause one, and the next check may accept the image.
  const accepted = new Set();
  const verify = async (name, bytes, signal) => {
    if (signal.aborted) return 'unreadable';
    const image = inspect(name, bytes);
    if (typeof image === 'string') return image;
    const { mime, input } = image;
    const content = `${mime} ${createHash('sha256').update(input).digest('hex')}`;
    if (!accepted.has(content)) {
      const failure = await refusal(image, signal);
      if (failure) return failure;
      accepted.add(content);
    }
    return { mime, bytes: input };
  };
  verify.unavailableFor = name => !limitProcess || (extensionOf(name) === 'svg' ? !python || !svgPolicy : !ffmpeg)
    ? 'decoder-unavailable' : undefined;
  return verify;
}
