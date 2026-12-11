// The phone emulator: the guest's side of the call, on screen, for demos and recordings.
// Dial the lodge, talk through the computer's microphone, get the lodge's texts, see the screen it sends,
// and approve the deposit prompt, all without a real phone line.
import { useEffect, useMemo, useRef, useState } from "react";
import { call, useCall } from "./call";
import { Screen } from "./Screen";
import { NETWORKS, numberOn, type Network } from "./sim/networks";
import { PushPrompt, UssdSession } from "./sim/SimLayer";
import { Session, walletMenu, type Node } from "./sim/ussd";

type App = "home" | "dialer" | "call" | "messages" | "web" | "settings";

const boot = (window as any).__BURN__ as { lodge: { payTo?: { type: string; number: string }; currency?: string } };

const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];

export function Phone({ lodge, number, slug, caller }: { lodge: string; number: string; slug: string; caller: string }) {
  const s = useCall();
  const [app, setApp] = useState<App>("home");
  const [keypad, setKeypad] = useState(false);
  const [banner, setBanner] = useState<{ title: string; body: string; open: App } | null>(null);
  const [thread, setThread] = useState<string | null>(null);
  const [digits, setDigits] = useState("");
  const [ussd, setUssd] = useState<{ session: Session; title?: string; id: number } | null>(null);
  const [toast, setToast] = useState("");
  const sim = s.sim;
  const net = sim.net;
  const payTo = boot.lodge.payTo ?? { type: "paybill", number: "522533" };
  const clock = useClock();
  const initials = lodge.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const site = lodge.toLowerCase().replace(/[^a-z]+/g, "").slice(0, 14) + ".simudesk.app";

  // Calls move the phone to the call screen; the end of a call goes home after a moment.
  useEffect(() => {
    if (s.phase === "dialing" && !s.copilotCall) setApp("call");
    if (s.phase === "live" && s.copilotCall) setApp("call");
    if (s.phase === "ended" || s.phase === "failed") {
      const t = setTimeout(() => setApp((a) => (a === "call" ? "home" : a)), 2200);
      return () => clearTimeout(t);
    }
  }, [s.phase]);

  // Texts and the lodge's screen arrive as notifications.
  const lastSms = s.sms[s.sms.length - 1];
  useEffect(() => {
    if (!lastSms) return;
    setBanner({ title: lastSms.from === net.sender ? net.sender : shortName(lodge).toUpperCase(), body: lastSms.body, open: "messages" });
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
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const inCall = s.phase === "dialing" || s.phase === "live";
  // A recording (scripts/record-call.ts) sets __scriptedCall: the caller is a scripted voice, not the microphone
  const dial = () => void call.dial(caller, slug, lodge, { scripted: !!(window as any).__scriptedCall });

  /** The wallet's own menu, wired to the real booking (Pay Bill settles the deposit on the server). */
  const wallet = (): Node =>
    walletMenu(net, {
      payTo: { number: payTo.number, name: lodge },
      currency: s.deposit?.currency || boot.lodge.currency || "KES",
      pin: () => call.get().sim.pin,
      balance: () => call.balanceFor(call.get().deposit?.amount || 3000),
      payBill: (account, amount) => call.paybill(account, amount),
      wrongPin: () => call.receive(net.sender, net.wrongPin(), 900),
    });
  const openWallet = () => setUssd({ session: new Session(wallet(), net), title: net.kind === "stk" ? net.wallet : undefined, id: Date.now() });

  /** The green button: the lodge, the wallet's short code, or another code / number the phone can't reach. */
  const press = () => {
    const d = digits.trim();
    const lodgeDigits = number.replace(/\D/g, "");
    if (!d || d.replace(/\D/g, "") === lodgeDigits || lodgeDigits.endsWith(d.replace(/\D/g, "").replace(/^0/, ""))) return dial();
    if (/^[*#][\d*#]*#$/.test(d)) {
      setDigits("");
      if (d === net.code) return openWallet();
      return setUssd({ session: new Session({ type: "end", text: "Connection problem or invalid MMI code." }, net), id: Date.now() });
    }
    setToast("Call failed");
  };

  return (
    <div className={`phone os-${sim.os}`}>
      <div className="phone-screen">
        <div className="island" />
        <div className={`statusbar${app === "call" || app === "home" ? " on-dark" : ""}`}>
          <span className="sb-time">{sim.os === "android" ? `${clock}  ${net.carrier}` : clock}</span>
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
              {net.kind === "stk" ? (
                <AppIcon label="SIM Toolkit" cls="ic-stk" glyph="▦" onClick={openWallet} />
              ) : (
                <AppIcon label={net.wallet} cls="ic-wallet" glyph={net.wallet.replace(/[^A-Za-z]/g, "").slice(0, 2)} style={{ background: net.color, color: net.ink }} onClick={openWallet} />
              )}
              <AppIcon label="Settings" cls="ic-settings" glyph="⚙︎" onClick={() => setApp("settings")} />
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
            {digits ? (
              <div className="dial-digits">
                <span>{digits}</span>
                {/^[*#]/.test(digits) ? <small>{digits === net.code ? net.wallet : "USSD"}</small> : null}
              </div>
            ) : (
              <div className="contact">
                <div className="avatar big">{initials}</div>
                <div className="c-name">{lodge}</div>
                <div className="c-num">{number}</div>
              </div>
            )}
            <div className="keypad">
              {KEYS.map(([k, sub]) => (
                <button key={k} className="key" onClick={() => setDigits((d) => (d + k).slice(0, 24))}>
                  <span>{k}</span>
                  <small>{sub}</small>
                </button>
              ))}
            </div>
            <div className="dial-row">
              <span />
              <button className="btn-call" onClick={press} disabled={inCall && !/^[*#]/.test(digits)} aria-label="Call">
                📞
              </button>
              {digits ? (
                <button className="dial-del" onClick={() => setDigits((d) => d.slice(0, -1))} aria-label="Delete">
                  ⌫
                </button>
              ) : (
                <span />
              )}
            </div>
            <div className="dial-hint">Call the lodge, or dial {net.code} for {net.wallet}</div>
          </div>
        )}

        {app === "call" && (
          <div className="incall">
            <div className="ic-head">
              <div className="avatar big">{initials}</div>
              <div className="c-name light">{lodge}</div>
              <div className="ic-status">
                {s.phase === "dialing" && (s.copilotCall ? "connecting…" : "calling…")}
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
            {inCall && s.copilotCall && !(window as any).__scriptedCopilot && (
              // One computer, one microphone: hold to speak as the guest (staff use it otherwise)
              <button
                className={`talk-guest${s.talkingAs === "guest" ? " on" : ""}`}
                onPointerDown={() => call.talkAs("guest")}
                onPointerUp={() => call.talkAs("staff")}
                onPointerLeave={() => call.talkAs("staff")}
              >
                {s.talkingAs === "guest" ? "Speaking as the guest…" : "Hold to talk as the guest"}
              </button>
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
                  <Sender from={thread} lodge={lodge} initials={initials} net={net} />
                  <div className="m-title">{thread === net.sender ? net.sender : shortName(lodge).toUpperCase()}</div>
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
                        <Sender from={from} lodge={lodge} initials={initials} net={net} />
                        <span className="m-row-text">
                          <b>
                            {from === net.sender || NETWORKS.some((n) => n.sender === from) ? from : shortName(lodge).toUpperCase()}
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

        {app === "settings" && <Settings net={net} inCall={inCall} onBack={() => setApp("home")} />}

        {toast && <div className="phone-toast">{toast}</div>}

        {ussd && <UssdSession key={ussd.id} sim={sim} session={ussd.session} title={ussd.title} onClose={() => setUssd(null)} />}

        {s.incoming && (
          <div className="incoming">
            <div className="in-top">
              <div className="in-label">{sim.os === "android" ? "Incoming call" : "mobile"}</div>
              <div className="avatar huge">{initials}</div>
              <div className="in-name">{s.incoming.from}</div>
              <div className="in-num">{s.incoming.number}</div>
              <div className="in-rings">
                <i />
                <i />
                <i />
              </div>
            </div>
            <div className="in-actions">
              <button className="in-btn decline" onClick={() => call.declineCopilot()} aria-label="Decline">
                <span>📞</span>
                <small>Decline</small>
              </button>
              <button className="in-btn accept" onClick={() => call.answerCopilot()} aria-label="Accept">
                <span>📞</span>
                <small>Accept</small>
              </button>
            </div>
          </div>
        )}

        {s.deposit && (s.deposit.state === "asked" || s.deposit.state === "paying") && (
          // The deposit push as this network sends it: SIM Toolkit alert (M-PESA Kenya) or USSD push dialog
          <PushPrompt key={s.deposit.checkoutId} sim={sim} deposit={s.deposit} onAnswer={(o) => void call.pay(o)} />
        )}
        <div className="homebar" onClick={() => setApp("home")} />
      </div>
    </div>
  );
}

function Sender({ from, lodge, initials, net }: { from: string; lodge: string; initials: string; net: Network }) {
  const n = from === net.sender ? net : NETWORKS.find((x) => x.sender === from);
  if (!n) return <span className="avatar">{initials}</span>;
  return (
    <span className="avatar" style={{ background: n.color, color: n.ink }} title={lodge}>
      {n.wallet.replace(/[^A-Za-z]/g, "").slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Settings → the SIM: which network it's on (and so which wallet), the phone's look, and the wallet PIN. */
function Settings({ net, inCall, onBack }: { net: Network; inCall: boolean; onBack: () => void }) {
  const s = useCall();
  const groups = useMemo(() => {
    const m = new Map<string, Network[]>();
    for (const n of NETWORKS) m.set(n.country, [...(m.get(n.country) ?? []), n]);
    return [...m.entries()];
  }, []);
  return (
    <div className="settings">
      <div className="m-list-head">
        <Back onClick={onBack} />
        <span>Settings</span>
      </div>
      <div className="set-body">
        <div className="set-group">
          <div className="set-label">Phone</div>
          <div className="seg">
            {(["ios", "android"] as const).map((os) => (
              <button key={os} className={s.sim.os === os ? "on" : ""} onClick={() => call.setSim({ os })}>
                {os === "ios" ? "iPhone" : "Android"}
              </button>
            ))}
          </div>
        </div>
        <div className="set-group">
          <div className="set-label">
            {net.wallet} PIN <small>({net.pin} digits, demo only)</small>
          </div>
          <input
            className="set-pin"
            inputMode="numeric"
            value={s.sim.pin}
            maxLength={net.pin}
            onChange={(e) => call.setSim({ pin: e.target.value.replace(/\D/g, "").slice(0, net.pin) })}
          />
          <div className="set-note">A wrong PIN fails at the network, the way a real one does. Balance: {s.sim.balance === null ? "set at first payment" : net.money(s.sim.balance, s.deposit?.currency || boot.lodge.currency || "KES")}</div>
        </div>
        <div className="set-group">
          <div className="set-label">
            SIM network <small>{inCall ? "(hang up to change)" : numberOn(net)}</small>
          </div>
          {groups.map(([country, nets]) => (
            <div key={country} className="set-country">
              <div className="set-cname">
                {nets[0]!.flag} {country}
              </div>
              {nets.map((n) => (
                <button key={n.id} disabled={inCall} className={`set-net${n.id === net.id ? " on" : ""}`} onClick={() => call.setSim({ net: n })}>
                  <span className="dot" style={{ background: n.color }} />
                  <span className="set-net-name">
                    {n.carrier} · {n.wallet}
                  </span>
                  <span className="set-net-meta">
                    {n.kind === "stk" ? "SIM Toolkit" : "USSD push"} · {n.code} · {n.limit} ch
                  </span>
                  {n.id === net.id && <span className="tick">✓</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AppIcon({ label, cls, glyph, onClick, badge = 0, style }: { label: string; cls: string; glyph: string; onClick: () => void; badge?: number; style?: React.CSSProperties }) {
  return (
    <button className="appicon" onClick={onClick}>
      <span className={`ai-tile ${cls}`} style={style}>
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
