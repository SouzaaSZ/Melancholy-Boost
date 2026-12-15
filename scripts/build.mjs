import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "ui", "src");
const destination = resolve(root, "ui", "dist");

mkdirSync(destination, { recursive: true });
cpSync(resolve(source, "index.html"), resolve(destination, "index.html"));
cpSync(resolve(root, "src-tauri", "icons", "icon.svg"), resolve(destination, "icon.svg"));
await build({
  entryPoints: [resolve(source, "app.js")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: resolve(destination, "app.js"),
});
