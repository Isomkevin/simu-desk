// Shared status of the WhatsApp SIP-over-TLS listener (read by the Connections page and the Graph helper).
export interface WhatsappSipStatus {
  listening: boolean;
  host: string;
  port: number;
  /** Where the certificate came from, and when it expires. */
  certFile: string;
  certExpires: string | null;
  lastError: string;
  activeCalls: number;
  lastCallAt: string | null;
}

const status: WhatsappSipStatus = { listening: false, host: "", port: 0, certFile: "", certExpires: null, lastError: "", activeCalls: 0, lastCallAt: null };

export const whatsappSipStatus = (): WhatsappSipStatus => ({ ...status });
export const updateWhatsappSipStatus = (patch: Partial<WhatsappSipStatus>) => Object.assign(status, patch);
