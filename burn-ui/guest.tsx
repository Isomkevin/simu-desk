// The guest screen on a real caller's own phone. The lodge texts the link during the call (/s/:token); the screen
// redraws as the call goes on, and every tap goes back to the receptionist, who answers out loud.
import "@openuidev/react-ui/styles/index.css";
import "./guest.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, createTheme } from "@openuidev/react-ui";
import type { ScreenStream } from "./call";
import { Screen } from "./Screen";

const boot = (window as any).__GUEST__ as { token: string; lodge: string; location: string };
const theme = createTheme({ interactiveAccentDefault: "#0E5A43", textNeutralPrimary: "#14211C" });
const empty = (): ScreenStream => ({ v: 0, base: "", raw: "", program: "", streaming: false });

interface State {
  status: string;
  screen: ScreenStream;
  deposit: { state: string; app: string } | null;
  sent: string;
  /** Why the last tap wasn't sent (the call ended) */
  refused?: string;
  offline: boolean;
}

function useGuest(): [State, (text: string, form?: Record<string, unknown>) => void] {
  const [s, setS] = useState<State>({ status: "connecting", screen: empty(), deposit: null, sent: "", offline: false });
  useEffect(() => {
    const es = new EventSource(`/s/${boot.token}/events`);
    es.onopen = () => setS((x) => ({ ...x, offline: false }));
    es.onerror = () => setS((x) => ({ ...x, offline: true }));
    es.onmessage = (e) => {
      const m = JSON.parse(e.data);
      setS((x) => {
        switch (m.type) {
          case "snapshot":
            return { ...x, status: m.status, screen: { ...empty(), program: m.guest || "" }, deposit: m.deposit ? { state: m.deposit.state, app: m.deposit.app } : null };
          case "status":
            return { ...x, status: m.status };
          case "deposit-prompt":
            return { ...x, deposit: { state: "asked", app: m.app } };
          case "payment":
            return { ...x, deposit: x.deposit ? { ...x.deposit, state: m.status === "paid" ? "paid" : "failed" } : { state: m.status === "paid" ? "paid" : "failed", app: "" } };
          case "screen-start":
            return { ...x, screen: { ...x.screen, v: m.v, base: m.base, raw: "", streaming: true, error: undefined } };
          case "screen-chunk":
            return x.screen.v === m.v ? { ...x, screen: { ...x.screen, raw: x.screen.raw + m.text } } : x;
          case "screen-end":
            return x.screen.v === m.v ? { ...x, screen: { ...x.screen, program: m.program, streaming: false } } : x;
          default:
            return x;
        }
      });
    };
    return () => es.close();
  }, []);
  const act = (text: string, form?: Record<string, unknown>) => {
    setS((x) => ({ ...x, sent: text, refused: "" }));
    void fetch(`/s/${boot.token}/action`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, form }) })
      .then(async (r) => {
        if (r.ok) return;
        // The call is over (or the link expired): nobody would act on the tap, so say so instead of "sent"
        const j = (await r.json().catch(() => ({}))) as { phone?: string; queued?: boolean; owner?: string; lodge?: string };
        setS((x) => ({
          ...x,
          sent: "",
          refused: j.queued
            ? `The call has ended, so we've passed "${text}" to ${j.owner || j.lodge || "the lodge"}, who will get back to you.${j.phone ? ` You can also call us on ${j.phone}.` : ""}`
            : j.phone
              ? `The call has ended, so this can't be done here. Call us on ${j.phone} and we'll help.`
              : "The call has ended, so this can't be done here. Please call us back.",
        }));
      })
      .catch(() => setS((x) => ({ ...x, sent: "", refused: "That didn't go through. Check your connection and try again." })));
    setTimeout(() => setS((x) => (x.sent === text ? { ...x, sent: "" } : x)), 4000);
  };
  return [s, act];
}

function App() {
  const [s, act] = useGuest();
  return (
    <ThemeProvider mode="light" lightTheme={theme}>
      <div className="g-page">
        <header className="g-head">
          <div>
            <b>{boot.lodge}</b>
            <span>{boot.location}</span>
          </div>
          <span className={`g-live ${s.status}`}>{s.status === "ended" ? "Call ended" : s.offline ? "Reconnecting…" : "Live on your call"}</span>
        </header>
        {s.deposit && (
          <div className={`g-pay ${s.deposit.state}`}>
            {s.deposit.state === "paid"
              ? "Deposit received. Your booking is confirmed."
              : s.deposit.state === "failed"
                ? "The deposit didn't go through. Ask us to send it again."
                : `Check your phone for the ${s.deposit.app || "payment"} prompt and enter your PIN.`}
          </div>
        )}
        <main className="g-screen">
          <Screen stream={s.screen} onAction={act} empty={<div className="g-empty">Your stay details appear here while we talk.</div>} />
        </main>
        {s.sent && <div className="g-sent">Sent: “{s.sent}”. We'll answer on the call.</div>}
        {s.refused && (
          <div className="g-sent g-refused" role="alert">
            {s.refused}
          </div>
        )}
      </div>
    </ThemeProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
