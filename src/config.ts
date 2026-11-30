// Central configuration. Every value comes from the environment so the same
// image runs on a laptop, a VPS, or the Africa's Talking Marketplace.

const env = (key: string, fallback = ""): string => (process.env[key] ?? fallback).trim();
const flag = (key: string, fallback = false): boolean => {
  const v = env(key);
  if (!v) return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
};
const list = (key: string, fallback: string[]): string[] => {
  const v = env(key);
  return v ? v.split(",").map((x) => x.trim()).filter(Boolean) : fallback;
};
const num = (key: string, fallback: number): number => {
  const v = Number(env(key));
  return Number.isFinite(v) && env(key) !== "" ? v : fallback;
};

export const config = {
  port: num("PORT", 3000),
  /** Interface to listen on. 0.0.0.0 = all; set 127.0.0.1 when a reverse proxy (Caddy) on the same host fronts the app. */
  host: env("HOST") || "0.0.0.0",
  /** Public HTTPS base URL that Africa's Talking / SautiKit can reach, e.g. https://simu.example.com */
  publicBaseUrl: env("PUBLIC_BASE_URL", `http://localhost:${env("PORT", "3000")}`).replace(/\/+$/, ""),
  /** When PUBLIC_BASE_URL is not set (e.g. a Marketplace instance), learn it from the first public request. */
  publicBaseUrlAuto: !env("PUBLIC_BASE_URL"),
  /** Public address to show in the dashboard when the server itself must stay on localhost (showcase + tunnel). */
  advertisedBaseUrl: "",
  databasePath: env("DATABASE_PATH", "./data/simu-desk.sqlite"),
  /** Optional shared secret appended to webhook URLs as ?key=... and checked on every callback. */
  webhookSecret: env("WEBHOOK_SECRET"),
  dashboardPassword: env("DASHBOARD_PASSWORD", "simu-desk"),
  /** Operator admin panel (/admin, user "admin"). Empty = the panel is switched off. */
  adminPassword: env("ADMIN_PASSWORD", ""),
  timezone: env("TZ_PROPERTY", "Africa/Nairobi"),

  at: {
    username: env("AT_USERNAME", "sandbox"),
    apiKey: env("AT_API_KEY"),
    /** The Africa's Talking voice number mapped to this app, in +254... format. Used by the demo seed. */
    phoneNumber: env("AT_PHONE_NUMBER"),
    smsSenderId: env("AT_SMS_SENDER_ID"),
    ussdServiceCode: env("AT_USSD_CODE", "*384*1234#"),
    /** API hosts (override only for testing). */
    smsUrl: env("AT_SMS_URL"),
    voiceApiBase: env("AT_VOICE_API_BASE", "https://voice.africastalking.com"),
    userApiBase: env("AT_USER_API_BASE"),
    get sandbox() {
      return config.at.username === "sandbox";
    },
  },

  ai: {
    geminiApiKey: env("GEMINI_API_KEY"),
    /** More Gemini keys, comma-separated, used in order when one runs out (also addable in the admin panel). */
    geminiApiKeys: env("GEMINI_API_KEYS")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    /** Requests a day each env Gemini key is allowed (0 = unknown). Only used to warn "running low". */
    geminiDailyLimit: Number(env("GEMINI_DAILY_LIMIT", "0")) || 0,
    /** REST base URL (override only for testing). */
    apiBase: env("GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta"),
    /** Model that listens to the caller's recorded turn and decides what to say / which tool to call. */
    agentModel: env("GEMINI_AGENT_MODEL", "gemini-2.5-flash"),
    /** Cheap model for transcripts and call summaries. */
    utilityModel: env("GEMINI_UTILITY_MODEL", "gemini-2.5-flash-lite"),
    // Gemini 2.5 TTS and 2.5/3.1 Live previews were scheduled for shutdown on 17 Nov 2026 → 3.8 models by default.
    ttsModel: env("GEMINI_TTS_MODEL", "gemini-3.8-flash-tts"),
    ttsVoice: env("GEMINI_TTS_VOICE", "Kore"),
    liveModel: env("GEMINI_LIVE_MODEL", "gemini-3.8-live"),
    /** Tried in order when a model is unavailable (404 / not found / retired). */
    fallbacks: {
      agent: list("GEMINI_AGENT_FALLBACKS", ["gemini-3.8-flash", "gemini-3.5-flash-lite"]),
      utility: list("GEMINI_UTILITY_FALLBACKS", ["gemini-3.5-flash-lite", "gemini-3.8-flash"]),
      tts: list("GEMINI_TTS_FALLBACKS", ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]),
      live: list("GEMINI_LIVE_FALLBACKS", ["gemini-3.8-live", "gemini-3.1-flash-live-preview"]),
    },
    liveVoice: env("GEMINI_LIVE_VOICE", "Kore"),
  },

  voice: {
    /**
     * How the agent speaks on turn-based calls:
     *  - "gemini": natural Gemini TTS audio played with <Play> (Swahili + English)
     *  - "say": the voice provider's built-in <Say> (fastest, English only)
     */
    tts: env("VOICE_TTS", "gemini") as "gemini" | "say",
    sayVoice: env("VOICE_SAY_VOICE", "woman"),
    /** Seconds of silence that end a caller's turn. */
    turnSilenceSeconds: num("VOICE_TURN_SILENCE", 2),
    maxTurnSeconds: num("VOICE_MAX_TURN_SECONDS", 25),
    /**
     * Optional SIP address of a realtime agent (FreeSWITCH/Asterisk bridged to /realtime).
     * When set, inbound calls are dialled to it for full-duplex conversation; the turn-based
     * flow remains the automatic fallback.
     */
    sipAgent: env("VOICE_SIP_AGENT"),
  },

  /**
   * Built-in SIP phone for full-duplex AI calls. Use one of the SIP phones Africa's Talking allocated to you
   * (dashboard → Voice → SIP phones). SIP_USERNAME may be the full address, e.g. agent1.myapp@ke.sip.africastalking.com.
   */
  sip: (() => {
    const rawUser = env("SIP_USERNAME");
    const [user, domainFromUser] = rawUser.includes("@") ? rawUser.split("@") : [rawUser, ""];
    const domain = env("SIP_DOMAIN") || domainFromUser || "ke.sip.africastalking.com";
    return {
      username: user ?? "",
      password: env("SIP_PASSWORD"),
      domain,
      /** Registrar / outbound proxy host. Defaults to the domain. */
      proxy: env("SIP_PROXY") || domain,
      port: num("SIP_PORT", 5060),
      /** Local UDP port for SIP signalling (0 = random). */
      localPort: num("SIP_LOCAL_PORT", 0),
      /** Set on a server with a public IP; leave empty behind NAT (rport + STUN are used). */
      publicIp: env("SIP_PUBLIC_IP"),
      /**
       * UDP ports for call audio (RTP). 0/0 = any free port (fine behind NAT on a laptop).
       * On a server, set a fixed range (e.g. 40000–40100) and open exactly that range in the firewall.
       */
      rtpPortMin: num("SIP_RTP_PORT_MIN", 0),
      rtpPortMax: num("SIP_RTP_PORT_MAX", 0),
      stun: env("SIP_STUN", "stun.l.google.com:19302"),
      expires: num("SIP_EXPIRES", 300),
    };
  })(),

  /**
   * WhatsApp Business calling (Meta Cloud API over SIP). Each lodge connects its own WhatsApp number under
   * Connections; this is the one SIP-over-TLS listener Meta calls for all of them.
   */
  whatsapp: {
    /** TCP port for SIP over TLS. Meta's default is 5061. 0 turns WhatsApp calling off. */
    sipPort: num("WHATSAPP_SIP_PORT", 5061),
    /** Host name Meta dials; it must match the TLS certificate. Defaults to the PUBLIC_BASE_URL host. */
    sipHost: env("WHATSAPP_SIP_HOST"),
    /** Certificate chain and key (PEM) for sipHost. Defaults to <data folder>/tls/{cert,key}.pem (see deploy/). */
    tlsCert: env("WHATSAPP_TLS_CERT"),
    tlsKey: env("WHATSAPP_TLS_KEY"),
    graphBase: env("WHATSAPP_GRAPH_BASE", "https://graph.facebook.com/v24.0").replace(/\/+$/, ""),
  },

  sautikit: {
    enabled: flag("SAUTIKIT_ENABLED"),
    apiKey: env("SAUTIKIT_API_KEY"),
    /** "turn" = same AT-style XML Record/Play flow (default, known-good); "stream" = full-duplex AI via the Stream action. */
    mode: env("SAUTIKIT_MODE", "turn") as "stream" | "turn",
    streamSampleRate: num("SAUTIKIT_STREAM_RATE", 16000),
  },

  mpesa: {
    /** "daraja" sends real STK pushes; "demo" marks deposits as paid after a short delay. */
    mode: env("MPESA_MODE", "demo") as "daraja" | "demo",
    environment: env("MPESA_ENV", "sandbox") as "sandbox" | "production",
    consumerKey: env("MPESA_CONSUMER_KEY"),
    consumerSecret: env("MPESA_CONSUMER_SECRET"),
    shortcode: env("MPESA_SHORTCODE", "174379"),
    passkey: env("MPESA_PASSKEY"),
    get baseUrl() {
      return config.mpesa.environment === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";
    },
  },

  callbacks: {
    /** Seconds to wait before ringing back a missed caller (they often call again themselves). */
    delaySeconds: num("CALLBACK_DELAY_SECONDS", 45),
    /** At most one ring-back per guest in this window. */
    windowMinutes: num("CALLBACK_WINDOW_MINUTES", 120),
  },

  calendar: {
    /** Minutes between downloads of imported calendars (Booking.com, Airbnb…). 0 turns automatic sync off. */
    syncMinutes: num("CALENDAR_SYNC_MINUTES", 10),
  },

  /** Minutes a booking is held while the guest confirms and pays the deposit. */
  holdMinutes: num("BOOKING_HOLD_MINUTES", 20),
};

export type Config = typeof config;

/** Builds an absolute webhook URL, carrying the shared secret when one is configured. */
export function webhookUrl(path: string, params: Record<string, string> = {}): string {
  const url = new URL(path, config.publicBaseUrl + "/");
  if (config.webhookSecret) url.searchParams.set("key", config.webhookSecret);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}
