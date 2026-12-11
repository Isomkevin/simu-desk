// What the SIM puts on the screen, drawn the way each phone draws it:
//   • the deposit push (SIM Toolkit alert for M-PESA Kenya, USSD dialog for everyone else)
//   • a USSD session the guest dialled (*334#, *165#, #144#…) or opened from the SIM Toolkit app
//   • the network round-trip in between: an iOS HUD (spinner in a small rounded box), or Android's
//     "USSD code running…" progress dialog
// Each reply waits 1.5–3 s for the "gateway", screens never exceed the operator's character limit, and long menus
// page with 98 / 0.
import { useEffect, useRef, useState } from "react";
import type { DepositPrompt, Sim } from "../call";
import { roundTrip, Session, type View } from "./ussd";

const IOS_KEYS: [string, string][] = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["⌫", ""]];
const ANDROID_KEYS = ["1", "2", "3", "-", "4", "5", "6", "␣", "7", "8", "9", "⌫", "*", "0", "#", "↵"];

/** Prompts expire on the network side if nobody answers (Daraja reports it as "DS timeout"). */
const PROMPT_TIMEOUT_MS = 120_000;

export function Hud({ os }: { os: Sim["os"] }) {
  if (os === "android")
    return (
      <div className="sim-scrim">
        <div className="and-dialog and-progress" role="status">
          <span className="and-spinner" />
          USSD code running…
        </div>
      </div>
    );
  return (
    <div className="sim-scrim clear">
      <div className="ios-hud" role="status" aria-label="Loading">
        <span className="ios-spinner">
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} style={{ transform: `rotate(${i * 45}deg)`, animationDelay: `${(i - 8) * 0.1}s` }} />
          ))}
        </span>
      </div>
    </div>
  );
}

/** The phone's own number keyboard, docked at the bottom while a dialog wants a reply. */
function Keys({ os, onKey }: { os: Sim["os"]; onKey: (k: string) => void }) {
  if (os === "android")
    return (
      <div className="and-keys">
        {ANDROID_KEYS.map((k) => (
          <button key={k} className={k === "↵" ? "go" : /[0-9]/.test(k) ? "" : "fn"} onClick={() => onKey(k === "␣" ? " " : k)}>
            {k}
          </button>
        ))}
      </div>
    );
  return (
    <div className="numpad">
      {IOS_KEYS.map(([k, sub], i) => (
        <button key={i} className={k === "⌫" ? "del" : ""} onClick={() => onKey(k)}>
          <span>{k}</span>
          {sub && <small>{sub}</small>}
        </button>
      ))}
    </div>
  );
}

function useTyping(max: number) {
  const [value, setValue] = useState("");
  const key = (k: string) => setValue((v) => (k === "⌫" ? v.slice(0, -1) : k === "↵" ? v : v.length < max ? v + k : v));
  return { value, setValue, key };
}

/** A dialog the way the OS draws it: iOS alert, or Android's Material dialog. */
function Dialog({
  os,
  title,
  text,
  field,
  secret,
  value,
  cancel,
  ok,
  okEnabled,
  onCancel,
  onOk,
}: {
  os: Sim["os"];
  title?: string;
  text: string;
  field: boolean;
  secret?: boolean;
  value: string;
  cancel?: string;
  ok: string;
  okEnabled: boolean;
  onCancel?: () => void;
  onOk: () => void;
}) {
  const shown = secret ? "•".repeat(value.length) : value;
  if (os === "android")
    return (
      <div className="and-dialog">
        {title && <div className="and-title">{title}</div>}
        <div className="and-text">{text}</div>
        {field && (
          <div className="and-field">
            {shown}
            <span className="caret" />
          </div>
        )}
        <div className="and-actions">
          {cancel && <button onClick={onCancel}>{cancel.toUpperCase()}</button>}
          <button disabled={!okEnabled} onClick={onOk}>
            {ok.toUpperCase()}
          </button>
        </div>
      </div>
    );
  return (
    <div className="stk">
      <div className="stk-body">
        {title && <div className="stk-title">{title}</div>}
        <p className={title ? "" : "left"}>{text}</p>
        {field && (
          <div className="stk-field">
            {shown}
            <span className="caret" />
          </div>
        )}
      </div>
      <div className={`stk-actions${cancel ? "" : " one"}`}>
        {cancel && <button onClick={onCancel}>{cancel}</button>}
        <button className="send" disabled={!okEnabled} onClick={onOk}>
          {ok}
        </button>
      </div>
    </div>
  );
}

/** The deposit push. Right PIN pays, wrong PIN fails at the network, Cancel declines, silence times out. */
export function PushPrompt({ sim, deposit, onAnswer }: { sim: Sim; deposit: DepositPrompt; onAnswer: (outcome: "approved" | "wrong_pin" | "cancelled" | "expired") => void }) {
  const net = sim.net;
  const pin = useTyping(net.pin + 2);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => onAnswer("expired"), Math.max(0, PROMPT_TIMEOUT_MS - (Date.now() - deposit.at)));
    return () => clearTimeout(t);
  }, [deposit.checkoutId]);
  const text = net.ask({ amount: deposit.amount, currency: deposit.currency, merchant: deposit.lodge, ref: deposit.ref }).slice(0, net.limit);
  const send = async () => {
    setWaiting(true);
    await roundTrip();
    onAnswer(pin.value === sim.pin ? "approved" : "wrong_pin");
  };
  if (waiting || deposit.state === "paying") return <Hud os={sim.os} />;
  const stk = net.kind === "stk";
  return (
    <div className="sim-scrim">
      <Dialog
        os={sim.os}
        title={stk ? net.wallet : undefined}
        text={text}
        field
        secret
        value={pin.value}
        cancel="Cancel"
        ok={stk && sim.os === "android" ? "OK" : "Send"}
        okEnabled={pin.value.length >= Math.min(4, net.pin)}
        onCancel={() => onAnswer("cancelled")}
        onOk={() => void send()}
      />
      <Keys os={sim.os} onKey={(k) => (k === "↵" ? pin.value.length >= 4 && void send() : pin.key(k))} />
    </div>
  );
}

/** A USSD session on screen, from the first "USSD code running…" to the closing message. */
export function UssdSession({ sim, session, title, onClose }: { sim: Sim; session: Session; title?: string; onClose: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const reply = useTyping(sim.net.inputMax);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void roundTrip().then(() => alive.current && setView(session.view()));
    return () => {
      alive.current = false;
    };
  }, [session]);
  const send = async () => {
    const v = reply.value;
    reply.setValue("");
    setView(null);
    await Promise.all([session.reply(v), roundTrip()]);
    if (alive.current) setView(session.view());
  };
  if (!view) return <Hud os={sim.os} />;
  // A SIM Toolkit menu is titled by the alert itself; don't repeat the title as the first line.
  const text = title && view.text.startsWith(title + "\n") ? view.text.slice(title.length + 1) : view.text;
  return (
    <div className="sim-scrim">
      <Dialog
        os={sim.os}
        title={title}
        text={text}
        field={view.input}
        secret={view.secret}
        value={reply.value}
        cancel={view.input ? "Cancel" : undefined}
        ok={view.input ? (title && sim.os === "android" ? "OK" : "Send") : sim.os === "android" ? "OK" : "Dismiss"}
        okEnabled={!view.input || reply.value.length > 0}
        onCancel={onClose}
        onOk={() => (view.input ? void send() : onClose())}
      />
      {view.input && <Keys os={sim.os} onKey={(k) => (k === "↵" ? reply.value && void send() : reply.key(k))} />}
    </div>
  );
}
