import fs from "node:fs";
import path from "node:path";
import { findProjectRoot } from "@emviz/parser";

const commandUsage = {
  open: ["emviz open [project-dir] [--host <ip>]"],
  serve: [
    "emviz serve [project-dir] [--host <ip>]",
    "emviz serve [project-dir] [--host <ip>] [--screen-mock-dir <directory>] [--screen-mock-https]"
  ],
  "consult-agent": ["emviz consult-agent --url <url> --project <project> --agent <codex-executable>"],
  poll: ["emviz poll --url <url> --token <token> --agent <id>"],
  reply: ["emviz reply <request-id> <text> --url <url> --token <token> --agent <id>"],
  stop: ["emviz stop --url <url> --token <token>"],
  close: ["emviz close --url <url> --token <token>"],
  sync: ["emviz sync [project-dir]"],
  diff: [
    "emviz diff [base-ref-or-dir] [project-dir] [--host <ip>]",
    "emviz diff --from <base-ref-or-dir> --to <project-dir> [--host <ip>]"
  ],
  init: ["emviz init [project-dir]  (deprecated alias for sync)"]
};

const gettingStarted = [
  "Try the sample in your browser: https://craftell.github.io/em/",
  "To create a model, run `gh skill install craftell/em`, then ask your agent to use the em-model skill."
].join("\n");

type Command = keyof typeof commandUsage;

function isCommand(value: string): value is Command {
  return Object.hasOwn(commandUsage, value);
}

function usage(command?: Command): string {
  const lines = command ? commandUsage[command] : ["emviz [project-dir] [--host <ip>]", ...Object.values(commandUsage).flat()];
  return "Usage: " + lines.join("\n       ");
}

export class UsageError extends Error {
  constructor(message: string, command?: Command) { super(message + "\n" + usage(command)); }
}

function requireExisting(value: string, command?: Command): void {
  if (!fs.existsSync(value)) throw new UsageError(`${command ? "Project folder not found" : "Unknown command, or project folder not found"}: ${value}`, command);
}

export function helpText(args: string[]): string | undefined {
  const command = args.find(isCommand);
  // A reply can be any text, so only the long form asks for help there.
  if (!args.includes("--help") && (command === "reply" || !args.includes("-h"))) return undefined;
  if (command) return usage(command);
  if (!args[0].startsWith("-")) requireExisting(args[0]);
  return [
    usage(),
    "Default host: 127.0.0.1. Use a concrete IPv4 or IPv6 interface address. DNS names and wildcard binds are rejected.",
    "Remote browser access uses the printed viewerUrl. Agent commands use url and --token."
  ].join("\n");
}

/** Model loading searches the parent folders, so an unchecked name would open or rewrite the model around it. */
export function projectTarget(values: string[], command?: Command): string {
  const [value = ".", extra] = values;
  if (value.startsWith("-")) throw new UsageError(`Unknown option: ${value}`, command);
  requireExisting(value, command);
  if (extra !== undefined) throw new UsageError(`Unexpected argument: ${extra}`, command);
  const target = path.resolve(value);
  const config = path.join(findProjectRoot(target), ".event-modeling", "config.yaml");
  if (!fs.existsSync(config)) throw new UsageError(`No Event Model found: ${config} is missing.\n${gettingStarted}`, command);
  return target;
}
