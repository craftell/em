import { constants } from "node:os";

export async function closeVerificationSession(pid, close) {
  try {
    await close();
  } catch (error) {
    const status = Number.isInteger(error?.code) ? `exit ${error.code}`
      : Object.hasOwn(constants.signals, error?.signal) ? `signal ${error.signal}`
      : "no exit status";
    // A child-process error can quote credentials in both its message and its own properties.
    throw new Error(`emviz close failed for pid ${pid}: ${status}`);
  }
}

export function rememberSessionSecrets(stdout, secrets) {
  let result;
  try { result = JSON.parse(stdout); } catch { return; }
  if (typeof result?.token === "string" && result.token.length > 0) secrets.add(result.token);
  const review = new URLSearchParams(typeof result?.viewerUrl === "string" ? result.viewerUrl.split("#")[1] : "").get("review");
  if (review) secrets.add(review);
}
