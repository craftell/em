import type { FeedbackSession, CurrentMockProvider } from "../src/feedback.js";
import type { MockFailure } from "@emviz/parser/screen-mock-view";

export type ScreenMockConnection = {
  session: FeedbackSession;
  prepareCurrent: CurrentMockProvider;
  close: () => Promise<void>;
};

export function createScreenMockFeedback(
  Session: typeof FeedbackSession,
  approval: {
    projectRoot: string;
    unavailable: MockFailure;
  } | {
    projectRoot: string;
    approvedDirectory: string;
    handle: { fd: number; close: () => Promise<void> };
    executable: string;
  },
  tools?: { ffmpeg?: string; python?: string; limitProcess?: string; svgPolicy?: string }
): Promise<ScreenMockConnection>;
