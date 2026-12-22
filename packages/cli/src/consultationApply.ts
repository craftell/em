import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { loadEventModelProjectFromFiles } from "@emviz/parser";
import { validateEventModelProject } from "@emviz/validator";
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { FeedbackError, readSnapshot } from "./feedback.js";
import { canonicalYamlRevision, consultationDraftDigest, type ConsultationDraft, type ConsultationDraftStore } from "./consultationDraft.js";

const query = "SubscriptionStatusForCustomerAccount";
const cases = [
  { name: "Card declined", events: ["PaymentCollectionRequested", "PaymentFailed"], status: "failure" },
  { name: "Later success", events: ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"], status: "success" }
] as const;

type Edit = { start: number; end: number; text: string };

function unsupported(): never {
  throw new FeedbackError(422, "This draft cannot be applied to the current YAML. Review the draft again.");
}

function member(map: YAMLMap, key: string) {
  const entries = map.items.filter((entry) => isScalar(entry.key) && entry.key.value === key);
  if (entries.length !== 1) return unsupported();
  return entries[0].value;
}

function block(eol: string): string {
  return cases.map((item) => [
    `  - name: ${item.name}`,
    "    given:",
    ...item.events.flatMap((event) => [
      `      - name: ${event}`,
      "        type: event",
      "        fields: |",
      "          checkoutSessionId: 'C-17'"
    ]),
    "    then:",
    `      - name: ${query}`,
    "        type: query",
    "        fields: |",
    `          paymentStatus: '${item.status}'`
  ].join(eol)).join(eol) + eol;
}

export function planConsultationYaml(input: string, draft: ConsultationDraft): { candidate: string; edits: Edit[] } {
  if (draft.query !== query || input.startsWith("\ufeff") || input.includes("\0")) return unsupported();
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const stripped = input.replaceAll(eol, "");
  if (stripped.includes("\r") || stripped.includes("\n")) return unsupported();
  for (let index = 0; index < cases.length; index++) {
    const item = cases[index];
    const expected = `Given: ${item.events.join(" → ")} (checkoutSessionId: C-17)\nThen: ${query}.paymentStatus indicates ${item.status}`;
    if (draft.cases[index].name !== item.name || draft.cases[index].after !== expected) return unsupported();
  }
  const document = parseDocument(input, { keepSourceTokens: true, uniqueKeys: true });
  if (document.errors.length || document.warnings.length || !isMap(document.contents)) return unsupported();
  const root = document.contents;
  const gwtPairs = root.items.filter((entry) => isScalar(entry.key) && entry.key.value === "gwt");
  if (gwtPairs.length > 1) return unsupported();
  const gwt = gwtPairs[0]?.value;
  const edits: Edit[] = [];
  if (!gwtPairs.length) {
    if (draft.cases.some((item) => item.before !== "")) return unsupported();
    edits.push({ start: input.length, end: input.length, text: (input.endsWith("\n") ? eol : eol + eol) + "gwt:" + eol + block(eol) });
  } else if (isSeq(gwt) && gwt.items.length === 0 && gwt.flow && !gwt.anchor && gwt.range) {
    if (draft.cases.some((item) => item.before !== "")) return unsupported();
    edits.push({ start: gwt.range[0], end: gwt.range[1], text: eol + block(eol) + eol });
  } else if (isSeq(gwt) && !gwt.flow && !gwt.anchor) {
    for (let index = 0; index < cases.length; index++) {
      const item = cases[index];
      const matches = gwt.items.filter((entry) => isMap(entry) && isScalar(member(entry, "name")) && (member(entry, "name") as { value: unknown }).value === item.name);
      if (matches.length !== 1 || !isMap(matches[0]) || matches[0].anchor) return unsupported();
      const scenario = matches[0];
      const given = member(scenario, "given");
      const then = member(scenario, "then");
      if (!isSeq(given) || given.items.length !== item.events.length || !isSeq(then) || then.anchor || then.items.length !== 1 || !isMap(then.items[0]) || then.items[0].anchor) return unsupported();
      for (let eventIndex = 0; eventIndex < item.events.length; eventIndex++) {
        const event = given.items[eventIndex];
        if (!isMap(event) || String(event.get("name")) !== item.events[eventIndex] || String(event.get("type")) !== "event" || !/^\s*checkoutSessionId:\s*['\"]?C-17['\"]?\s*$/.test(String(event.get("fields")))) return unsupported();
      }
      if (scenario.has("when") && String(scenario.get("when")) !== "") return unsupported();
      const result = then.items[0];
      if (String(result.get("name")) !== query || String(result.get("type")) !== "query") return unsupported();
      const fields = member(result, "fields");
      if (!isScalar(fields) || fields.anchor || !fields.range || typeof fields.value !== "string") return unsupported();
      const token = fields.srcToken as { type?: string; props?: { type?: string; offset: number; source: string }[] } | undefined;
      if (token?.type !== "block-scalar") return unsupported();
      const header = token.props?.find((part) => part.type === "newline");
      if (!header) return unsupported();
      const previous = fields.value.trim();
      if (!/^paymentStatus:\s*['\"]?[A-Za-z]+['\"]?$/.test(previous)) return unsupported();
      const before = `Given: ${item.events.join(" → ")} (checkoutSessionId: C-17)\nThen: ${query}.${previous}`;
      if (draft.cases[index].before !== before) return unsupported();
      const start = header.offset + header.source.length;
      const content = input.slice(start, fields.range[2]);
      const lines = content.split(eol).filter(Boolean);
      if (lines.length !== 1 || !lines[0].trimStart().startsWith(previous) || lines[0].trim() !== previous) return unsupported();
      const offset = content.indexOf(previous);
      edits.push({ start: start + offset, end: start + offset + previous.length, text: `paymentStatus: '${item.status}'` });
    }
  } else return unsupported();
  let candidate = input;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) candidate = candidate.slice(0, edit.start) + edit.text + candidate.slice(edit.end);
  if (parseDocument(candidate, { uniqueKeys: true }).errors.length) return unsupported();
  return { candidate, edits };
}

type Snapshot = ReturnType<typeof readSnapshot>;

function noExtendedAttributes(filename: string): void {
  try {
    execFileSync("python3", ["-I", "-c", "import os,sys; sys.exit(1 if os.listxattr(sys.argv[1], follow_symlinks=False) else 0)", filename], { stdio: "ignore", timeout: 3000 });
  } catch {
    return unsupported();
  }
}

export function isLocalExt4(filename: string): boolean {
  try {
    // ext2, ext3, and ext4 share a statfs magic number, so inspect the mount type too.
    if (fs.statfsSync(filename).type !== 0xef53) return false;
    return execFileSync("findmnt", ["--noheadings", "--output", "FSTYPE", "--target", filename], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).trim() === "ext4";
  } catch {
    return false;
  }
}

function checkedTarget(project: string, source: string): { filename: string; stat: fs.Stats } {
  if (process.platform !== "linux" || path.isAbsolute(source)) return unsupported();
  const filename = path.resolve(project, source);
  const relative = path.relative(project, filename);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || relative.split(path.sep).join("/") !== source) return unsupported();
  const stat = fs.lstatSync(filename);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.geteuid?.() || fs.realpathSync(filename) !== filename || !isLocalExt4(filename)) return unsupported();
  noExtendedAttributes(filename);
  return { filename, stat };
}

function strictYamlFiles(project: string, snapshot: Snapshot): void {
  for (const [name, content] of snapshot.files) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const bytes = fs.readFileSync(path.resolve(project, name));
    if (!bytes.equals(Buffer.from(content, "utf8"))) throw new FeedbackError(409, "The YAML could not be read exactly. Review the draft again.");
  }
}

function validateCandidate(project: string, snapshot: Snapshot, draft: ConsultationDraft, candidate: string): void {
  if (snapshot.validation.errors) return unsupported();
  const matching = snapshot.project.nodes.filter((node) => node.type === "query" && node.label === query && node.sourcePath === draft.sourcePath);
  if (matching.length !== 1 || snapshot.project.nodes.filter((node) => node.type === "query" && node.label === query).length !== 1) return unsupported();
  const required = ["PaymentCollectionRequested", "PaymentFailed", "PaymentCollected"];
  const incoming = snapshot.project.edges.filter((edge) => edge.kind === "event-query" && edge.target === matching[0].id).map((edge) => edge.label);
  if (!required.every((name) => incoming.includes(name) && snapshot.project.events.filter((event) => event.name === name).length === 1)) return unsupported();
  const files = new Map(snapshot.files);
  files.set(draft.sourcePath, candidate);
  const result = loadEventModelProjectFromFiles([...files].map(([filePath, content]) => ({ path: filePath, content })), { root: project });
  const validation = validateEventModelProject(result, { sourcePaths: new Set(files.keys()), sidecar: snapshot.graphSidecar });
  const findings = (report: typeof validation) => report.findings.filter((finding) => finding.severity !== "info").map((finding) => finding.id).sort();
  if (validation.errors || JSON.stringify(findings(validation)) !== JSON.stringify(findings(snapshot.validation))) return unsupported();
  const slice = result.slices.filter((item) => item.path === draft.sourcePath);
  if (slice.length !== 1) return unsupported();
  for (const item of cases) {
    const matchingCases = slice[0].gwt.filter((entry) => entry.name === item.name);
    if (matchingCases.length !== 1 || matchingCases[0].then.length !== 1 || matchingCases[0].then[0].name !== query || matchingCases[0].then[0].type !== "query" || matchingCases[0].then[0].fields?.trim() !== `paymentStatus: '${item.status}'`) return unsupported();
  }
}

export function prepareConsultationApply(project: string, draft: ConsultationDraft, snapshot: Snapshot) {
  if (draft.project !== project || draft.basedOn !== canonicalYamlRevision(snapshot.files)) throw new FeedbackError(409, "The YAML changed. Review the draft again.");
  strictYamlFiles(project, snapshot);
  const target = checkedTarget(project, draft.sourcePath);
  const input = snapshot.files.get(draft.sourcePath);
  if (input === undefined || !fs.readFileSync(target.filename).equals(Buffer.from(input))) return unsupported();
  const { candidate } = planConsultationYaml(input, draft);
  if (candidate === input) return unsupported();
  validateCandidate(project, snapshot, draft, candidate);
  return { ...target, candidate };
}

export function applyConsultation(project: string, store: ConsultationDraftStore, draftId: string, digest: string): void {
  const draft = store.load();
  if (!draft || draft.id !== draftId || consultationDraftDigest(draft) !== digest) throw new FeedbackError(409, "The draft changed. Review the draft again.");
  const snapshot = readSnapshot(project);
  const target = prepareConsultationApply(project, draft, snapshot);
  const temporary = path.join(path.dirname(target.filename), `.${randomUUID()}.tmp`);
  let fd: number | undefined;
  let renamed = false;
  try {
    fd = fs.openSync(temporary, "wx", 0o600);
    fs.fchownSync(fd, target.stat.uid, target.stat.gid);
    fs.fchmodSync(fd, target.stat.mode & 0o7777);
    fs.writeFileSync(fd, target.candidate, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    noExtendedAttributes(temporary);
    const current = store.load();
    if (!current || current.id !== draftId || consultationDraftDigest(current) !== digest) throw new FeedbackError(409, "The draft changed. Review the draft again.");
    const fresh = readSnapshot(project);
    if (canonicalYamlRevision(fresh.files) !== draft.basedOn) throw new FeedbackError(409, "The YAML changed. Review the draft again.");
    strictYamlFiles(project, fresh);
    const finalTarget = checkedTarget(project, draft.sourcePath);
    if (finalTarget.stat.dev !== target.stat.dev || finalTarget.stat.ino !== target.stat.ino || finalTarget.stat.mode !== target.stat.mode || finalTarget.stat.uid !== target.stat.uid || finalTarget.stat.gid !== target.stat.gid) throw new FeedbackError(409, "The target changed. Review the draft again.");
    fs.renameSync(temporary, target.filename);
    renamed = true;
    const directory = fs.openSync(path.dirname(target.filename), "r");
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } catch (error) {
    if (renamed) throw new FeedbackError(500, "The result is uncertain. Review the current YAML before trying again.");
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (!renamed) {
      try { fs.unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }
}
