// Updates the ngrok agent Simu Desk's tunnel uses (free accounts need agent 3.30+).
// With --if-old it does nothing when the agent is already new enough.
import { findNgrok } from "./tunnel-lib";
const ver = (bin: string) => {
  const r = Bun.spawnSync([bin, "version"], { stdout: "pipe", stderr: "pipe" });
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(r.stdout.toString() + r.stderr.toString());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
};
const { bin } = findNgrok();
if (!bin) {
  console.log("ngrok was not found (install: winget install ngrok.ngrok). Skipping update.");
  process.exit(0);
}
const [a, b] = ver(bin);
if (process.argv.includes("--if-old") && (a > 3 || (a === 3 && b >= 30))) process.exit(0);
console.log(`Updating ngrok ${a}.${b} at ${bin}…`);
// Old agents can't parse the v3 default config, so give them a minimal v2 one.
const cfg = "data/ngrok-update.yml";
await Bun.write(cfg, "version: \"2\"\n");
Bun.spawnSync([bin, "update", "--config", cfg], { stdout: "inherit", stderr: "inherit" });
const [x, y, z] = ver(bin);
console.log(`ngrok is now ${x}.${y}.${z}`);
