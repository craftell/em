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
  for (const value of [result?.token, result?.consultationToken]) {
    if (typeof value === "string" && value.length > 0) secrets.add(value);
  }
}
