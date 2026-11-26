// Shared by `bun run tunnel` and `bun run showcase --tunnel`: open a public https:// address to a local port
// with cloudflared (quick tunnel, or a named tunnel with TUNNEL_TOKEN) or ngrok (NGROK_DOMAIN for a fixed address).

export class TunnelError extends Error {}

export interface Tunnel {
  url: string;
  provider: "cloudflared" | "ngrok";
  /** True for a cloudflared quick tunnel: the address changes on every restart. */
  changesEachRun: boolean;
  stop: () => void;
}

export const which = (cmd: string) => Bun.which(cmd) ?? Bun.which(`${cmd}.exe`);

export const INSTALL_HELP =
  "Install cloudflared once (PowerShell):  winget install --id Cloudflare.cloudflared\n" +
  "  then close and reopen the window and run this again.\n" +
  "  Or use ngrok:  winget install ngrok.ngrok  →  ngrok config add-authtoken <token>  →  add --ngrok";

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Starts a tool with its output going to log files (never a pipe into this process: on Windows, reading a
 * chatty child's pipes can starve the event loop of a process that also serves stand-ins, like the showcase),
 * then polls the files for the first line matching `re`.
 */
function launch(cmd: string[], logDir: string, name: string) {
  mkdirSync(logDir, { recursive: true });
  const out = join(logDir, `${name}.out.log`);
  const err = join(logDir, `${name}.err.log`);
  rmSync(out, { force: true });
  rmSync(err, { force: true });
  const proc = Bun.spawn(cmd, { stdout: Bun.file(out), stderr: Bun.file(err), stdin: "ignore" });
  const text = () => {
    let t = "";
    for (const f of [out, err])
      try {
        t += readFileSync(f, "utf8") + "\n";
      } catch {}
    return t;
  };
  return { proc, text };
}

async function waitFor(l: ReturnType<typeof launch>, re: RegExp, timeoutMs: number, label: string): Promise<string> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const m = re.exec(l.text());
    if (m) return m[0];
    if (l.proc.exitCode !== null) throw new TunnelError(`${label} stopped (exit ${l.proc.exitCode}).\n${l.text().trim().split("\n").slice(-8).join("\n")}`);
    await Bun.sleep(300);
  }
  throw new TunnelError(`${label} did not report a public address within ${timeoutMs / 1000}s.\n${l.text().trim().split("\n").slice(-8).join("\n")}`);
}

async function cloudflared(port: number, logDir: string): Promise<Tunnel> {
  const bin = which("cloudflared");
  if (!bin) throw new TunnelError(`cloudflared is not installed.\n  ${INSTALL_HELP}`);
  const token = process.env.TUNNEL_TOKEN;
  if (token) {
    const url = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "");
    if (!url?.startsWith("https://")) throw new TunnelError("With TUNNEL_TOKEN, also set PUBLIC_BASE_URL to the tunnel's hostname, e.g. https://desk.example.com");
    const l = launch([bin, "tunnel", "--no-autoupdate", "run", "--token", token], logDir, "cloudflared");
    try {
      await waitFor(l, /Registered tunnel connection|Connection [a-f0-9-]+ registered/i, 30_000, "cloudflared");
    } catch (e) {
      l.proc.kill();
      throw e;
    }
    return { url, provider: "cloudflared", changesEachRun: false, stop: () => l.proc.kill() };
  }
  const l = launch([bin, "tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], logDir, "cloudflared");
  try {
    const url = await waitFor(l, /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/, 45_000, "cloudflared");
    return { url, provider: "cloudflared", changesEachRun: true, stop: () => l.proc.kill() };
  } catch (e) {
    l.proc.kill();
    throw e;
  }
}

const ngrokMajor = (bin: string): number => {
  try {
    const r = Bun.spawnSync([bin, "version"], { stdout: "pipe", stderr: "pipe" });
    return Number(/version\s+(\d+)/i.exec(r.stdout.toString() + r.stderr.toString())?.[1] ?? 0);
  } catch {
    return 0;
  }
};

/**
 * Finds ngrok v3 (needed for --domain and the v3 config that `ngrok config add-authtoken` writes).
 * Order: NGROK_PATH, the copy winget installs (often shadowed on PATH by an older v2), then PATH.
 */
export function findNgrok(): { bin: string | null; version: number; olderOnPath?: string } {
  const candidates: string[] = [];
  if (process.env.NGROK_PATH) candidates.push(process.env.NGROK_PATH);
  const local = process.env.LOCALAPPDATA;
  if (local) {
    const pk = join(local, "Microsoft", "WinGet", "Packages");
    try {
      for (const d of readdirSync(pk)) if (/^ngrok\.ngrok_/i.test(d)) candidates.push(join(pk, d, "ngrok.exe"));
    } catch {}
    candidates.push(join(local, "Microsoft", "WinGet", "Links", "ngrok.exe"));
  }
  const onPath = which("ngrok");
  if (onPath) candidates.push(onPath);
  let older: string | undefined;
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    const v = ngrokMajor(c);
    if (v >= 3) return { bin: c, version: v, olderOnPath: older };
    older ??= c;
  }
  return { bin: older ?? null, version: older ? ngrokMajor(older) : 0 };
}

/**
 * ngrok's own config may be in a newer format than the installed ngrok reads ("unknown version '3'"), e.g. when
 * `ngrok config add-authtoken` ran with a newer copy. We give ngrok a small version-2 config of our own with the
 * same authtoken (from NGROK_AUTHTOKEN or ngrok's default config), which every ngrok v3 understands.
 */
function ngrokConfig(logDir: string): string | null {
  let token = process.env.NGROK_AUTHTOKEN?.trim() ?? "";
  if (!token) {
    const home = process.env.USERPROFILE || process.env.HOME || "";
    const paths = [
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "ngrok", "ngrok.yml"),
      home && join(home, "AppData", "Local", "ngrok", "ngrok.yml"),
      home && join(home, ".config", "ngrok", "ngrok.yml"),
      home && join(home, "Library", "Application Support", "ngrok", "ngrok.yml"),
      home && join(home, ".ngrok2", "ngrok.yml"),
    ].filter(Boolean) as string[];
    for (const p of paths) {
      try {
        const m = /^\s*authtoken:\s*["']?([A-Za-z0-9_\-]+)["']?\s*$/m.exec(readFileSync(p, "utf8"));
        if (m) {
          token = m[1]!;
          break;
        }
      } catch {}
    }
  }
  if (!token) return null;
  mkdirSync(logDir, { recursive: true });
  const file = join(logDir, "ngrok-simu-desk.yml");
  writeFileSync(file, `version: "2"\nauthtoken: ${token}\n`);
  return file;
}

async function ngrok(port: number, logDir: string): Promise<Tunnel> {
  const found = findNgrok();
  const bin = found.bin;
  if (!bin) throw new TunnelError("ngrok is not installed.\n  Install it (PowerShell):  winget install ngrok.ngrok\n  then:  ngrok config add-authtoken <token from dashboard.ngrok.com>");
  if (found.version && found.version < 3)
    throw new TunnelError(
      `The ngrok at ${bin} is version ${found.version}; Simu Desk needs version 3.\n  Install it (PowerShell):  winget install ngrok.ngrok   or set NGROK_PATH in .env to the newer ngrok.exe.\n  Then:  ngrok config add-authtoken <token>`,
    );
  const domain = process.env.NGROK_DOMAIN?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const cfg = ngrokConfig(logDir);
  if (!cfg) throw new TunnelError("ngrok has no authtoken yet. Run once in PowerShell:  ngrok config add-authtoken <token from dashboard.ngrok.com>\n  (or put NGROK_AUTHTOKEN=<token> in .env)");
  const l = launch([bin, "http", ...(domain ? [`--domain=${domain}`] : []), `127.0.0.1:${port}`, "--log=stdout", `--config=${cfg}`], logDir, "ngrok");
  const proc = l.proc;
  for (let i = 0; i < 60; i++) {
    const m = /https:\/\/[a-z0-9.-]+\.ngrok(-free)?\.(app|dev|io)/.exec(l.text());
    if (m) return { url: m[0], provider: "ngrok", changesEachRun: !domain, stop: () => proc.kill() };
    await Bun.sleep(500);
    try {
      const j: any = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: AbortSignal.timeout(800) }).then((r) => r.json());
      const t = j.tunnels?.find((x: any) => String(x.public_url).startsWith("https://"));
      if (t) return { url: String(t.public_url).replace(/\/+$/, ""), provider: "ngrok", changesEachRun: !domain, stop: () => proc.kill() };
    } catch {}
    if (proc.exitCode !== null) break;
  }
  proc.kill();
  const log = l.text();
  if (/too old|ERR_NGROK_121/i.test(log))
    throw new TunnelError(
      `Your ngrok (${/agent version \\?"([\d.]+)/.exec(log)?.[1] ?? "installed copy"}) is too old for your ngrok account.\n  Update it in PowerShell:  ngrok update   (or: winget upgrade ngrok.ngrok)\n  Meanwhile use cloudflared: double-click tunnel-cloudflare.cmd`,
    );
  if (/authentication failed|ERR_NGROK_10[57]|authtoken/i.test(log))
    throw new TunnelError("ngrok rejected your authtoken. Run in PowerShell:  ngrok config add-authtoken <token from dashboard.ngrok.com>");
  throw new TunnelError(`ngrok started but didn't report an address. Its log is in ${join(logDir, "ngrok.err.log")}.\n${log.trim().split("\n").filter((x) => /err|eror|crit/i.test(x)).slice(-3).join("\n")}`);
}

/**
 * Uses ngrok with --ngrok, TUNNEL=ngrok, or NGROK_DOMAIN set in .env (your fixed address), or when only ngrok is
 * installed. Otherwise cloudflared. --cloudflared forces cloudflared.
 */
export function wantsNgrok(args: string[]): boolean {
  if (args.includes("--cloudflared") || process.env.TUNNEL === "cloudflared" || process.env.TUNNEL_TOKEN) return false;
  return args.includes("--ngrok") || process.env.TUNNEL === "ngrok" || !!process.env.NGROK_DOMAIN || (!which("cloudflared") && !!findNgrok().bin);
}

/** `logDir` receives the tool's own log (useful when something goes wrong). */
export function startTunnel(port: number, useNgrok: boolean, logDir = "data"): Promise<Tunnel> {
  return useNgrok ? ngrok(port, logDir) : cloudflared(port, logDir);
}

/** Polls <url>/health from the internet side until Simu Desk answers (a new quick tunnel's DNS can take a few seconds). */
export async function reachable(url: string, tries = 15): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
      if (r.ok && (await r.text()).includes("simu-desk")) return true;
    } catch {}
    await Bun.sleep(1500);
  }
  return false;
}
