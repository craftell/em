import type { VerifiedScreenMockSource } from "@emviz/parser/screen-mock-view";

export type VerifySelectedMock = (file: File, limit: number, signal: AbortSignal) => ReturnType<VerifiedScreenMockSource>;

// FileList does not establish physical directory membership or rule out symlinks.
export const verifySelectedMock: VerifySelectedMock | undefined = undefined;
