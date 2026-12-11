# Simu Desk Live — Burn the Chat entry (OpenUI)

A phone call to the lodge, burned into two interfaces while it happens.

- **Desk screen** (left): what the lodge's staff need at this moment of the call. Who is calling and why, then the rooms free for their dates, the quote, the held booking, the deposit, and confirmation. It changes as the call moves on, and its buttons ("Take over the call", "Offer 10% off") go straight to the AI receptionist.
- **Guest screen** (on the caller's phone): sent during the call. Rooms to tap, the booking to confirm, the deposit status, then the confirmation. A tap on the phone reaches the receptionist, who answers out loud.

Nobody types. The conversation is a phone call; both screens are OpenUI Lang written by Gemini and streamed into OpenUI's React renderer.

## Run it

```bash
bun install
bun run burn:build        # bundles burn-ui/ into src/web/assets/burn/
bun run dev
```

Open **http://localhost:3000/dashboard/burn** (dashboard login, or **Live call** in the sidebar). Needs a Gemini key (the same one the voice receptionist uses) and the browser's microphone. For a demo, set `MPESA_MODE=demo` or leave M-Pesa unconnected: the deposit prompt goes to the on-screen phone either way.

## The phone emulator

The right-hand phone replaces a real handset, so no phone number is needed:

- **Phone**: dial the lodge. The browser's microphone streams to a normal Simu Desk voice session over a WebSocket (`/web-call`), using the lodge's own voice brains, tools, bookings and owner summary. The keypad sends DTMF.
- **Messages**: every text Simu Desk sends to the emulator's number arrives here instead of going out over Africa's Talking.
- **The lodge's screen**: a notification opens the guest screen in a browser view on the phone.
- **M-PESA prompt**: the deposit request appears as the SIM toolkit prompt. Enter any 4-digit PIN to approve it; the booking is marked paid and both screens update.

The real phone line is untouched: calls on the lodge's number work as before.

## How it works

| Piece | File |
| --- | --- |
| Browser call ⇄ voice session | `src/burn/webcall.ts` |
| Call state, screen generation, SSE events | `src/burn/hub.ts` |
| Prompts from OpenUI's component library (edit mode for updates) | `src/burn/prompt.ts` |
| Streaming Gemini with the server's key switching | `src/burn/stream.ts` |
| Texts and deposit prompts routed to the emulator | `src/burn/bus.ts`, `src/channels/sms.ts`, `src/flows.ts` |
| Routes | `src/burn/routes.ts` |
| Page: desk, phone, streaming renderer | `burn-ui/` |

After each step of the call (the caller's words, a booking tool, a text, a payment, a tap) the hub asks the model for each screen. The first screen streams as a full program. Updates use OpenUI's **edit mode**: the model writes only the statements that changed, and the page merges each finished statement into the screen on display, so it changes piece by piece instead of being redrawn. The **</> OpenUI Lang** button shows the code being written.

## 60-second demo

1. *(0–5 s)* Both screens empty. "This is a lodge's AI receptionist. Watch what happens when a guest calls."
2. *(5–20 s)* Dial on the phone. "Hi, do you have a room for two, 20th to 22nd?" The desk builds the caller card, then the room table. A notification lands on the phone.
3. *(20–35 s)* Open it: the rooms are on the phone. Tap "Lake View Double". The receptionist says "Great choice…" and the booking appears on both screens.
4. *(35–50 s)* Tap Confirm. The M-PESA prompt appears; enter a PIN. The receptionist says the deposit came through; both screens flip to confirmed.
5. *(50–60 s)* Toggle **</> OpenUI Lang** to show the patches. "One phone call. Two interfaces. Zero typing."
