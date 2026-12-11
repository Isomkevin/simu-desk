// One OpenUI screen, drawn while the model is still writing it.
// A first screen streams as a full program. Later updates are edit-mode patches: each finished statement is
// merged into the screen on display, so the screen changes piece by piece instead of being redrawn.
import { useMemo, useRef } from "react";
import { Renderer, mergeStatements, type ActionEvent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui";
import type { ScreenStream } from "./call";

const stripFences = (t: string) => t.replace(/^\s*```[a-z-]*\s*\n?/i, "").replace(/\n?```\s*$/i, "");

function programOf(s: ScreenStream): { text: string; partial: boolean } {
  if (!s.streaming) return { text: s.program, partial: false };
  const raw = stripFences(s.raw);
  if (!s.base) return { text: raw, partial: true };
  const cut = raw.lastIndexOf("\n");
  const complete = cut >= 0 ? raw.slice(0, cut + 1) : "";
  if (!complete.trim()) return { text: s.base, partial: false };
  try {
    return { text: mergeStatements(s.base, complete), partial: false };
  } catch {
    return { text: s.base, partial: false };
  }
}

export function Screen({ stream, onAction, empty }: { stream: ScreenStream; onAction: (text: string, form?: Record<string, unknown>) => void; empty: React.ReactNode }) {
  const { text, partial } = useMemo(() => programOf(stream), [stream]);
  // While a patch streams, keep showing the last good program if a merge produced nothing.
  const last = useRef("");
  if (text.trim()) last.current = text;
  const shown = text.trim() ? text : last.current;
  if (!shown.trim()) return <>{empty}</>;
  return (
    <div className={`oui-screen${stream.streaming ? " is-streaming" : ""}`}>
      <Renderer
        response={shown}
        library={openuiLibrary}
        isStreaming={partial}
        onAction={(e: ActionEvent) => {
          if (e.type === "open_url") {
            const url = String((e.params as any)?.url ?? "");
            if (/^https?:\/\//.test(url)) window.open(url, "_blank", "noopener");
            return;
          }
          const label = e.humanFriendlyMessage || String((e.params as any)?.message ?? (e.params as any)?.text ?? "");
          onAction(label, e.formState);
        }}
      />
    </div>
  );
}
