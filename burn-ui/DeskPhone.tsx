// The desk phone: the lodge's own handset on the Live call page. With Co-Pilot on, staff call the guest
// themselves (the on-screen guest phone rings) and the AI listens, drives the screens and does what staff tap.
import { useEffect, useState } from "react";
import { call, useCall } from "./call";

const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];

export function DeskPhone({ guest, lodge, slug }: { guest: string; lodge: string; slug: string }) {
  const s = useCall();
  const [num, setNum] = useState(guest);
  useEffect(() => setNum(guest), [guest]);
  const busy = s.phase === "dialing" || s.phase === "live";
  const mine = s.copilotCall;
  const scripted = !!(window as any).__scriptedCopilot;
  const lastSaid = s.copilotSaid[s.copilotSaid.length - 1];

  return (
    <div className={`deskphone${s.copilot ? " co" : ""}${mine && busy ? " oncall" : ""}`}>
      <div className="dp-bezel">
        <div className="dp-top">
          <span className="dp-led" />
          <span className="dp-brand">SIMU · DESK</span>
          <label className={`dp-switch${s.copilot ? " on" : ""}`} title="Co-Pilot: you talk, the AI listens and drives the screens">
            <input type="checkbox" checked={s.copilot} disabled={busy} onChange={(e) => call.setCopilot(e.target.checked)} />
            <span className="dp-knob" />
            <span className="dp-switch-label">Co-Pilot</span>
          </label>
        </div>

        <div className="dp-lcd">
          {mine && busy ? (
            <>
              <div className="dp-lcd-row">
                <b>{s.phase === "live" ? "On call" : "Ringing…"}</b>
                {s.phase === "live" && <LcdTimer from={s.liveAt} />}
              </div>
              <div className="dp-lcd-num">{s.caller}</div>
              <div className="dp-lcd-row small">
                <span className="dp-ai">
                  <i className="dp-ai-dot" /> AI listening
                </span>
                <span className="dp-meter">
                  <i style={{ width: `${Math.min(100, Math.round(s.micLevel * 260))}%` }} />
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="dp-lcd-row">
                <b>{s.copilot ? "Co-Pilot ready" : "Desk phone"}</b>
                <span>{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <input className="dp-lcd-input" value={num} disabled={!s.copilot || busy} onChange={(e) => setNum(e.target.value)} aria-label="Guest number" />
              <div className="dp-lcd-row small">
                <span>{s.copilot ? "You talk · AI drives the desk" : "Turn on Co-Pilot to call a guest"}</span>
              </div>
            </>
          )}
        </div>

        {mine && busy && lastSaid ? (
          <div className="dp-said" key={lastSaid.id}>
            <span className="dp-said-tag">Co-pilot</span>
            {lastSaid.text}
          </div>
        ) : (
          <div className="dp-keys">
            {KEYS.map(([k, sub]) => (
              <button key={k} className="dp-key" disabled={!s.copilot || busy} onClick={() => setNum((n) => (n + k).slice(0, 20))}>
                <span>{k}</span>
                <small>{sub}</small>
              </button>
            ))}
          </div>
        )}

        <div className="dp-row">
          {mine && busy ? (
            <>
              <button className={`dp-btn soft${s.muted ? " on" : ""}`} onClick={() => call.toggleMute()}>
                {s.muted ? "Unmute" : "Mute"}
              </button>
              <button className="dp-btn end" onClick={() => call.hangup()} aria-label="Hang up">
                <Handset /> End
              </button>
            </>
          ) : (
            <>
              <button className="dp-btn soft" disabled={!s.copilot || busy || !num} onClick={() => setNum((n) => n.slice(0, -1))}>
                ⌫
              </button>
              <button
                className="dp-btn go"
                disabled={!s.copilot || busy || !num.trim()}
                onClick={() => void call.callGuest(num.trim(), slug, lodge, { scripted })}
                aria-label="Call guest"
              >
                <Handset /> Call guest
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function LcdTimer({ from }: { from: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.max(0, Math.floor((Date.now() - (from || Date.now())) / 1000));
  return <span>{`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`}</span>;
}

function Handset() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"
      />
    </svg>
  );
}
