// Generates the PWA icons from the Simu Desk logo (LOGO_SVG in src/web/brand.ts).
//
//   bun run scripts/make-icons.ts
//
// No image library is needed: the logo is rendered by a headless Chrome or Edge that is already installed
// (the same SVG the app serves). Outputs:
//   src/web/assets/icons/icon-192.png          the logo, rounded square, transparent corners
//   src/web/assets/icons/icon-512.png          same at 512 px
//   src/web/assets/icons/maskable-512.png      full-bleed brand green, logo inside the maskable safe zone
//   src/web/assets/icons/apple-touch-icon.png  180 px full-bleed square (iOS applies its own corners)
//   site/assets/icon-512.png                   copy used by the marketing site's social preview
import { existsSync, mkdirSync, mkdtempSync, readFileSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { LOGO_SVG } from "../src/web/brand";

const ROOT = resolve(import.meta.dir, "..");
const ICON_DIR = join(ROOT, "src/web/assets/icons");
const SITE_ASSETS = join(ROOT, "site/assets");
const BRAND = "#0E5A43";

const BROWSERS = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) throw new Error("No Chrome or Edge found. Install one, or edit BROWSERS in scripts/make-icons.ts.");

// Split the logo into its background tile and its artwork, so the maskable variant can reuse the artwork.
const BG_TAG = `<rect width="128" height="128" rx="30" fill="${BRAND}"/>`;
if (!LOGO_SVG.includes(BG_TAG)) throw new Error("Logo background changed; update BG_TAG in scripts/make-icons.ts.");
const artwork = LOGO_SVG.replace(/<svg[^>]*>/, "").replace("</svg>", "").replace(BG_TAG, "").trim();

const doc = (body: string, size: number) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style></head>` +
  `<body><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">${body}</svg></body></html>`;

// Inside the maskable safe zone (about 80 percent of the canvas) and the iOS corner mask.
const fullBody = `${BG_TAG}${artwork}`;
const squareBody = `<rect width="128" height="128" fill="${BRAND}"/><g transform="translate(64 64) scale(0.8) translate(-64 -64)">${artwork}</g>`;

const work = mkdtempSync(join(tmpdir(), "simu-icons-"));
const profile = join(work, "profile");

function render(name: string, body: string, size: number): Buffer {
  const html = join(work, `${name}.html`);
  const png = join(work, `${name}.png`);
  writeFileSync(html, doc(body, size));
  const run = spawnSync(
    browser!,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--default-background-color=00000000",
      `--window-size=${size},${size}`,
      `--user-data-dir=${profile}`,
      `--screenshot=${png}`,
      pathToFileURL(html).href,
    ],
    { timeout: 60_000, encoding: "utf8" },
  );
  if (run.status !== 0 || !existsSync(png)) throw new Error(`Rendering ${name} failed: ${run.stderr || run.error}`);
  const buf = readFileSync(png);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== size || h !== size) throw new Error(`${name} rendered at ${w}x${h}, expected ${size}x${size}`);
  return buf;
}

mkdirSync(ICON_DIR, { recursive: true });
mkdirSync(SITE_ASSETS, { recursive: true });

const outputs: [string, Buffer][] = [
  ["icon-192.png", render("icon-192", fullBody, 192)],
  ["icon-512.png", render("icon-512", fullBody, 512)],
  ["maskable-512.png", render("maskable-512", squareBody, 512)],
  ["apple-touch-icon.png", render("apple-touch-icon", squareBody, 180)],
];

for (const [file, buf] of outputs) writeFileSync(join(ICON_DIR, file), buf);
copyFileSync(join(ICON_DIR, "icon-512.png"), join(SITE_ASSETS, "icon-512.png"));
rmSync(work, { recursive: true, force: true });

for (const [file, buf] of outputs) console.log(`wrote src/web/assets/icons/${file} (${buf.length} bytes)`);
console.log("wrote site/assets/icon-512.png");
