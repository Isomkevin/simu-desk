// Builds the Burn the Chat page (burn-ui/) into src/web/assets/burn/app.js + app.css.
// Run after changing anything in burn-ui/:  bun run burn:build
import { join } from "node:path";
import { copyFileSync, rmSync } from "node:fs";

const root = join(import.meta.dir, "..");
const out = join(root, "src", "web", "assets", "burn");
rmSync(out, { recursive: true, force: true });
// app.* = the desk + phone emulator (dashboard); guest.* = a real caller's guest screen (public /s/:token);
// stt-worker / browser-stt = Whisper in the browser (Settings › Call transcription, desk-phone calls).
for (const [entry, name] of [["main.tsx", "app"], ["guest.tsx", "guest"], ["stt/worker.ts", "stt-worker"], ["stt/settings.ts", "browser-stt"]] as const) {
const res = await Bun.build({
  entrypoints: [join(root, "burn-ui", entry)],
  outdir: out,
  naming: { entry: `${name}.[ext]`, asset: "[name].[ext]" },
  target: "browser",
  minify: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  tsconfig: join(root, "burn-ui", "tsconfig.json"),
} as any);
if (!res.success) {
  for (const l of res.logs) console.error(l);
  process.exit(1);
}
for (const o of res.outputs) console.log(`${o.path.replace(root, ".")}  ${(o.size / 1024).toFixed(0)} KB`);
}

// ONNX Runtime Web's own files, served by Simu Desk (not a CDN): the worker points wasmPaths here.
const ort = join(root, "node_modules", "onnxruntime-web", "dist");
for (const f of ["ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  copyFileSync(join(ort, f), join(out, f));
  console.log(`./src/web/assets/burn/${f}  copied`);
}
