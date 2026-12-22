import { expect, it } from "vitest";
import { classifyAgentFailure } from "./consultationAgentError.js";

it("distinguishes the requested Codex authentication failure from other Agent errors", () => {
  expect(classifyAgentFailure("Request failed: HTTP 401 Unauthorized")).toBe("authentication");
  expect(classifyAgentFailure("Codex is not logged in")).toBe("authentication");
  expect(classifyAgentFailure("Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.")).toBe("authentication");
  expect(classifyAgentFailure("refresh_token_reused")).toBe("authentication");
  expect(classifyAgentFailure("error sending request for url (http://127.0.0.1:0/oauth/token)")).toBe("authentication");
  expect(classifyAgentFailure("Connection timed out")).toBe("other");
  expect(classifyAgentFailure("Unexpected response of 401 bytes")).toBe("other");
});
