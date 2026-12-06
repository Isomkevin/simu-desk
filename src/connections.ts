// A lodge's own accounts with outside services, set up under Connections: WhatsApp calling (Meta Cloud API),
// M-Pesa (Daraja), MTN MoMo and Airtel Money collections, and the Paypack and IremboPay payment gateways.
// Every payment account here belongs to the lodge: guests' money goes straight to it, never through Simu Desk
// (see src/payments/payee.ts). Plain settings are stored as JSON; secrets (tokens, keys, the SIP
// password) are encrypted with the server's SECRET_KEY and only decrypted when a request is made.
import { db, nowIso } from "./db";
import { decryptSecret, encryptSecret, maskSecret } from "./lib/secrets";

export type ConnectionKind = "whatsapp" | "mpesa" | "mtn_momo" | "airtel_money" | "paypack" | "irembopay";
export type ConnectionStatus = "saved" | "ok" | "error";

export interface FieldSpec {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: [string, string][];
}

export const SPECS: Record<ConnectionKind, { name: string; fields: FieldSpec[] }> = {
  whatsapp: {
    name: "WhatsApp calls",
    fields: [
      { key: "number", label: "WhatsApp business number", required: true, placeholder: "+250788123456", help: "The number guests call on WhatsApp. It must be on Meta's Cloud API, not the WhatsApp Business app." },
      { key: "phoneNumberId", label: "Phone number ID", required: true, placeholder: "1234567890123456", help: "Meta Business Suite → WhatsApp Manager → Phone numbers, or the app's API Setup page." },
      { key: "accessToken", label: "Access token", secret: true, required: true, placeholder: "EAAG…", help: "A permanent System User token with whatsapp_business_messaging and whatsapp_business_management." },
      {
        key: "appSecret",
        label: "App secret (optional)",
        secret: true,
        help: "Your Meta app's secret (App settings → Basic). With it and the webhook below, guests can resend a deposit request or pay from another number with buttons in WhatsApp.",
      },
    ],
  },
  mpesa: {
    name: "M-Pesa",
    fields: [
      { key: "environment", label: "Account", options: [["sandbox", "Sandbox (testing)"], ["production", "Live"]] },
      { key: "type", label: "Account type", options: [["till", "Till number (Buy Goods)"], ["paybill", "Paybill"]] },
      { key: "shortcode", label: "Business short code", required: true, placeholder: "174379", help: "For a till: the store number (head office) Safaricom gave you. For a paybill: the paybill number." },
      { key: "till", label: "Till number (Buy Goods only)", placeholder: "5123456", help: "The till guests pay into. Leave empty for a paybill." },
      { key: "consumerKey", label: "Consumer key", secret: true, required: true, help: "From your app on developer.safaricom.co.ke (Lipa na M-Pesa Online)." },
      { key: "consumerSecret", label: "Consumer secret", secret: true, required: true },
      { key: "passkey", label: "Lipa na M-Pesa passkey", secret: true, required: true, help: "Safaricom emails it when your short code goes live. The sandbox passkey is on the Daraja test credentials page." },
    ],
  },
  mtn_momo: {
    name: "MTN MoMo",
    fields: [
      { key: "environment", label: "Account", options: [["sandbox", "Sandbox (testing)"], ["production", "Live"]] },
      { key: "targetEnvironment", label: "Country code from MTN", placeholder: "mtnrwanda", help: "\"mtnrwanda\" in Rwanda, \"mtnuganda\" in Uganda. Leave empty in the sandbox." },
      { key: "currency", label: "Currency", placeholder: "RWF", help: "The sandbox only accepts EUR." },
      { key: "apiUser", label: "API user", required: true, placeholder: "UUID from MTN", help: "From the MoMo partner portal (live) or created in the sandbox." },
      { key: "apiKey", label: "API key", secret: true, required: true },
      { key: "subscriptionKey", label: "Collections subscription key", secret: true, required: true, help: "The Collection product's primary key (Ocp-Apim-Subscription-Key)." },
      { key: "baseUrl", label: "API address (optional)", placeholder: "https://proxy.momoapi.mtn.co.rw", help: "Leave empty for the usual address." },
    ],
  },
  airtel_money: {
    name: "Airtel Money",
    fields: [
      { key: "environment", label: "Account", options: [["uat", "Test (UAT)"], ["production", "Live"]] },
      { key: "country", label: "Country", placeholder: "RW" },
      { key: "currency", label: "Currency", placeholder: "RWF" },
      { key: "clientId", label: "Client ID", required: true, help: "From your app on developers.airtel.africa." },
      { key: "clientSecret", label: "Client secret", secret: true, required: true },
      { key: "baseUrl", label: "API address (optional)", placeholder: "https://openapi.airtel.africa", help: "Leave empty for the usual address." },
    ],
  },
  paypack: {
    name: "Paypack",
    fields: [
      { key: "clientId", label: "Application ID (client ID)", required: true, help: "Paypack dashboard → Applications. Create one for Simu Desk." },
      { key: "clientSecret", label: "Application secret", secret: true, required: true },
      { key: "mode", label: "Mode", options: [["production", "Live"], ["development", "Development (testing)"]], help: "Must match the mode of the webhook you add in Paypack." },
      { key: "webhookSecret", label: "Webhook secret (optional)", secret: true, help: "Shown under your webhook's address in Paypack. Simu Desk checks every payment with Paypack itself either way." },
    ],
  },
  irembopay: {
    name: "IremboPay",
    fields: [
      { key: "environment", label: "Account", options: [["sandbox", "Sandbox (testing)"], ["production", "Live"]] },
      { key: "accountIdentifier", label: "Payment account identifier", required: true, placeholder: "PI-…", help: "IremboPay portal → Payment accounts. The account sets the currency (RWF, USD, EUR or GBP)." },
      { key: "productCode", label: "Product code for deposits", required: true, placeholder: "PC-…", help: "Create a product called \"Booking deposit\" in the IremboPay portal and paste its code." },
      { key: "secretKey", label: "Secret key", secret: true, required: true, help: "IremboPay portal → Settings → API keys." },
    ],
  },
};

interface Row {
  id: number;
  property_id: number;
  kind: ConnectionKind;
  settings: string;
  secrets: string;
  status: ConnectionStatus;
  last_error: string;
  checked_at: string | null;
  updated_at: string;
}

export interface Connection {
  id: number;
  propertyId: number;
  kind: ConnectionKind;
  settings: Record<string, string>;
  status: ConnectionStatus;
  lastError: string;
  checkedAt: string | null;
}

export interface ConnectionWithSecrets extends Connection {
  secrets: Record<string, string>;
}

const view = (r: Row): Connection => ({
  id: r.id,
  propertyId: r.property_id,
  kind: r.kind,
  settings: safeJson(r.settings),
  status: r.status,
  lastError: r.last_error,
  checkedAt: r.checked_at,
});

function safeJson(s: string): Record<string, string> {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return {};
  }
}

export const connections = {
  get(propertyId: number, kind: ConnectionKind): Connection | null {
    const r = db.query<Row, [number, string]>("SELECT * FROM lodge_connections WHERE property_id = ? AND kind = ?").get(propertyId, kind);
    return r ? view(r) : null;
  },

  /** Usable: saved and not known to be broken. */
  active(propertyId: number, kind: ConnectionKind): boolean {
    const c = connections.get(propertyId, kind);
    return !!c && c.status !== "error";
  },

  /** Connected and checked: the last connect or test succeeded. */
  ready(propertyId: number, kind: ConnectionKind): boolean {
    return connections.get(propertyId, kind)?.status === "ok";
  },

  async withSecrets(propertyId: number, kind: ConnectionKind): Promise<ConnectionWithSecrets | null> {
    const r = db.query<Row, [number, string]>("SELECT * FROM lodge_connections WHERE property_id = ? AND kind = ?").get(propertyId, kind);
    if (!r) return null;
    return { ...view(r), secrets: r.secrets ? safeJson(await decryptSecret(r.secrets)) : {} };
  },

  /** Secret hints for the form ("EAAG••••3f9a"), never the secrets themselves. */
  async hints(propertyId: number, kind: ConnectionKind): Promise<Record<string, string>> {
    const c = await connections.withSecrets(propertyId, kind);
    return Object.fromEntries(Object.entries(c?.secrets ?? {}).filter(([, v]) => v).map(([k, v]) => [k, maskSecret(v)]));
  },

  /** Save plain settings and any secrets given (blank secret fields keep the stored value). */
  async save(propertyId: number, kind: ConnectionKind, settings: Record<string, string>, secrets: Record<string, string>) {
    const before = await connections.withSecrets(propertyId, kind);
    const mergedSecrets = { ...(before?.secrets ?? {}) };
    for (const [k, v] of Object.entries(secrets)) if (v) mergedSecrets[k] = v;
    const mergedSettings = { ...(before?.settings ?? {}), ...settings };
    db.query(
      `INSERT INTO lodge_connections (property_id, kind, settings, secrets, status, last_error, updated_at) VALUES (?, ?, ?, ?, 'saved', '', ?)
       ON CONFLICT(property_id, kind) DO UPDATE SET settings = excluded.settings, secrets = excluded.secrets, status = 'saved', last_error = '', updated_at = excluded.updated_at`,
    ).run(propertyId, kind, JSON.stringify(mergedSettings), await encryptSecret(JSON.stringify(mergedSecrets)), nowIso());
  },

  async setSecret(propertyId: number, kind: ConnectionKind, key: string, value: string) {
    const c = await connections.withSecrets(propertyId, kind);
    if (!c) return;
    const s = { ...c.secrets, [key]: value };
    db.query("UPDATE lodge_connections SET secrets = ? WHERE id = ?").run(await encryptSecret(JSON.stringify(s)), c.id);
  },

  setSetting(propertyId: number, kind: ConnectionKind, key: string, value: string) {
    const c = connections.get(propertyId, kind);
    if (!c) return;
    db.query("UPDATE lodge_connections SET settings = ? WHERE id = ?").run(JSON.stringify({ ...c.settings, [key]: value }), c.id);
  },

  setStatus(propertyId: number, kind: ConnectionKind, status: ConnectionStatus, error = "") {
    db.query("UPDATE lodge_connections SET status = ?, last_error = ?, checked_at = ? WHERE property_id = ? AND kind = ?").run(status, error.slice(0, 300), nowIso(), propertyId, kind);
  },

  remove(propertyId: number, kind: ConnectionKind) {
    db.query("DELETE FROM lodge_connections WHERE property_id = ? AND kind = ?").run(propertyId, kind);
  },

  all(kind: ConnectionKind): Connection[] {
    return db.query<Row, [string]>("SELECT * FROM lodge_connections WHERE kind = ?").all(kind).map(view);
  },
};
