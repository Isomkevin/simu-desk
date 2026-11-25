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

/** Reads a child's stdout+stderr line by line and resolves with the first regex match. */
function watch(proc: Bun.Subprocess<"ignore", "pipe", "pipe">, re: RegExp, timeoutMs: number, label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let done = false;
    const tail: string[] = [];
    const timer = setTimeout(() => !done && reject(new TunnelError(`${label} did not report a public address within ${timeoutMs / 1000}s.\n${tail.slice(-8).join("\n")}`)), timeoutMs);
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const dec = new TextDecoder();
      const reader = stream.getReader();
      let buf = "";
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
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
    proc.exited.then((code) => !done && reject(new TunnelError(`${label} stopped (exit ${code}).\n${tail.slice(-8).join("\n")}`)));
  });
}

async function cloudflared(port: number): Promise<Tunnel> {
  const bin = which("cloudflared");
  if (!bin) throw new TunnelError(`cloudflared is not installed.\n  ${INSTALL_HELP}`);
  const token = process.env.TUNNEL_TOKEN;
  if (token) {
    const url = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "");
    if (!url?.startsWith("https://")) throw new TunnelError("With TUNNEL_TOKEN, also set PUBLIC_BASE_URL to the tunnel's hostname, e.g. https://desk.example.com");
    const proc = Bun.spawn([bin, "tunnel", "--no-autoupdate", "run", "--token", token], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    try {
      await watch(proc, /Registered tunnel connection|Connection [a-f0-9-]+ registered/i, 30_000, "cloudflared");
    } catch (e) {
      proc.kill();
      throw e;
    }
    return { url, provider: "cloudflared", changesEachRun: false, stop: () => proc.kill() };
  }
  const proc = Bun.spawn([bin, "tunnel", "--no-autoupdate", "--url", `http://localhost:${port}`], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  try {
    const url = await watch(proc, /https:\/\/[a-z0-9-]+\.trycloudflare\.com/, 45_000, "cloudflared");
    return { url, provider: "cloudflared", changesEachRun: true, stop: () => proc.kill() };
  } catch (e) {
    proc.kill();
    throw e;
  }
}

async function ngrok(port: number): Promise<Tunnel> {
  const bin = which("ngrok");
  if (!bin) throw new TunnelError("ngrok is not installed.\n  Install it (PowerShell):  winget install ngrok.ngrok\n  then:  ngrok config add-authtoken <token from dashboard.ngrok.com>");
  const domain = process.env.NGROK_DOMAIN?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const proc = Bun.spawn([bin, "http", ...(domain ? [`--domain=${domain}`] : []), String(port), "--log=stdout"], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const fromLog = watch(proc, /https:\/\/[a-z0-9.-]+\.ngrok(-free)?\.(app|dev|io)/, 30_000, "ngrok").catch(() => "");
  for (let i = 0; i < 60; i++) {
    await Bun.sleep(500);
    try {
      const j: any = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: AbortSignal.timeout(800) }).then((r) => r.json());
      const t = j.tunnels?.find((x: any) => String(x.public_url).startsWith("https://"));
      if (t) return { url: String(t.public_url).replace(/\/+$/, ""), provider: "ngrok", changesEachRun: !domain, stop: () => proc.kill() };
    } catch {}
    if (proc.exitCode !== null) break;
  }
  const url = await fromLog;
  if (url) return { url, provider: "ngrok", changesEachRun: !domain, stop: () => proc.kill() };
  proc.kill();
  throw new TunnelError("ngrok started but didn't report an address. Check that your authtoken is set: ngrok config add-authtoken <token>");
}

/** Prefers cloudflared; uses ngrok with --ngrok / TUNNEL=ngrok, or when only ngrok is installed. */
export function wantsNgrok(args: string[]): boolean {
  return args.includes("--ngrok") || process.env.TUNNEL === "ngrok" || (!which("cloudflared") && !!which("ngrok") && !process.env.TUNNEL_TOKEN);
}

export function startTunnel(port: number, useNgrok: boolean): Promise<Tunnel> {
  return useNgrok ? ngrok(port) : cloudflared(port);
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
