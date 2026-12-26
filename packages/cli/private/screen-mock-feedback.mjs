import { preparePrivateCurrentMocks } from './screen-mock-current.mjs';
import { createImageVerifier } from './screen-mock-image.mjs';
import { projectPrivateMockYaml } from './screen-mock-projection.mjs';
import { takeLinuxMockDirectory } from './screen-mock-reader.mjs';

export async function createPrivateMockFeedback(FeedbackSession, approval, tools, testTransport) {
  const reader = takeLinuxMockDirectory(approval, testTransport);
  if (!reader) return;
  try {
    const session = new FeedbackSession(approval.projectRoot, projectPrivateMockYaml);
    const verify = createImageVerifier(tools);
    return {
      session,
      prepareCurrent(project, displayedRevision, signal) {
        const references = session.currentPrivateMockReferences(displayedRevision);
        if (references) return preparePrivateCurrentMocks(project, references, reader, verify, signal);
      },
      close: reader.close,
    };
  } catch {
    await reader.close();
    throw new Error('Could not prepare the private Screen Mock session.');
  }
}
