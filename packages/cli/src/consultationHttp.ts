import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { ConsultationSession } from "./consultation.js";
import { ExampleConsultation } from "./exampleConsultation.js";
import { FeedbackError, readJson } from "./feedback.js";
import { validToken } from "./network.js";

export function consultationHandler(project: string, token: string, directory?: string) {
  let session: ConsultationSession | undefined;
  const agentToken = randomUUID();
  const current = () => session ??= new ConsultationSession(project, directory);
  let scenario: ExampleConsultation | undefined;
  const example = () => scenario ??= new ExampleConsultation(project, directory);
  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/consultation")) return false;
    const send = (body: unknown) => { res.setHeader("content-type", "application/json; charset=utf-8"); res.setHeader("cache-control", "no-store"); res.end(JSON.stringify(body)); };
    try {
      const agentRoute = url.pathname.startsWith("/api/consultation/agent/");
      if (!validToken(req, agentRoute ? agentToken : token)) throw new FeedbackError(403, "Invalid session token.");
      if (url.pathname === "/api/consultation" && req.method === "GET") {
        send(current().view());
        return true;
      }
      if (url.pathname === "/api/consultation/agent/poll" && req.method === "GET") {
        const job = current().poll() ?? (url.searchParams.get("accepts") === "example" ? example().poll() : undefined);
        send(job ? { status: "request", project: realpathSync(project), request: job } : { status: "timeout", project: realpathSync(project) });
        return true;
      }
      if (url.pathname === "/api/consultation/example" && req.method === "GET") { send(example().view()); return true; }
      if (req.method !== "POST") throw new FeedbackError(405, "Method not allowed.");
      const body = await readJson(req);
      if (agentRoute && body.kind === "example") {
        if (url.pathname !== "/api/consultation/agent/reply" && url.pathname !== "/api/consultation/agent/fail") throw new FeedbackError(404, "Unknown consultation endpoint.");
        if (typeof body.job !== "string" || typeof body.generation !== "number") throw new FeedbackError(400, "A current consultation request is required.");
        if (url.pathname.endsWith("/fail") && body.reason !== undefined && body.reason !== "authentication" && body.reason !== "unsupported-version" && body.reason !== "other") throw new FeedbackError(400, "Unknown Agent failure reason.");
        const failure = body.reason === "authentication" || body.reason === "unsupported-version" ? body.reason : "other";
        send({ status: url.pathname.endsWith("/reply") ? example().settle(body.job, body.generation, body.result) : example().fail(body.job, body.generation, failure) });
        return true;
      }
      if (url.pathname.startsWith("/api/consultation/example/")) {
        const operation = url.pathname.slice("/api/consultation/example/".length);
        if (operation === "message" || operation === "save" || operation === "discard") example().assertVersion(body.version);
        switch (operation) {
          case "start":
            if ((body.occurrenceId !== null && typeof body.occurrenceId !== "string") || typeof body.sourcePath !== "string" || typeof body.name !== "string" || typeof body.revision !== "string") throw new FeedbackError(400, "Select a current scenario.");
            example().start({ occurrenceId: body.occurrenceId, sourcePath: body.sourcePath, name: body.name }, body.revision);
            break;
          case "message": example().ask(typeof body.message === "string" ? body.message : ""); break;
          case "save": example().save(); break;
          case "discard": example().discard(); break;
          default: throw new FeedbackError(404, "Unknown consultation endpoint.");
        }
        send(example().view());
        return true;
      }
      switch (url.pathname) {
        case "/api/consultation/start":
          if (typeof body.nodeId !== "string" || typeof body.revision !== "string" || typeof body.field !== "string") throw new FeedbackError(400, "Select a current model field.");
          current().start(body.nodeId, body.revision, body.field);
          break;
        case "/api/consultation/message":
          if (typeof body.message !== "string") throw new FeedbackError(400, "A consultation message is required.");
          current().message(body.message);
          break;
        case "/api/consultation/retarget": current().retarget(); break;
        case "/api/consultation/agent/reply":
        case "/api/consultation/agent/fail":
          if (typeof body.job !== "string" || typeof body.generation !== "number") throw new FeedbackError(400, "A current consultation request is required.");
          if (url.pathname.endsWith("/reply")) current().submit(body.job, body.generation, body.result);
          else {
            if (body.reason !== undefined && body.reason !== "authentication" && body.reason !== "unsupported-version" && body.reason !== "other") throw new FeedbackError(400, "Unknown Agent failure reason.");
            current().fail(body.job, body.generation, body.reason);
          }
          send({ status: "accepted" });
          return true;
        case "/api/consultation/save": current().save(); break;
        case "/api/consultation/apply":
          if (typeof body.draftId !== "string" || typeof body.draftDigest !== "string" || !/^[0-9a-f]{64}$/.test(body.draftDigest)) throw new FeedbackError(400, "The reviewed draft is required.");
          current().apply(body.draftId, body.draftDigest);
          break;
        case "/api/consultation/discard": current().discard(); break;
        default: throw new FeedbackError(404, "Unknown consultation endpoint.");
      }
      send(current().view());
    } catch (error) {
      if (!res.destroyed) {
        res.statusCode = error instanceof FeedbackError ? error.status : 500;
        send({ error: error instanceof FeedbackError ? error.message : "Consultation failed. The saved draft was not changed." });
      }
    }
    return true;
  };
  return Object.assign(handler, { agentToken });
}
