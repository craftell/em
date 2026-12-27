import { preparePrivateCurrentMocks } from './screen-mock-current.mjs';
import { createImageVerifier } from './screen-mock-image.mjs';
import { takeLinuxMockDirectory } from './screen-mock-reader.mjs';

export async function createScreenMockFeedback(FeedbackSession, approval, tools = {}, { verifyImage, remote, ...readerOptions } = {}) {
  const reader = approval.unavailable ? undefined : takeLinuxMockDirectory(approval, readerOptions);
  if (!reader && !approval.unavailable) throw new Error("The Screen Mock directory grant could not be used.");
  try {
    const session = new FeedbackSession(approval.projectRoot, { mockProjection: "granted" });
    const verify = verifyImage ?? createImageVerifier(tools);
    const lifetime = new AbortController();
    const pending = new Set();
    let closing;
    return {
      session,
      prepareCurrent(project, displayedRevision, signal) {
        if (lifetime.signal.aborted || signal.aborted) return;
        const references = session.currentPrivateMockReferences(displayedRevision);
        if (!references) return;
        const scope = AbortSignal.any([signal, lifetime.signal]);
        const preparation = preparePrivateCurrentMocks(project, references, reader, verify, scope, approval.unavailable, remote)
          .then(table => scope.aborted ? undefined : table)
          .finally(() => pending.delete(preparation));
        pending.add(preparation);
        return preparation;
      },
      close() {
        if (!closing) {
          closing = Promise.resolve().then(async () => {
            try { await reader?.close(); }
            finally { await Promise.allSettled(pending); }
          });
          lifetime.abort();
          remote?.close();
        }
        return closing;
      },
    };
  } catch (error) {
    await reader?.close();
    throw error;
  }
}
