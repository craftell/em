import type { VerifiedScreenMockSource } from "@emviz/parser/screen-mock-view";

export type ProjectScreenMockSource = (projectRoot: string) => VerifiedScreenMockSource | undefined;

// The packaged CLI has no adapter that can enforce the selected image directory and validate its bytes.
export const projectScreenMockSource: ProjectScreenMockSource | undefined = undefined;
