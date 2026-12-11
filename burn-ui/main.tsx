// Simu Desk Live: the lodge's desk on the left, the guest's phone on the right. One call, two OpenUI screens.
import "@openuidev/react-ui/styles/index.css";
import "./styles.css";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, createTheme } from "@openuidev/react-ui";
import { call, useCall, type CallState } from "./call";
import { Phone } from "./Phone";
import { Screen } from "./Screen";

const boot = (window as any).__BURN__ as { lodge: { name: string; slug: string; number: string; location: string }; caller: string };

const theme = createTheme({
  interactiveAccentDefault: "#0E5A43",
  textNeutralPrimary: "#14211C",
});

function App() {
  const s = useCall();
  const [caller, setCaller] = useState(() => localStorage.getItem("burn.caller") || boot.caller);
  const [source, setSource] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem("burn.caller", caller);
    } catch {}
  }, [caller]);

  return (
    <ThemeProvider mode="light" lightTheme={theme}>
      <div className="stage">
        <section className="desk">
          <header className="desk-top">
            <div className="brand">
              <span className="brand-mark">S</span> Simu Desk <span className="brand-live">Live</span>
            </div>
            <div className="desk-lodge">
              <b>{boot.lodge.name}</b>
              <span>{boot.lodge.location}</span>
            </div>
            <CallBadge s={s} />
            <label className="caller-field" title="The number the on-screen phone calls from">
              Demo caller
              <input value={caller} disabled={s.phase === "dialing" || s.phase === "live"} onChange={(e) => setCaller(e.target.value)} />
            </label>
            <button className={`src-toggle${source ? " on" : ""}`} onClick={() => setSource(!source)} title="Show the OpenUI Lang the model is writing">
              {"</>"} OpenUI Lang
            </button>
          </header>

          <div className="desk-body">
            <main className="desk-screen">
              <div className="screen-label">
                <span>Desk screen</span>
                {s.desk.streaming && <span className="drawing">drawing…</span>}
                {s.desk.error && <span className="err">{s.desk.error}</span>}
              </div>
              <Screen
                stream={s.desk}
                onAction={(text, form) => void call.action("desk", text, form)}
                empty={<Idle phase={s.phase} notice={s.notice} />}
              />
              {source && <Source s={s} />}
            </main>
            <aside className="desk-side">
              <Transcript s={s} />
              <ActivityFeed s={s} />
            </aside>
          </div>
        </section>
        <section className="phone-col">
          <Phone lodge={boot.lodge.name} number={boot.lodge.number} slug={boot.lodge.slug} caller={caller} />
          <div className="phone-caption">Guest's phone · {caller}</div>
        </section>
      </div>
    </ThemeProvider>
  );
}

function CallBadge({ s }: { s: CallState }) {
  const label = { idle: "No call", dialing: "Ringing", live: "LIVE", ended: "Call ended", failed: "Call failed" }[s.phase];
  return (
    <div className={`badge-call ph-${s.phase}`}>
      <span className="dot" />
      {label}
      {s.brain && s.phase === "live" && <small>{s.brain}</small>}
    </div>
  );
}

function Idle({ phase, notice }: { phase: CallState["phase"]; notice: string }) {
  return (
    <div className="idle">
      {phase === "idle" && (
        <>
          <h2>Waiting for a call</h2>
          <p>Call the lodge from the phone on the right. As the guest talks, this screen builds itself for each moment of the call, and the guest gets their own screen on their phone.</p>
          <ol>
            <li>Open Phone and press the green button</li>
            <li>Ask for a room for your dates</li>
            <li>Watch both screens change as the call goes on</li>
          </ol>
        </>
      )}
      {phase === "dialing" && <h2>Connecting the receptionist…</h2>}
      {phase === "live" && <h2>Listening…</h2>}
      {(phase === "failed" || notice) && <p className="err">{notice}</p>}
    </div>
  );
}

function Transcript({ s }: { s: CallState }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: "smooth" });
  }, [s.transcript.length]);
  return (
    <div className="panel">
      <div className="panel-title">Transcript</div>
      <div className="transcript" ref={ref}>
        {!s.transcript.length && <div className="muted">The conversation appears here.</div>}
        {s.transcript.map((t, i) => (
          <div key={i} className={`line ${t.role === "guest" ? "guest" : "agent"}`}>
            <b>{t.role === "guest" ? "Caller" : "Receptionist"}</b>
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityFeed({ s }: { s: CallState }) {
  return (
    <div className="panel">
      <div className="panel-title">What happened</div>
      <div className="activity">
        {!s.activity.length && <div className="muted">Bookings, texts and payments appear here.</div>}
        {[...s.activity].reverse().map((a) => (
          <div key={a.id} className={`act k-${a.kind}`}>
            <time>{new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
            {a.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function Source({ s }: { s: CallState }) {
  const show = (x: CallState["desk"]) => (x.streaming ? (x.base ? `# patch v${x.v}\n${x.raw}` : x.raw) : x.program);
  return (
    <div className="source">
      <div>
        <div className="panel-title">Desk · OpenUI Lang {s.desk.streaming && "(streaming)"}</div>
        <pre>{show(s.desk) || "—"}</pre>
      </div>
      <div>
        <div className="panel-title">Guest phone · OpenUI Lang {s.guest.streaming && "(streaming)"}</div>
        <pre>{show(s.guest) || "—"}</pre>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
