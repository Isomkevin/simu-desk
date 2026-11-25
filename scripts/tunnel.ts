// One command to put Simu Desk on the internet from your laptop:
//   bun run tunnel                 cloudflared quick tunnel (free, no account; new address each run)
//   bun run tunnel --ngrok         ngrok (set NGROK_DOMAIN for your free static domain → same URL every run)
//   TUNNEL_TOKEN=… PUBLIC_BASE_URL=https://desk.example.com bun run tunnel   your own Cloudflare named tunnel
//
// It starts the tunnel, learns the public https:// address, starts the Simu Desk server with
// PUBLIC_BASE_URL set to it, checks the address works end to end, and prints the exact URLs to paste
// into Africa's Talking (with your WEBHOOK_SECRET already included). Ctrl+C stops everything.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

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

const which = (cmd: string) => Bun.which(cmd) ?? Bun.which(`${cmd}.exe`);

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

/** Reads a child's stdout+stderr line by line and resolves with the first regex match. */
function watch(proc: Bun.Subprocess<"ignore", "pipe", "pipe">, re: RegExp, timeoutMs: number, label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let done = false;
    const tail: string[] = [];
    const timer = setTimeout(() => !done && reject(new Error(`${label} did not report a public address within ${timeoutMs / 1000}s.\n${tail.slice(-8).join("\n")}`)), timeoutMs);
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const dec = new TextDecoder();
      let buf = "";
      const reader = stream.getReader();
      for (;;) {
        const { value: chunk, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(chunk, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          tail.push(line);
          if (tail.length > 40) tail.shift();
          const m = re.exec(line);
          if (m && !done) {
            done = true;
            clearTimeout(timer);
            resolve(m[0]);
          }
        }
      }
    };
    read(proc.stdout).catch(() => {});
    read(proc.stderr).catch(() => {});
    proc.exited.then((code) => !done && reject(new Error(`${label} stopped (exit ${code}).\n${tail.slice(-8).join("\n")}`)));
  });
}

async function startCloudflared(): Promise<string> {
  const bin = which("cloudflared");
  if (!bin)
    fail(
      `cloudflared is not installed.\n  Install it once (PowerShell):  winget install --id Cloudflare.cloudflared\n  then close and reopen the window and run this again.  Or use ngrok:  bun run tunnel --ngrok`,
    );
  const token = process.env.TUNNEL_TOKEN;
  if (token) {
    const url = process.env.PUBLIC_BASE_URL;
    if (!url?.startsWith("https://")) fail("With TUNNEL_TOKEN, also set PUBLIC_BASE_URL to the tunnel's hostname, e.g. https://desk.example.com");
    say(`${c.d}Starting your Cloudflare named tunnel for ${url}…${c.x}`);
    const proc = Bun.spawn([bin!, "tunnel", "--no-autoupdate", "run", "--token", token], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    children.push(proc);
    await watch(proc, /Registered tunnel connection|Connection [a-f0-9-]+ registered/i, 30_000, "cloudflared");
    return url!.replace(/\/+$/, "");
  }
  say(`${c.d}Starting a cloudflared quick tunnel to ${LOCAL}…${c.x}`);
  const proc = Bun.spawn([bin!, "tunnel", "--no-autoupdate", "--url", LOCAL], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  children.push(proc);
  return watch(proc, /https:\/\/[a-z0-9-]+\.trycloudflare\.com/, 45_000, "cloudflared");
}

async function startNgrok(): Promise<string> {
  const bin = which("ngrok");
  if (!bin)
    fail(
      `ngrok is not installed.\n  Install it (PowerShell):  winget install ngrok.ngrok\n  then:  ngrok config add-authtoken <token from dashboard.ngrok.com>`,
    );
  const domain = process.env.NGROK_DOMAIN?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  say(`${c.d}Starting ngrok${domain ? ` on ${domain}` : ""}…${c.x}`);
  const proc = Bun.spawn([bin!, "http", ...(domain ? [`--domain=${domain}`] : []), String(PORT), "--log=stdout"], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  children.push(proc);
  // ngrok logs "url=https://…" on start; its local API is the fallback.
  const fromLog = watch(proc, /https:\/\/[a-z0-9.-]+\.ngrok(-free)?\.(app|dev|io)/, 30_000, "ngrok").catch(() => "");
  for (let i = 0; i < 60; i++) {
    await Bun.sleep(500);
    try {
      const j: any = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: AbortSignal.timeout(800) }).then((r) => r.json());
      const t = j.tunnels?.find((x: any) => String(x.public_url).startsWith("https://"));
      if (t) return t.public_url.replace(/\/+$/, "");
    } catch {}
    if (proc.exitCode !== null) break;
  }
  const u = await fromLog;
  return u || fail("ngrok started but didn't report an address. Check that your authtoken is set: ngrok config add-authtoken <token>");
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

const useNgrok = args.has("--ngrok") || process.env.TUNNEL === "ngrok" || (!which("cloudflared") && !!which("ngrok") && !process.env.TUNNEL_TOKEN);
let publicUrl: string;
try {
  publicUrl = useNgrok ? await startNgrok() : await startCloudflared();
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}
say(`${c.g}✔${c.x} Public address: ${c.b}${publicUrl!}${c.x}`);

say(`${c.d}Starting Simu Desk with PUBLIC_BASE_URL=${publicUrl!}…${c.x}`);
const server = Bun.spawn([process.execPath, "src/server.ts"], {
  env: { ...process.env, PUBLIC_BASE_URL: publicUrl!, PORT: String(PORT), DASHBOARD_AUTH: "" },
  stdout: "inherit",
  stderr: "inherit",
  stdin: "ignore",
});
children.push(server);
server.exited.then((code) => fail(`The Simu Desk server stopped (exit ${code}). See the log above.`));

// Wait for the server locally, then prove the public address reaches it (DNS for a new quick tunnel can take a few seconds).
for (let i = 0; i < 60 && !(await portBusy()); i++) await Bun.sleep(250);
let reachable = false;
for (let i = 0; i < 15 && !reachable; i++) {
  try {
    const r = await fetch(`${publicUrl!}/health`, { signal: AbortSignal.timeout(4000) });
    reachable = r.ok && (await r.text()).includes("simu-desk");
  } catch {}
  if (!reachable) await Bun.sleep(1500);
}

const secret = process.env.WEBHOOK_SECRET ?? "";
const hook = (path: string) => `${publicUrl!}${path}${secret ? `?key=${encodeURIComponent(secret)}` : ""}`;
const ussd = process.env.AT_USSD_CODE || "*384*1234#";
const lines = [
  ["Dashboard", `${publicUrl!}/dashboard`, `sign in as "owner" with DASHBOARD_PASSWORD`],
  ["Voice callback URL", hook("/voice/africastalking"), "AT → Voice → Phone numbers → your number → Callback URL"],
  ["Voice events URL (optional)", hook("/voice-events"), "same screen → Events callback URL"],
  ["USSD callback URL", hook("/ussd"), `AT → USSD → Service codes → ${ussd}`],
  ["M-Pesa callback", hook("/payments/mpesa/callback"), "sent automatically with each deposit prompt, nothing to paste"],
];
say("");
say(reachable ? `${c.g}✔ Africa's Talking can reach Simu Desk through ${publicUrl!}${c.x}` : `${c.y}⚠ The address isn't answering from the internet yet. Wait a minute and open ${publicUrl!}/health in a browser.${c.x}`);
say(`\n${c.b}Paste these into Africa's Talking:${c.x}`);
for (const [label, url, where] of lines) say(`\n  ${c.b}${label}${c.x}\n  ${url}\n  ${c.d}${where}${c.x}`);
if (!secret) say(`\n${c.y}⚠ WEBHOOK_SECRET is empty, so anyone who finds this address can post to the callbacks. Set it in .env (any long random text) and restart.${c.x}`);
if (!process.env.DASHBOARD_PASSWORD || process.env.DASHBOARD_PASSWORD === "simu-desk")
  say(`${c.y}⚠ The dashboard is now on the internet with the default password. Set DASHBOARD_PASSWORD in .env and restart.${c.x}`);
if (!useNgrok && !process.env.TUNNEL_TOKEN)
  say(`\n${c.d}This quick-tunnel address changes every time you restart. For a fixed address use an ngrok static domain (NGROK_DOMAIN=… bun run tunnel --ngrok) or a Cloudflare named tunnel (TUNNEL_TOKEN + PUBLIC_BASE_URL).${c.x}`);
say(`${c.d}Realtime voice (SIP) needs no tunnel: the built-in SIP phone connects out to Africa's Talking itself.${c.x}`);
say(`\nPress Ctrl+C to stop the tunnel and the server.\n`);

try {
  if (!existsSync("data")) mkdirSync("data", { recursive: true });
  writeFileSync("data/public-urls.txt", lines.map(([l, u]) => `${l}: ${u}`).join("\n") + "\n");
  say(`${c.d}(Also saved to data/public-urls.txt)${c.x}\n`);
} catch {}

await new Promise(() => {});
