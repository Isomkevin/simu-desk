// Simu Desk Live: the lodge's desk on the left, the guest's phone on the right. One call, two OpenUI screens.
import "@openuidev/react-ui/styles/index.css";
import "./styles.css";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, createTheme } from "@openuidev/react-ui";
import { call, useCall, type CallState } from "./call";
import { Phone } from "./Phone";
import { DeskPhone } from "./DeskPhone";
import { Screen } from "./Screen";
import { numberOn } from "./sim/networks";

const boot = (window as any).__BURN__ as { lodge: { name: string; slug: string; number: string; location: string }; caller: string; watch?: string };

interface CallRow {
  id: string;
  kind: "emulator" | "phone";
  phone: string;
  status: string;
  liveAt: number;
  startedAt: number;
  lastLine: string;
}

const theme = createTheme({
  interactiveAccentDefault: "#0E5A43",
  textNeutralPrimary: "#14211C",
});

function App() {
  const s = useCall();
  const [caller, setCaller] = useState(() => localStorage.getItem("burn.caller") || numberOn(s.sim.net));
  const [source, setSource] = useState(false);
  const calls = useCalls();
  useEffect(() => {
    try {
      localStorage.setItem("burn.caller", caller);
    } catch {}
  }, [caller]);
  // A new SIM network means a number on that network.
  const firstNet = useRef(true);
  useEffect(() => {
    if (firstNet.current) {
      firstNet.current = false;
      return;
    }
    setCaller(numberOn(s.sim.net));
  }, [s.sim.net.id]);
  useEffect(() => {
    if (boot.watch) call.watch(boot.watch);
  }, []);
  const realCalls = calls.filter((c) => c.kind === "phone");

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
            {s.watching ? (
              <button className="watch-back" onClick={() => call.stopWatching()} title="Back to the on-screen phone">
                ← Demo phone
              </button>
            ) : (
              <label className="caller-field" title="The number the on-screen phone calls from (Settings on the phone picks its network)">
                Demo caller
                <input value={caller} disabled={s.phase === "dialing" || s.phase === "live"} onChange={(e) => setCaller(e.target.value)} />
              </label>
            )}
            <button className={`src-toggle${source ? " on" : ""}`} onClick={() => setSource(!source)} title="Show the OpenUI Lang the model is writing">
              {"</>"} OpenUI Lang
            </button>
          </header>

          {realCalls.length > 0 && (
            <div className="line-calls">
              <span className="lc-label">Phone line</span>
              {realCalls.slice(0, 6).map((c) => (
                <button
                  key={c.id}
                  className={`lc${c.status !== "ended" ? " live" : ""}${s.watching === c.id ? " on" : ""}`}
                  disabled={s.phase === "dialing" || (s.phase === "live" && !s.watching)}
                  onClick={() => call.watch(c.id)}
                  title={c.lastLine}
                >
                  <span className="dot" />
                  {c.phone}
                  <small>{c.status === "ended" ? new Date(c.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "live"}</small>
                </button>
              ))}
            </div>
          )}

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
                empty={<Idle phase={s.phase} notice={s.notice} copilot={s.copilotCall} />}
              />
              {source && <Source s={s} />}
            </main>
            <aside className="desk-side">
              {!s.watching && <DeskPhone guest={caller} lodge={boot.lodge.name} slug={boot.lodge.slug} />}
              <Transcript s={s} />
              <ActivityFeed s={s} />
            </aside>
          </div>
        </section>
        <section className="phone-col">
          {s.watching ? (
            <div className="phone-away">
              <b>Real call on the lodge's line</b>
              <p>The caller {s.caller} is on their own phone. If they open the link we texted, they see the guest screen live, and their taps come back here.</p>
            </div>
          ) : (
            <>
              <Phone lodge={boot.lodge.name} number={boot.lodge.number} slug={boot.lodge.slug} caller={caller} />
              <div className="phone-caption">
                Guest's phone · {s.sim.net.flag} {s.sim.net.carrier} · {caller}
              </div>
            </>
          )}
        </section>
      </div>
    </ThemeProvider>
  );
}

/** Live and recent calls on the lodge (real lines included), refreshed every few seconds. */
function useCalls(): CallRow[] {
  const [rows, setRows] = useState<CallRow[]>([]);
  useEffect(() => {
    let on = true;
    const load = () =>
      fetch(`/dashboard/burn/calls?lodge=${encodeURIComponent(boot.lodge.slug)}`)
        .then((r) => r.json())
        .then((j) => on && setRows(j.calls ?? []))
        .catch(() => {});
    void load();
    const t = setInterval(load, 4000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, []);
  return rows;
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

function Idle({ phase, notice, copilot }: { phase: CallState["phase"]; notice: string; copilot?: boolean }) {
  return (
    <div className="idle">
      {phase === "idle" && (
        <>
          <h2>Waiting for a call</h2>
          <p>Call the lodge from the phone on the right, or turn on Co-Pilot on the desk phone and call the guest yourself. As the guest talks, this screen builds itself for each moment of the call, and the guest gets their own screen on their phone.</p>
          <ol>
            <li>Open Phone and press the green button</li>
            <li>Ask for a room for your dates</li>
            <li>Watch both screens change as the call goes on</li>
          </ol>
        </>
      )}
      {phase === "dialing" && <h2>{copilot ? "Calling the guest… the co-pilot listens once they answer" : "Connecting the receptionist…"}</h2>}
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
          <div key={i} className={`line ${t.role === "guest" ? "guest" : t.role === "staff" ? "staff" : "agent"}`}>
            <b>{t.role === "guest" ? (s.copilotCall ? "Guest" : "Caller") : t.role === "staff" ? "Staff" : "Receptionist"}</b>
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

// For console debugging and scripted recordings.
(window as any).simuCall = call;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
