// Tool API: Simu Desk's booking tools over plain HTTPS, for any voice platform that calls tools by webhook
// (Retell, Bland, a custom agent…). Same booking engine and rules as the phone receptionist.
//
//   GET  /api/tools/<lodge>/openapi.json                       → OpenAPI 3.1 description (no key needed)
//   POST /api/tools/<lodge>/<tool>   Authorization: Bearer <key>  { "args": {...}, "call_id": "...", "caller": "+2547…" }
//
// The key is per lodge and shown on the Connections page. A call_id groups tool calls into one call record.
import { deriveToken } from "../../lib/secrets";
import { executeTool, toolDeclarations, type AgentContext } from "../../ai/tools";
import { calls, properties } from "../../repo";
import { config } from "../../config";
import { normalizePhone } from "../../lib/util";
import { toJsonSchema } from "../engines/types";
import type { Property } from "../../db";

export const toolApiKey = (p: Property) => `sdt_${deriveToken(`tool-api:${p.id}:${p.slug}`)}`;

export function toolApiAuth(slug: string, bearer: string): Property | null {
  const p = properties.bySlug(slug);
  if (!p) return null;
  const given = bearer.replace(/^Bearer\s+/i, "").trim();
  return given && given === toolApiKey(p) ? p : null;
}

const contexts = new Map<string, AgentContext>(); // call_id → context (keeps a pending hold between calls)

export async function runToolApi(p: Property, name: string, body: any) {
  if (!toolDeclarations("realtime").some((t) => t.name === name)) return { status: 404, json: { error: `Unknown tool ${name}`, code: "unknown_tool" } };
  const callId = String(body?.call_id ?? "").slice(0, 80) || `api-${Date.now()}`;
  const sessionId = `api-${p.id}-${callId}`;
  let ctx = contexts.get(sessionId);
  if (!ctx) {
    const caller = normalizePhone(String(body?.caller ?? ""));
    calls.start(sessionId, p.id, caller, "tool-api", "handoff-api");
    ctx = { property: p, sessionId, callerPhone: caller, channel: "realtime" };
    contexts.set(sessionId, ctx);
    while (contexts.size > 500) contexts.delete(contexts.keys().next().value!);
  }
  ctx.action = undefined;
  const result = await executeTool(name, (body?.args ?? body?.arguments ?? {}) as Record<string, any>, ctx);
  calls.appendLine(sessionId, "system", `${name}: ${JSON.stringify(result).slice(0, 300)}`);
  const action = ctx.action as AgentContext["action"];
  return { status: 200, json: { ...result, ...(action ? { next_action: action.type } : {}) } };
}

export function openApiFor(p: Property) {
  const paths: Record<string, unknown> = {};
  for (const t of toolDeclarations("realtime")) {
    paths[`/api/tools/${p.slug}/${t.name}`] = {
      post: {
        operationId: t.name,
        summary: t.description,
        security: [{ bearer: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  args: toJsonSchema(t.parameters as any),
                  call_id: { type: "string", description: "Your platform's call id; groups tool calls into one call record." },
                  caller: { type: "string", description: "The guest's phone number, E.164." },
                },
                required: ["args"],
              },
            },
          },
        },
        responses: { "200": { description: "Tool result. Errors come back as {error, code}." }, "401": { description: "Missing or wrong key" } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: `Simu Desk tools – ${p.name}`, version: "1.0.0", description: "Booking tools for a voice agent answering this lodge's phone." },
    servers: [{ url: config.publicBaseUrl }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
