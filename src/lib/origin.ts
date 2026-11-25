// Working out which address the outside world uses to reach this server.
import { config } from "../config";

export const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?\/?$/i.test(u);

/** True when a request reached us through a tunnel or proxy (or any non-local Host), i.e. from the internet. */
export function fromInternet(c: any): boolean {
  if (c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for") || c.req.header("x-forwarded-host") || c.req.header("ngrok-trace-id")) return true;
  const host = (c.req.header("host") ?? "").toLowerCase();
  return !!host && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/.test(host);
}

/** The https://host the visitor used (tunnels terminate TLS, so assume https unless told otherwise). */
export function requestOrigin(c: any): string {
  const host = (c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "").split(",")[0]!.trim();
  const proto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  return `${proto}://${host}`;
}

/**
 * The base URL to SHOW in the dashboard (links to copy into Africa's Talking, calendar feeds).
 * Normally the server's own public URL. In the showcase, the server must keep calling its stand-ins on
 * localhost, so the public tunnel address is kept separately in config.advertisedBaseUrl.
 */
export function shownBaseUrl(c?: any): string {
  if (config.advertisedBaseUrl) return config.advertisedBaseUrl;
  if (c && isLocalUrl(config.publicBaseUrl) && fromInternet(c)) return requestOrigin(c);
  return config.publicBaseUrl;
}

/** Rewrites a URL built on the server's base URL to the shown base URL. */
export const shownUrl = (url: string, c?: any) => {
  const base = shownBaseUrl(c);
  return base === config.publicBaseUrl ? url : url.replace(config.publicBaseUrl, base);
};
