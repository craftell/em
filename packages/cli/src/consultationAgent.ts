import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseConnection } from "./agent-cli.js";

const prompt = `You are reviewing an Event Modeling example. Return only a JSON object. You have no file or shell tools. Never invent failure reasons or change other fields or events.
If the message requires support-only details or is unrelated to the C-17 customer payment-status examples, return {"kind":"unsupported"}.
If the field is latestFailureReason, ask for clarification by returning {"kind":"clarification","audience":"customer-or-support"}.
When the field is paymentStatus, return {"kind":"proposal","cases":[{"name":"Card declined","given":[{"event":"PaymentCollectionRequested","checkoutSessionId":"C-17"},{"event":"PaymentFailed","checkoutSessionId":"C-17"}],"then":"failure"},{"name":"Later success","given":[{"event":"PaymentCollectionRequested","checkoutSessionId":"C-17"},{"event":"PaymentFailed","checkoutSessionId":"C-17"},{"event":"PaymentCollected","checkoutSessionId":"C-17"}],"then":"success"}]}.
Failure and success describe meanings for review, not a product enum.`;

function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

export async function runConsultationAgent(values: string[]): Promise<void> {
  if (process.platform !== "linux") throw new Error("The isolated consultation Agent currently requires Linux.");
  const options = new Map<string, string>();
  for (let index = 0; index < values.length; index += 2) {
    if (!["--url", "--project", "--agent"].includes(values[index]) || !values[index + 1] || options.has(values[index])) throw new Error("Usage: emviz consult-agent --url <url> --project <project> --agent <codex-executable>");
    options.set(values[index], values[index + 1]);
  }
  const token = process.env.EMVIZ_CONSULT_TOKEN;
  if (!token) throw new Error("EMVIZ_CONSULT_TOKEN must contain the consultation capability from emviz open.");
  const connection = parseConnection(["--url", options.get("--url") ?? "", "--token", token]);
  const project = fs.realpathSync(options.get("--project") ?? "");
  const agent = fs.realpathSync(options.get("--agent") ?? "");
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const auth = path.join(codexHome, "auth.json");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "emviz-consult-agent-"));
  const helper = fileURLToPath(new URL("./consultation-sandbox.py", import.meta.url));
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const permitted = [agent, ...(fs.existsSync(auth) ? [fs.realpathSync(auth)] : []), "/etc/ssl/certs", "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf"];
    if (inside(project, scratch) || permitted.some((item) => inside(item, project) || inside(project, item))) throw new Error("The Agent's sandbox paths overlap the model project.");
    const request = async (route: string, body?: object) => {
      const response = await fetch(new URL(route, connection.url), {
        method: body ? "POST" : "GET",
        headers: { "X-Emviz-Token": token, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(30000)]), redirect: "error"
      });
      if (!response.ok) throw new Error("The consultation server rejected the Agent request (" + response.status + ").");
      return await response.json() as Record<string, unknown>;
    };
    while (!stopping.signal.aborted) {
      const envelope = await request("/api/consultation/agent/poll");
      if (envelope.project !== project) throw new Error("The consultation project does not match the server.");
      if (envelope.status === "timeout") { await new Promise((resolve) => setTimeout(resolve, 1000)); continue; }
      const job = envelope.request as { job: string; generation: number; question: string; query: string; field: string; example: string; events: string[] };
      if (!job || typeof job.job !== "string") throw new Error("The consultation server returned an invalid request.");
      const home = fs.mkdtempSync(path.join(scratch, "job-"));
      let output = "";
      try {
        const result = await new Promise<string>((resolve, reject) => {
          const child = spawn("python3", ["-I", "-S", helper, agent, home, auth], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH ?? "" }, signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(120000)]) });
          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (chunk: string) => { output += chunk; if (output.length > 65536) child.kill(); });
          child.once("error", reject);
          child.once("close", (code) => code === 0 && output.length <= 65536 ? resolve(output) : reject(new Error("The isolated Agent did not complete. Check its executable, sign-in, and Linux sandbox support.")));
          child.stdin.end(prompt + "\n\n" + JSON.stringify({ question: job.question, query: job.query, field: job.field, example: job.example, events: job.events }));
        });
        let proposal: unknown;
        try { proposal = JSON.parse(result); } catch { throw new Error("The isolated Agent returned invalid JSON."); }
        await request("/api/consultation/agent/reply", { job: job.job, generation: job.generation, result: proposal });
      } catch (error) {
        if (!stopping.signal.aborted) {
          try { await request("/api/consultation/agent/fail", { job: job.job, generation: job.generation }); }
          catch (notificationError) { throw new AggregateError([error, notificationError], "The Agent failed and could not report the failure."); }
        }
        throw error;
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    }
  } catch (error) {
    if (!stopping.signal.aborted) throw error;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
