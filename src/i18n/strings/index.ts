// Every string of the lodge dashboard, alerts and USSD menu, in English, French, Swahili and Kinyarwanda.
// Rows are [English, French, Swahili, Kinyarwanda]; keep the four together when adding or changing one.
import { ALERTS } from "./alerts";
import { CONNECTIONS } from "./connections";
import { CORE } from "./core";
import { MORE } from "./more";
import { SETUP } from "./setup";
import { TODO } from "./todo";

export const ROWS: [string, string, string, string][] = [...CORE, ...SETUP, ...CONNECTIONS, ...MORE, ...ALERTS, ...TODO];

export function column(i: 1 | 2 | 3): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of ROWS) out[r[0]] = r[i];
  return out;
}
