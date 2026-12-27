import { preparePrivateCurrentMocks } from './screen-mock-current.mjs';
import { createContainerCheck, createImageVerifier } from './screen-mock-image.mjs';
import { takePortableMockDirectory } from './screen-mock-portable.mjs';
import { takeLinuxMockDirectory } from './screen-mock-reader.mjs';

export async function createScreenMockFeedback(FeedbackSession, approval, tools = {}, { verifyImage, remote, ...readerOptions } = {}) {
  let { unavailable } = approval;
  const reader = unavailable ? undefined : approval.portable ? await takePortableMockDirectory(approval) :
    takeLinuxMockDirectory(approval, readerOptions);
  if (!reader && !unavailable) {
    if (!approval.portable) throw new Error("The Screen Mock directory grant could not be used.");
    unavailable = "folder-unavailable";
  }
  try {
    const session = new FeedbackSession(approval.projectRoot, { mockProjection: "granted" });
    const verify = verifyImage ?? (approval.portable ? createContainerCheck() : createImageVerifier(tools));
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
        const preparation = preparePrivateCurrentMocks(project, references, reader, verify, scope, unavailable, remote)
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
