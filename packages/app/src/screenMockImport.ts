import type { VerifiedScreenMockSource } from "@emviz/parser/screen-mock-view";
import type { VerifySelectedMock } from "./screenMockFolderReader";

export function selectedFolderMocks(files: FileList, verify: VerifySelectedMock | undefined): VerifiedScreenMockSource | undefined {
  if (!verify || !files.length) return;
  const root = files[0].webkitRelativePath?.split("/")[0];
  if (!root) return;
  const byPath = new Map<string, File | undefined>();
  for (const file of files) {
    if (!file.webkitRelativePath?.startsWith(`${root}/`)) return;
    const path = file.webkitRelativePath.slice(root.length + 1);
    byPath.set(path, byPath.has(path) ? undefined : file);
  }
  return async (path, limit, signal) => {
    const file = byPath.get(path);
    if (!file) return byPath.has(path) ? "unreadable" : "missing";
    if (file.size > limit) return "file-limit";
    return verify(file, limit, signal);
  };
}
