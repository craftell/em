import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MockFailure } from "@emviz/parser/screen-mock-view";
import { createRemoteMocks } from "../screen-mock/screen-mock-https.mjs";
import { createScreenMockFeedback, type ScreenMockConnection } from "../screen-mock/screen-mock-feedback.mjs";
import { FeedbackSession } from "./feedback.js";

const grantVariable = "EMVIZ_SCREEN_MOCK_GRANT";
export const grantedServe = "--internal-screen-mock-serve";
export const httpsFlag = "--screen-mock-https";
const bundled = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export function parseScreenMockServe(args: string[]) {
  const https = args.includes(httpsFlag);
  const others = args.filter((argument) => argument !== httpsFlag);
  const index = others.indexOf("--screen-mock-dir");
  if (index < 0 && !https) return;
  const folder = index < 0 ? undefined : others[index + 1];
  const rest = index < 0 ? others : others.filter((_, position) => position !== index && position !== index + 1);
  if (rest.length > 1 || rest[0]?.startsWith("-") || (index >= 0 && (!folder || folder.startsWith("-")))) {
    throw new Error("Usage: emviz serve [project-dir] [--host <ip>] [--screen-mock-dir <directory>] [--screen-mock-https]");
  }
  // Resolve only after rejecting components that could hide a symlink from the kernel's lookup.
  if (folder !== undefined && (folder.split(/[\\/]/u).includes("..") || /[\u0000-\u001f\u007f]/u.test(folder))) {
    throw new Error("--screen-mock-dir must not contain parent components or control characters.");
  }
  return { project: path.resolve(rest[0] ?? "."), directory: folder === undefined ? undefined : path.resolve(folder), https };
}

function accessible(file: string, mode = fs.constants.X_OK): string | undefined {
  try {
    fs.accessSync(file, mode);
    return file;
  } catch {
    return undefined;
  }
}

function canUseProcfs() {
  try { return fs.statfsSync("/proc/self/fd").type === 0x9fa0; }
  catch { return false; }
}

export type ScreenMockGrant = { unavailable: MockFailure } | { portable: true; approvedDirectory: string };

/** Returns what this process must serve itself, or undefined once the Linux launcher's server has ended. */
export async function launchScreenMockServer(project: string, directory: string, host: string, https: boolean): Promise<ScreenMockGrant | undefined> {
  if (process.platform === "darwin" || process.platform === "win32") return { portable: true, approvedDirectory: directory };
  if (process.platform !== "linux" || process.arch !== "x64" || !canUseProcfs()) return { unavailable: "reader-unavailable" };
  const launcher = accessible(bundled("screen-mock-launch"));
  if (!launcher || !accessible(bundled("screen-mock-local"))) return { unavailable: "reader-unavailable" };

  // Resolved here, where HOME is still set: the launcher passes nothing else of the environment on.
  const env = { XDG_STATE_HOME: process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state") };
  const child = spawn(launcher, [process.execPath, bundled("index.js"), project, directory, host, ...(https ? [httpsFlag] : [])], { env, stdio: "inherit" });
  let interrupted = false;
  let failure = false;
  const stop = () => { interrupted = true; child.kill("SIGTERM"); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    child.once("error", () => { failure = true; });
    const status = await new Promise<number | null>(resolve => child.once("close", resolve));
    if (interrupted || status === 0) return;
    if (failure || status === 69) return { unavailable: "reader-unavailable" };
    if (status === 78) return { unavailable: "folder-unavailable" };
    throw new Error("The Screen Mock server could not start or stopped unexpectedly.");
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

function takeGrantedDirectory(directory: string) {
  const inherited = 3;
  const descriptor = `/proc/self/fd/${inherited}`;
  let fd: number | undefined;
  try {
    const grant = fs.fstatSync(inherited, { bigint: true });
    try {
      if (!grant.isDirectory() || !canUseProcfs() || fs.readlinkSync(descriptor) !== directory) {
        throw new Error("The Screen Mock folder grant does not match.");
      }
      // Replace the launcher's inheritable descriptor with a close-on-exec copy before starting another child.
      fd = fs.openSync(descriptor, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      const owned = fs.fstatSync(fd, { bigint: true });
      if (!owned.isDirectory() || owned.dev !== grant.dev || owned.ino !== grant.ino) {
        throw new Error("The Screen Mock folder grant changed.");
      }
    } finally {
      fs.closeSync(inherited);
    }
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    throw new Error("The Screen Mock folder grant could not be used.");
  }
  const owned = fd;
  let closed = false;
  return { fd: owned, async close() {
    if (closed) return;
    closed = true;
    fs.closeSync(owned);
  } };
}

export async function connectScreenMockServe(projectRoot: string, https: boolean, grant?: ScreenMockGrant): Promise<ScreenMockConnection> {
  const options = { remote: https ? createRemoteMocks() : undefined };
  if (grant) return createScreenMockFeedback(FeedbackSession, { projectRoot, ...grant }, {}, options);

  const approvedDirectory = process.env[grantVariable];
  delete process.env[grantVariable];
  if (process.platform !== "linux" || process.arch !== "x64" || !approvedDirectory?.startsWith("/")) {
    throw new Error("Use emviz serve with --screen-mock-dir to grant a folder.");
  }
  const handle = takeGrantedDirectory(approvedDirectory);
  try {
    return await createScreenMockFeedback(FeedbackSession, { projectRoot, approvedDirectory, handle, executable: bundled("screen-mock-local") }, {
      ffmpeg: accessible("/usr/bin/ffmpeg"), python: accessible("/usr/bin/python3"),
      limitProcess: accessible("/usr/bin/prlimit"), svgPolicy: accessible(bundled("screen-mock-svg.py"), fs.constants.R_OK),
    }, options);
  } catch (error) {
    await handle.close();
    throw error;
  }
}
