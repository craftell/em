import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";

const packageRoot = path.resolve(import.meta.dirname, "..");
const appDist = path.resolve(packageRoot, "../app/dist");
const outDir = path.resolve(packageRoot, "dist");

if (!fs.existsSync(appDist)) {
  throw new Error("packages/app/dist is missing. Run `pnpm --filter @emviz/app build` before building emviz.");
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.json", "--emitDeclarationOnly", "--declaration", "--declarationMap"], {
  cwd: packageRoot,
  stdio: "inherit"
});

await build({
  entryPoints: [path.resolve(packageRoot, "src/index.ts")],
  outfile: path.resolve(outDir, "index.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: true,
  banner: {
    js: 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);'
  }
});

if (process.platform === "linux" && process.arch === "x64") {
  for (const helper of ["screen-mock-launch", "screen-mock-local"]) {
    execFileSync("cc", ["-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-static",
      path.join(packageRoot, "native", `${helper}.c`), "-o", path.join(outDir, helper)], { stdio: "inherit" });
  }
  fs.copyFileSync(path.join(packageRoot, "screen-mock", "screen-mock-svg.py"), path.join(outDir, "screen-mock-svg.py"));
}

fs.chmodSync(path.resolve(outDir, "index.js"), 0o755);
// npm packs only files below the package folder, and the license lives at the repository root.
fs.copyFileSync(path.resolve(packageRoot, "../../LICENSE"), path.resolve(packageRoot, "LICENSE"));
fs.copyFileSync(path.resolve(packageRoot, "src/consultation-sandbox.py"), path.resolve(outDir, "consultation-sandbox.py"));
fs.cpSync(appDist, path.resolve(outDir, "app"), { recursive: true });
