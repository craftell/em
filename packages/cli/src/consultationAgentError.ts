export type AgentFailure = "authentication" | "unsupported-version" | "other";

export function classifyAgentFailure(stderr: string): AgentFailure {
  return /\bhttp\s+401\b|\b401\s+unauthorized\b|\bnot logged in\b|\bnot signed in\b|\blogin required\b|\bauthentication required\b|\brefresh_token_(?:expired|reused|invalidated)\b|could not be refreshed because your refresh token|127\.0\.0\.1:0\/oauth\/token/i.test(stderr)
    ? "authentication"
    : "other";
}
