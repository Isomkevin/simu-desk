// Run the operator console: bun console/server.ts   (PORT, default 3100; CONSOLE_DATABASE_PATH)
import { openConsoleDb } from "./db";
import { adminCount } from "./auth";
import { consoleApp, setupToken } from "./app";

openConsoleDb();
const port = Number(process.env.PORT ?? 3100);
Bun.serve({ port, hostname: process.env.HOST ?? "0.0.0.0", fetch: (req, srv) => consoleApp.fetch(req, { ip: srv.requestIP(req)?.address ?? "" }) });
console.log(`Simu Desk console on :${port}`);
if (adminCount() === 0) console.log(`First run: open /setup and use this setup token: ${setupToken()}`);
