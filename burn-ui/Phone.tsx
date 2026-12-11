// The phone emulator: the guest's side of the call, on screen, for demos and recordings.
// Dial the lodge, talk through the computer's microphone, get the lodge's texts, see the screen it sends,
// and approve the deposit prompt, all without a real phone line.
import { useEffect, useRef, useState } from "react";
import { call, useCall } from "./call";
import { Screen } from "./Screen";

type App = "home" | "dialer" | "call" | "messages" | "web";

const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];

export function Phone({ lodge, number, slug, caller }: { lodge: string; number: string; slug: string; caller: string }) {
  const s = useCall();
  const [app, setApp] = useState<App>("home");
  const [keypad, setKeypad] = useState(false);
  const [banner, setBanner] = useState<{ title: string; body: string; open: App } | null>(null);
  const [pin, setPin] = useState("");
  const [thread, setThread] = useState<string | null>(null);
  const clock = useClock();
  const initials = lodge.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const site = lodge.toLowerCase().replace(/[^a-z]+/g, "").slice(0, 14) + ".simudesk.app";

  // Calls move the phone to the call screen; the end of a call goes home after a moment.
  useEffect(() => {
    if (s.phase === "dialing") setApp("call");
    if (s.phase === "ended" || s.phase === "failed") {
      const t = setTimeout(() => setApp((a) => (a === "call" ? "home" : a)), 2200);
      return () => clearTimeout(t);
    }
  }, [s.phase]);

  // Texts and the lodge's screen arrive as notifications.
  const lastSms = s.sms[s.sms.length - 1];
  useEffect(() => {
    if (!lastSms) return;
    setBanner({ title: lastSms.from === "MPESA" ? "MPESA" : shortName(lodge).toUpperCase(), body: lastSms.body, open: "messages" });
    setThread(lastSms.from);
    const t = setTimeout(() => setBanner(null), 6000);
    return () => clearTimeout(t);
  }, [lastSms?.id]);
  useEffect(() => {
    if (!s.guestOffered) return;
    setBanner({ title: lodge, body: "Your stay details are ready. Tap to view and confirm.", open: "web" });
    const t = setTimeout(() => setBanner(null), 8000);
    return () => clearTimeout(t);
  }, [s.guestOffered]);
  useEffect(() => {
    if (app === "messages") call.markSmsRead();
    if (app === "web") call.markGuestSeen();
  }, [app, s.sms.length]);
  useEffect(() => {
    if (s.deposit?.state === "asked") setPin("");
  }, [s.deposit?.checkoutId]);

  const inCall = s.phase === "dialing" || s.phase === "live";
  const dial = () => void call.dial(caller, slug, lodge);

  return (
    <div className="phone">
      <div className="phone-screen">
        <div className="island" />
        <div className={`statusbar${app === "call" || app === "home" ? " on-dark" : ""}`}>
          <span className="sb-time">{clock}</span>
          <span className="sb-right">
            <Signal />
            <Battery />
          </span>
        </div>

        {inCall && app !== "call" && (
          <button className="call-pill" onClick={() => setApp("call")}>
            <span className="dot" /> {s.phase === "live" ? <Timer from={s.liveAt} /> : "Calling…"}
          </button>
        )}

        {banner && (
          <button
            className="banner"
            onClick={() => {
              setApp(banner.open);
              setBanner(null);
            }}
          >
            <span className="banner-icon">{banner.open === "web" ? initials : "💬"}</span>
            <span className="banner-text">
              <b>{banner.title}</b>
              <span>{banner.body}</span>
            </span>
            <span className="banner-now">now</span>
          </button>
        )}

        {app === "home" && (
          <div className="home">
            <div className="home-clock">
              <div className="hc-time">{clock}</div>
              <div className="hc-date">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</div>
            </div>
            <div className="home-grid">
              <AppIcon label="Phone" cls="ic-phone" glyph="📞" onClick={() => setApp("dialer")} />
              <AppIcon label="Messages" cls="ic-msg" glyph="💬" badge={s.smsUnread} onClick={() => setApp("messages")} />
              {s.guestOffered && <AppIcon label={shortName(lodge)} cls="ic-lodge" glyph={initials} badge={s.guestSeen ? 0 : 1} onClick={() => setApp("web")} />}
              <AppIcon label="M-PESA" cls="ic-mpesa" glyph="M" onClick={() => {}} />
            </div>
            <div className="home-hint">{s.phase === "idle" ? "Open Phone and call the lodge" : ""}</div>
            <div className="dock">
              <AppIcon label="" cls="ic-phone" glyph="📞" onClick={() => setApp("dialer")} />
              <AppIcon label="" cls="ic-msg" glyph="💬" badge={s.smsUnread} onClick={() => setApp("messages")} />
            </div>
          </div>
        )}

        {app === "dialer" && (
          <div className="dialer">
            <Back onClick={() => setApp("home")} />
            <div className="contact">
              <div className="avatar big">{initials}</div>
              <div className="c-name">{lodge}</div>
              <div className="c-num">{number}</div>
            </div>
            <div className="keypad">
              {KEYS.map(([k, sub]) => (
                <button key={k} className="key" onClick={() => call.dtmf(k)}>
                  <span>{k}</span>
                  <small>{sub}</small>
                </button>
              ))}
            </div>
            <button className="btn-call" onClick={dial} disabled={inCall} aria-label="Call">
              📞
            </button>
          </div>
        )}

        {app === "call" && (
          <div className="incall">
            <div className="ic-head">
              <div className="avatar big">{initials}</div>
              <div className="c-name light">{lodge}</div>
              <div className="ic-status">
                {s.phase === "dialing" && "calling…"}
                {s.phase === "live" && <Timer from={s.liveAt} />}
                {s.phase === "ended" && "Call ended"}
                {s.phase === "failed" && (s.notice || "Call failed")}
              </div>
              {s.phase === "live" && <Wave />}
            </div>
            {keypad ? (
              <div className="keypad dark">
                {KEYS.map(([k, sub]) => (
                  <button key={k} className="key" onClick={() => call.dtmf(k)}>
                    <span>{k}</span>
                    <small>{sub}</small>
                  </button>
                ))}
                <button className="link" onClick={() => setKeypad(false)}>
                  Hide
                </button>
              </div>
            ) : (
              <div className="ic-grid">
                <RoundBtn label={s.muted ? "unmute" : "mute"} active={s.muted} onClick={() => call.toggleMute()} glyph="🎙️" />
                <RoundBtn label="keypad" onClick={() => setKeypad(true)} glyph="⌗" />
                <RoundBtn label="speaker" active glyph="🔊" onClick={() => {}} />
                <RoundBtn label="messages" glyph="💬" badge={s.smsUnread} onClick={() => setApp("messages")} />
                <RoundBtn label="stay details" glyph={initials} badge={s.guestOffered && !s.guestSeen ? 1 : 0} disabled={!s.guestOffered} onClick={() => setApp("web")} />
                <RoundBtn label="home" glyph="◻︎" onClick={() => setApp("home")} />
              </div>
            )}
            {inCall ? (
              <button className="btn-end" onClick={() => call.hangup()} aria-label="End call">
                📞
              </button>
            ) : (
              <button className="btn-call" onClick={dial} aria-label="Call again">
                📞
              </button>
            )}
          </div>
        )}

        {app === "messages" && (
          <div className="messages">
            {thread ? (
              <>
                <div className="m-head">
                  <Back onClick={() => setThread(null)} />
                  <div className={`avatar${thread === "MPESA" ? " mpesa" : ""}`}>{thread === "MPESA" ? "M" : initials}</div>
                  <div className="m-title">{thread === "MPESA" ? "MPESA" : shortName(lodge).toUpperCase()}</div>
                </div>
                <div className="m-thread">
                  {s.sms
                    .filter((m) => m.from === thread)
                    .map((m) => (
                      <div key={m.id} className="bubble">
                        {linkify(m.body)}
                        <time>{new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                      </div>
                    ))}
                </div>
              </>
            ) : (
              <>
                <div className="m-list-head">
                  <Back onClick={() => setApp(inCall ? "call" : "home")} />
                  <span>Messages</span>
                </div>
                <div className="m-list">
                  {!s.sms.length && <div className="m-empty">No messages yet.</div>}
                  {[...new Set(s.sms.map((m) => m.from))].reverse().map((from) => {
                    const last = [...s.sms].reverse().find((m) => m.from === from)!;
                    return (
                      <button key={from} className="m-row" onClick={() => setThread(from)}>
                        <span className={`avatar${from === "MPESA" ? " mpesa" : ""}`}>{from === "MPESA" ? "M" : initials}</span>
                        <span className="m-row-text">
                          <b>
                            {from === "MPESA" ? "MPESA" : shortName(lodge).toUpperCase()}
                            <time>{new Date(last.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                          </b>
                          <span>{last.body}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {app === "web" && (
          <div className="web">
            <div className="w-bar">
              <Back onClick={() => setApp(inCall ? "call" : "home")} />
              <div className="w-url">🔒 {site}</div>
            </div>
            <div className="w-body">
              <Screen
                stream={s.guest}
                onAction={(text, form) => void call.action("guest", text, form)}
                empty={<div className="w-empty">Loading your stay…</div>}
              />
            </div>
          </div>
        )}

        {s.deposit && (s.deposit.state === "asked" || s.deposit.state === "paying") && (
          // The SIM toolkit prompt as the phone shows it: a plain system alert, and the phone's own number pad
          <div className="stk-scrim">
            <div className="stk">
              <div className="stk-body">
                <div className="stk-title">{s.deposit.app}</div>
                <p>
                  Do you want to pay Ksh{s.deposit.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} to {s.deposit.lodge.toUpperCase()} account no. {s.deposit.ref}?
                </p>
                <p>Enter {s.deposit.app} PIN:</p>
                <div className="stk-field">{"•".repeat(pin.length)}<span className="caret" /></div>
              </div>
              <div className="stk-actions">
                <button disabled={s.deposit.state === "paying"} onClick={() => void call.pay(false)}>
                  Cancel
                </button>
                <button className="send" disabled={pin.length < 4 || s.deposit.state === "paying"} onClick={() => void call.pay(true)}>
                  Send
                </button>
              </div>
            </div>
            {s.deposit.state === "asked" && (
              <div className="numpad">
                {[["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["", ""], ["0", ""], ["⌫", ""]].map(([k, sub], i) => (
                  <button key={i} className={k === "" ? "blank" : k === "⌫" ? "del" : ""} disabled={!k} onClick={() => setPin((p) => (k === "⌫" ? p.slice(0, -1) : p.length < 6 ? p + k : p))}>
                    <span>{k}</span>
                    {sub && <small>{sub}</small>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="homebar" onClick={() => setApp("home")} />
      </div>
    </div>
  );
}

function AppIcon({ label, cls, glyph, onClick, badge = 0 }: { label: string; cls: string; glyph: string; onClick: () => void; badge?: number }) {
  return (
    <button className="appicon" onClick={onClick}>
      <span className={`ai-tile ${cls}`}>
        {glyph}
        {badge > 0 && <span className="badge">{badge}</span>}
      </span>
      {label && <span className="ai-label">{label}</span>}
    </button>
  );
}

function RoundBtn({ label, glyph, onClick, active, disabled, badge = 0 }: { label: string; glyph: string; onClick: () => void; active?: boolean; disabled?: boolean; badge?: number }) {
  return (
    <button className={`round${active ? " active" : ""}`} onClick={onClick} disabled={disabled}>
      <span className="rb-disc">
        {glyph}
        {badge > 0 && <span className="badge">{badge}</span>}
      </span>
      <span className="rb-label">{label}</span>
    </button>
  );
}

function Back({ onClick }: { onClick: () => void }) {
  return (
    <button className="back" onClick={onClick} aria-label="Back">
      ‹
    </button>
  );
}

function Timer({ from }: { from: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const sec = from ? Math.max(0, Math.floor((Date.now() - from) / 1000)) : 0;
  return <span>{`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`}</span>;
}

/** Bars that move with whoever is talking: the caller's mic, or the receptionist's voice. */
function Wave() {
  const s = useCall();
  const [lvl, setLvl] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    const loop = () => {
      setLvl(Math.max(call.speakerLevel() * 1.6, call.get().micLevel));
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf.current);
  }, []);
  return (
    <div className="wave" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i} style={{ height: `${6 + Math.min(1, lvl) * 34 * (0.5 + 0.5 * Math.sin(i * 1.7 + Date.now() / 140))}px`, opacity: s.muted ? 0.3 : 1 }} />
      ))}
    </div>
  );
}

function Signal() {
  return (
    <svg width="17" height="11" viewBox="0 0 17 11" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={i * 4.5} y={8 - i * 2.6} width="3" height={3 + i * 2.6} rx="0.8" fill="currentColor" />
      ))}
    </svg>
  );
}
function Battery() {
  return (
    <svg width="25" height="12" viewBox="0 0 25 12" aria-hidden>
      <rect x="0.5" y="0.5" width="21" height="11" rx="3" fill="none" stroke="currentColor" opacity="0.5" />
      <rect x="2" y="2" width="15" height="8" rx="1.6" fill="currentColor" />
      <rect x="22.5" y="4" width="1.8" height="4" rx="0.8" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

function useClock() {
  const [t, setT] = useState(() => fmt());
  useEffect(() => {
    const i = setInterval(() => setT(fmt()), 10_000);
    return () => clearInterval(i);
  }, []);
  return t;
}
const fmt = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

function shortName(lodge: string) {
  return lodge.split(/\s+/)[0] ?? lodge;
}

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return parts.map((p, i) =>
    /^https?:\/\//.test(p) ? (
      <a key={i} href={p} target="_blank" rel="noopener">
        {p}
      </a>
    ) : (
      <span key={i}>{p}</span>
    ),
  );
}
