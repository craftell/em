/** Opens a project the way an exported HTML does, in the layout without lanes. */
export async function openSavedView(context, url, project, timelineId) {
  const page = await context.newPage();
  await page.addInitScript((payload) => { window.__EMVIZ_EXPORT__ = payload; }, { project, timelineId, exportedAt: "2026-12-28T00:00:00.000Z" });
  await page.goto(url);
  await page.locator(".react-flow__node").first().waitFor();
  return page;
}
