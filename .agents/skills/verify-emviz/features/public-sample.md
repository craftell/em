# Build and open the public sample

Read the [verification skill](../SKILL.md). This journey needs no fixture and no
feedback session. It uses only this repository's example model.

Executed on 2026-12-30 with the built CLI and Chromium: the page opened with 50
nodes in a new browser context, search and Details worked, the lane buttons read
**Compact** and **Expanded**, and the page made no request besides its own load.
The deployment to GitHub Pages was not executed.

## Journey

1. Run `pnpm build`, then `pnpm sample:build`. It writes `_site/index.html`.
2. Serve `_site` over HTTP under a subpath such as `/em/`, and open it in a new
   browser profile.
3. Press **/**, type `StartSubscription`, and press **Enter**.
4. Select the **StartSubscription** Command. Confirm that **Details** shows its
   source, connections and fields.
5. Confirm that the page reports no error and requests nothing else.
