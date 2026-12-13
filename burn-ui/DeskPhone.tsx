// The desk phone: the lodge's own handset on the Live call page. Staff pick a guest (or dial any number) and call
// them, with Co-Pilot or without. Every call is transcribed. With Co-Pilot on, the AI also builds the desk screen
// from the conversation and does what staff tap; it never speaks to the guest. Staff can switch Co-Pilot on or off
// at any point in the call (on mid-call, it catches up from the transcript), and the phone shows which it is.
import { useEffect, useState } from "react";
import { call, useCall } from "./call";

const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];

interface GuestRow {
  name: string;
  phone: string;
  why: string;
  kind: "arriving" | "in_house" | "upcoming" | "recent" | "demo";
}

/** Who staff are likely to call, from the lodge's bookings and recent calls. The demo phone's number comes first. */
function useGuests(slug: string, demoNumber: string) {
  const [rows, setRows] = useState<GuestRow[] | null>(null);
  useEffect(() => {
    let on = true;
    const load = () =>
      fetch(`/dashboard/burn/guests?lodge=${encodeURIComponent(slug)}`)
        .then((r) => r.json())
        .then((j) => on && setRows(j.guests ?? []))
        .catch(() => on && setRows([]));
    void load();
    const t = setInterval(load, 20_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [slug]);
  const list = rows ?? [];
  // The phone on the right of this page; if its number has a booking, it's that guest
  const booked = list.find((g) => g.phone === demoNumber);
  const demo: GuestRow = { name: booked?.name ?? "Demo guest", phone: demoNumber, why: booked ? booked.why : "The phone on the right of this page", kind: "demo" };
  return { loading: rows === null, guests: [demo, ...list.filter((g) => g.phone !== demoNumber)] };
}

export function DeskPhone({ guest, lodge, slug }: { guest: string; lodge: string; slug: string }) {
  const s = useCall();
  const { guests, loading } = useGuests(slug, guest);
  const [picked, setPicked] = useState<GuestRow | null>(null);
  const [dialing, setDialing] = useState(false);
  const [num, setNum] = useState("");
  const [info, setInfo] = useState(false);
  const busy = s.phase === "dialing" || s.phase === "live";
  const mine = s.copilotCall;
  const scripted = !!(window as any).__scriptedCopilot;
  const lastSaid = s.copilotSaid[s.copilotSaid.length - 1];

  // The demo phone's number changes with its SIM network: keep the pick on it
  useEffect(() => {
    if (!picked || picked.kind === "demo") setPicked(guests[0] ?? null);
  }, [guest, guests.length]);

  const target = dialing ? num.trim() : (picked?.phone ?? "");
  const targetName = dialing ? "" : (picked?.name ?? "");
  const place = (copilot: boolean) => target && void call.callGuest(target, slug, lodge, { scripted, copilot });
  const onCall = mine && busy;
  const ai = onCall ? s.aiOn : false;

  return (
    <div className={`deskphone${onCall ? " oncall" : ""}${ai ? " ai" : ""}`}>
      <div className="dp-bezel">
        <div className="dp-top">
          <span className="dp-led" />
          <span className="dp-brand">Desk phone</span>
          {onCall && (
            <label className={`dp-switch${ai ? " on" : ""}`} title={ai ? "Turn Co-Pilot off: a plain call from now on" : "Turn Co-Pilot on: it starts listening now"}>
              <input type="checkbox" checked={ai} onChange={(e) => call.setCopilot(e.target.checked)} aria-label="Co-Pilot" />
              <span className="dp-knob" />
              <span className="dp-switch-label">Co-Pilot {ai ? "on" : "off"}</span>
            </label>
          )}
          <button className="dp-info" onClick={() => setInfo(true)} aria-label="What Call with Co-Pilot does" title="What Call with Co-Pilot does">
            i
          </button>
        </div>

        {/* The screen: who you're about to call, or the call itself */}
        <div className="dp-lcd">
          {onCall ? (
            <>
              <div className="dp-lcd-row">
                <b>{s.phase === "live" ? "On call" : "Ringing…"}</b>
                {s.phase === "live" && <LcdTimer from={s.liveAt} />}
              </div>
              <div className="dp-lcd-name">{nameFor(s.caller, guests)}</div>
              <div className="dp-lcd-num sm">{s.caller}</div>
              <div className={`dp-status${ai ? " ai" : ""}`}>
                {ai ? (
                  <>
                    <i className="dp-ai-dot" />
                    <span>{s.phase === "live" ? "Co-Pilot on · building the desk screen" : "Co-Pilot starts once they answer"}</span>
                    <span className="dp-meter">
                      <i style={{ width: `${Math.min(100, Math.round(s.micLevel * 260))}%` }} />
                    </span>
                  </>
                ) : (
                  <>
                    <i className="dp-tx-dot" />
                    <span>Co-Pilot off · transcribing only</span>
                  </>
                )}
              </div>
            </>
          ) : dialing ? (
            <>
              <div className="dp-lcd-row">
                <b>Dial a number</b>
              </div>
              <input
                className="dp-lcd-input"
                value={num}
                autoFocus
                inputMode="tel"
                placeholder="+254…"
                onChange={(e) => setNum(e.target.value.replace(/[^\d+*# ]/g, "").slice(0, 20))}
                onKeyDown={(e) => e.key === "Enter" && place(true)}
                aria-label="Number to call"
              />
            </>
          ) : picked ? (
            <>
              <div className="dp-lcd-row">
                <b>Call</b>
              </div>
              <div className="dp-lcd-name">{picked.name}</div>
              <div className="dp-lcd-num sm">{picked.phone}</div>
            </>
          ) : (
            <div className="dp-lcd-name">{loading ? "Loading guests…" : "Pick a guest or dial a number"}</div>
          )}
        </div>

        {/* Middle: what Co-Pilot said, the guest list, or the keypad */}
        {onCall ? (
          ai && lastSaid ? (
            <div className="dp-said" key={lastSaid.id}>
              <span className="dp-said-tag">Co-Pilot</span>
              {lastSaid.text}
            </div>
          ) : (
            ai ? (
              <div className="dp-oncall-note ai">
                {s.phase === "live" ? "Talk to the guest as usual. Co-Pilot draws the desk screen from the conversation. Tap anything on it and Co-Pilot does it, then tells you here." : "Ringing… Co-Pilot starts as soon as they answer."}
              </div>
            ) : (
              <div className="dp-oncall-note">
                <span>The call is being transcribed. Turn Co-Pilot on to get the desk screen and actions; it catches up on everything said so far.</span>
                <button className="dp-turn-on" onClick={() => call.setCopilot(true)}>
                  <Spark /> Turn on Co-Pilot
                </button>
              </div>
            )
          )
        ) : dialing ? (
          <>
            <div className="dp-keys">
              {KEYS.map(([k, sub]) => (
                <button key={k} className="dp-key" onClick={() => setNum((n) => (n + k).slice(0, 20))}>
                  <span>{k}</span>
                  {sub && <small>{sub}</small>}
                </button>
              ))}
            </div>
            <div className="dp-subrow">
              <button className="dp-link" onClick={() => setDialing(false)}>
                ← Guests
              </button>
              <button className="dp-link" disabled={!num} onClick={() => setNum((n) => n.slice(0, -1))} aria-label="Delete last digit">
                ⌫ Delete
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="dp-list-head">
              <span>Call a guest</span>
              <button className="dp-link" onClick={() => setDialing(true)}>
                # Dial a number
              </button>
            </div>
            <div className="dp-list" role="listbox" aria-label="Guests to call">
              {guests.map((g) => (
                <button
                  key={g.phone}
                  role="option"
                  aria-selected={picked?.phone === g.phone}
                  className={`dp-guest k-${g.kind}${picked?.phone === g.phone ? " on" : ""}`}
                  onClick={() => setPicked(g)}
                  onDoubleClick={() => {
                    setPicked(g);
                    void call.callGuest(g.phone, slug, lodge, { scripted, copilot: true });
                  }}
                >
                  <span className="dp-av">{g.kind === "demo" && g.name === "Demo guest" ? "D" : initials(g.name)}</span>
                  <span className="dp-g">
                    <span className="dp-g1">
                      <b>{g.name}</b>
                      {g.kind === "demo" && <i className="dp-tag">Demo</i>}
                      <span className="dp-gnum">{g.phone.replace(/^\+254/, "0")}</span>
                    </span>
                    <small>{g.why.replace(/^Demo phone · /, "")}</small>
                  </span>
                </button>
              ))}
              {!loading && guests.length === 1 && <div className="dp-empty">No bookings around today. Use Dial a number for anyone else.</div>}
            </div>
          </>
        )}

        {/* Actions */}
        {onCall ? (
          <div className="dp-row">
            <button className={`dp-btn soft${s.muted ? " on" : ""}`} onClick={() => call.toggleMute()}>
              {s.muted ? "Unmute" : "Mute"}
            </button>
            <button className="dp-btn end" onClick={() => call.hangup()} aria-label="Hang up">
              <Handset /> End call
            </button>
          </div>
        ) : (
          <div className="dp-actions">
            <button className="dp-btn go" disabled={busy || !target} onClick={() => place(true)} title={targetName ? `Call ${targetName} with Co-Pilot` : "Call with Co-Pilot"}>
              <Spark /> Call with Co-Pilot
            </button>
            <button className="dp-plain" disabled={busy || !target} onClick={() => place(false)}>
              <Handset /> Call without Co-Pilot
            </button>
          </div>
        )}
      </div>

      {info && <CopilotInfo onClose={() => setInfo(false)} />}
    </div>
  );
}

/** What Call with Co-Pilot does, in plain words. Esc, the backdrop or the button closes it. */
function CopilotInfo({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="dp-modal-back" onClick={onClose}>
      <div className="dp-modal" role="dialog" aria-modal="true" aria-labelledby="dp-modal-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="dp-modal-title">
          <Spark /> Call with Co-Pilot
        </h3>
        <p>You call the guest and talk to them yourself. Co-Pilot is an AI that sits in on the call to help you. It never speaks to the guest. Every call from the desk phone is transcribed, with or without it.</p>
        <ul>
          <li>
            <b>Follows the conversation</b> from the live transcript of both of you.
          </li>
          <li>
            <b>Builds the desk screen</b> for that moment of the call: rooms free for their dates, their booking, prices, what to say next.
          </li>
          <li>
            <b>Does what you tap</b> on that screen: checks rooms, holds a room, sends the M-Pesa deposit request, texts the details. Then it tells you on the desk phone what it did and a line you could say.
          </li>
          <li>
            <b>Turn it on or off any time</b> during the call. Turned on mid-call, it catches up on everything said so far and builds the screen straight away. Turned off, the screen holds still and nothing is acted on; the transcript carries on.
          </li>
        </ul>
        <p className="dp-modal-note">Transcripts are saved with the call in your call history.</p>
        <div className="dp-modal-compare">
          <div>
            <b>With Co-Pilot</b>
            <span>Transcript, live desk screen, actions on tap.</span>
          </div>
          <div>
            <b>Without Co-Pilot</b>
            <span>Transcript only. No desk screen, no actions. You can turn Co-Pilot on during the call.</span>
          </div>
        </div>
        <button className="dp-modal-ok" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </div>
  );
}

function nameFor(phone: string, guests: GuestRow[]) {
  return guests.find((g) => g.phone === phone)?.name ?? "Guest";
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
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

function Spark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z" />
    </svg>
  );
}

function Handset() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"
      />
    </svg>
  );
}
