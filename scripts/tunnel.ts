// One command to put Simu Desk on the internet from your laptop:
//   bun run tunnel                 cloudflared quick tunnel (free, no account; new address each run)
//   bun run tunnel --ngrok         ngrok (set NGROK_DOMAIN for your free static domain → same URL every run)
//   TUNNEL_TOKEN=… PUBLIC_BASE_URL=https://desk.example.com bun run tunnel   your own Cloudflare named tunnel
//
// It starts the tunnel, learns the public https:// address, starts the Simu Desk server with
// PUBLIC_BASE_URL set to it, checks the address works end to end, and prints the exact URLs to paste
// into Africa's Talking (with your WEBHOOK_SECRET already included). Ctrl+C stops everything.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { reachable, startTunnel, wantsNgrok, type Tunnel } from "./tunnel-lib";

const args = new Set(process.argv.slice(2));
let PORT = Number(process.env.PORT || 3000);
let LOCAL = `http://localhost:${PORT}`;
const c = { g: "\x1b[32m", y: "\x1b[33m", r: "\x1b[31m", b: "\x1b[1m", d: "\x1b[2m", x: "\x1b[0m" };
const say = (s = "") => console.log(s);
const fail = (msg: string): never => {
  say(`\n${c.r}✘ ${msg}${c.x}\n`);
  cleanup();
  process.exit(1);
};

const children: { kill: () => void }[] = [];
function cleanup() {
  for (const ch of children.splice(0)) {
    try {
      ch.kill();
    } catch {}
  }
}
process.on("SIGINT", () => {
  say(`\n${c.d}Stopping the tunnel and the server…${c.x}`);
  cleanup();
  process.exit(0);
});
process.on("exit", cleanup);

/** True if nothing can bind the port (any program, not just a web server). */
function portTaken(port: number): boolean {
  try {
    const srv = Bun.serve({ port, hostname: "0.0.0.0", fetch: () => new Response("") });
    srv.stop(true);
    return false;
  } catch {
    return true;
  }
}

async function portBusy(): Promise<boolean> {
  try {
    await fetch(`${LOCAL}/health`, { signal: AbortSignal.timeout(800) });
    return true;
  } catch {
    return false;
  }
}

// ── Go ──
say(`\n${c.b}Simu Desk — public tunnel${c.x}`);
// Another Simu Desk (e.g. the showcase) may already be on this port: use the next free one.
for (let tries = 0; ((await portBusy()) || portTaken(PORT)) && tries < 10; tries++) {
  say(`${c.d}Port ${PORT} is in use (maybe the showcase), trying ${PORT + 1}…${c.x}`);
  PORT += 1;
  LOCAL = `http://localhost:${PORT}`;
}
if ((await portBusy()) || portTaken(PORT)) fail(`Ports ${PORT - 10}–${PORT} are all in use. Close other servers and try again.`);

const useNgrok = wantsNgrok([...args]);
say(`${c.d}Starting ${useNgrok ? "ngrok" : process.env.TUNNEL_TOKEN ? "your Cloudflare named tunnel" : "a cloudflared quick tunnel"} to ${LOCAL}…${c.x}`);
let tunnel: Tunnel;
try {
  tunnel = await startTunnel(PORT, useNgrok);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
children.push({ kill: () => tunnel.stop() });
const publicUrl = tunnel!.url;
say(`${c.g}✔${c.x} Public address: ${c.b}${publicUrl}${c.x}`);

say(`${c.d}Starting Simu Desk with PUBLIC_BASE_URL=${publicUrl}…${c.x}`);
const server = Bun.spawn([process.execPath, "src/server.ts"], {
  env: { ...process.env, PUBLIC_BASE_URL: publicUrl, PORT: String(PORT), DASHBOARD_AUTH: "" },
  stdout: "inherit",
  stderr: "inherit",
  stdin: "ignore",
});
children.push(server);
server.exited.then((code) => fail(`The Simu Desk server stopped (exit ${code}). See the log above.`));

// Wait for the server locally, then prove the public address reaches it (DNS for a new quick tunnel can take a few seconds).
for (let i = 0; i < 60 && !(await portBusy()); i++) await Bun.sleep(250);
const isReachable = await reachable(publicUrl);

const secret = process.env.WEBHOOK_SECRET ?? "";
const hook = (path: string) => `${publicUrl}${path}${secret ? `?key=${encodeURIComponent(secret)}` : ""}`;
const ussd = process.env.AT_USSD_CODE || "*384*1234#";
const lines = [
  ["Dashboard", `${publicUrl}/dashboard`, `sign in as "owner" with DASHBOARD_PASSWORD`],
  ["Voice callback URL", hook("/voice/africastalking"), "AT → Voice → Phone numbers → your number → Callback URL"],
  ["Voice events URL (optional)", hook("/voice-events"), "same screen → Events callback URL"],
  ["USSD callback URL", hook("/ussd"), `AT → USSD → Service codes → ${ussd}`],
  ["M-Pesa callback", hook("/payments/mpesa/callback"), "sent automatically with each deposit prompt, nothing to paste"],
];
say("");
say(isReachable ? `${c.g}✔ Africa's Talking can reach Simu Desk through ${publicUrl}${c.x}` : `${c.y}⚠ The address isn't answering from the internet yet. Wait a minute and open ${publicUrl}/health in a browser.${c.x}`);
say(`\n${c.b}Paste these into Africa's Talking:${c.x}`);
for (const [label, url, where] of lines) say(`\n  ${c.b}${label}${c.x}\n  ${url}\n  ${c.d}${where}${c.x}`);
if (!secret) say(`\n${c.y}⚠ WEBHOOK_SECRET is empty, so anyone who finds this address can post to the callbacks. Set it in .env (any long random text) and restart.${c.x}`);
if (!process.env.DASHBOARD_PASSWORD || process.env.DASHBOARD_PASSWORD === "simu-desk")
  say(`${c.y}⚠ The dashboard is now on the internet with the default password. Set DASHBOARD_PASSWORD in .env and restart.${c.x}`);
if (tunnel!.changesEachRun)
  say(`\n${c.d}This quick-tunnel address changes every time you restart. For a fixed address use an ngrok static domain (NGROK_DOMAIN=… bun run tunnel --ngrok) or a Cloudflare named tunnel (TUNNEL_TOKEN + PUBLIC_BASE_URL).${c.x}`);
say(`${c.d}Realtime voice (SIP) needs no tunnel: the built-in SIP phone connects out to Africa's Talking itself.${c.x}`);
say(`\nPress Ctrl+C to stop the tunnel and the server.\n`);

try {
  if (!existsSync("data")) mkdirSync("data", { recursive: true });
  writeFileSync("data/public-urls.txt", lines.map(([l, u]) => `${l}: ${u}`).join("\n") + "\n");
  say(`${c.d}(Also saved to data/public-urls.txt)${c.x}\n`);
} catch {}

await new Promise(() => {});
