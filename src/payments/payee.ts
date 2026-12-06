// Who gets paid. Simu Desk never holds guests' money.
//
// Every deposit request names one of the lodge's OWN accounts as the payee: its M-Pesa till or paybill, its MTN MoMo
// or Airtel Money merchant account, or its own Paypack or IremboPay merchant account. The operator or gateway pays
// that account directly; nothing passes through an account belonging to LESOM or whoever runs this server. Running
// a pooled account and paying lodges out would make the server operator a payment service provider, which needs a
// licence (Central Bank of Kenya, National Bank of Rwanda…). So:
//
//  • Lodge payment accounts live under Connections (src/connections.ts), one set per lodge.
//  • The server's own M-Pesa keys (MPESA_* in .env) are a convenience for a self-run install where the server and
//    the lodge belong to the same business. They are only used for one lodge: the one named in MPESA_LODGE, or, if
//    that's empty, the only lodge on the server. On a server with several lodges they collect for nobody, and each
//    lodge connects its own M-Pesa. Demo mode moves no money, so it applies to every lodge.
//  • There are no server-wide keys for MTN MoMo, Airtel Money, Paypack or IremboPay at all.
//
// tests/payee.test.ts holds this in place.
import { config } from "../config";
import type { Property } from "../db";
import { properties } from "../repo";

/** The lodge the server's own M-Pesa keys collect for, or null when they collect for nobody. */
export function serverMpesaLodgeId(): number | null {
  const named = (process.env.MPESA_LODGE ?? "").trim();
  const all = properties.all();
  if (named) {
    const hit = all.find((p) => String(p.id) === named || p.slug === named);
    return hit?.id ?? null;
  }
  return all.length === 1 ? all[0]!.id : null;
}

/** May this lodge's deposits use the server's M-Pesa keys? Demo mode (no real money) always may. */
export function serverMpesaFor(p: Pick<Property, "id">): "demo" | "live" | null {
  if (config.mpesa.mode !== "daraja") return "demo";
  if (!config.mpesa.consumerKey || !config.mpesa.passkey) return null;
  return serverMpesaLodgeId() === p.id ? "live" : null;
}

/** Plain-words explanation for the operator pages. */
export function serverMpesaNote(): string {
  if (config.mpesa.mode !== "daraja") return "Demo mode: deposits are simulated and no money moves.";
  const id = serverMpesaLodgeId();
  const p = id ? properties.byId(id) : null;
  if (p) return `The server's M-Pesa keys collect deposits for ${p.name} only. Other lodges connect their own M-Pesa.`;
  return (process.env.MPESA_LODGE ?? "").trim()
    ? `MPESA_LODGE doesn't match any lodge, so the server's M-Pesa keys collect for nobody.`
    : "This server has several lodges, so its own M-Pesa keys collect for nobody: each lodge connects its own M-Pesa. Set MPESA_LODGE to use them for one lodge you own.";
}
