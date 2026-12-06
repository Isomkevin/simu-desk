# 19 · Who gets paid, payment gateways, and WhatsApp messages in any language

Three things in this guide:

1. **Simu Desk never holds guests' money.** Every deposit goes straight to an account the lodge owns.
2. **Payment gateways (Rwanda): IremboPay and Paypack.** One account covers MTN MoMo and Airtel Money, and
   IremboPay also takes cards, so foreign guests can pay a deposit.
3. **WhatsApp messages in any language.** Guests who write to the lodge's WhatsApp number get an answer from the
   receptionist in the language they write in.

All three are set up per lodge under **Connections → WhatsApp and payments**, and all are optional.

---

## 1. Who gets paid

A deposit request always names one of the lodge's own accounts as the payee:

| Rail | Where the money lands |
|---|---|
| M-Pesa (Kenya) | The lodge's own till (Buy Goods) or paybill |
| MTN MoMo, Airtel Money | The lodge's own merchant (Collection) account with the operator |
| IremboPay, Paypack | The lodge's own merchant account with the gateway |

Nothing passes through an account belonging to LESOM or whoever runs the server. Collecting money into one account
and paying lodges out would make the server operator a payment service provider, which needs a licence (Central
Bank of Kenya, National Bank of Rwanda). The code holds this in place:

* Payment accounts live in each lodge's connections (`src/connections.ts`), stored encrypted.
* **The server's own M-Pesa keys** (`MPESA_*` in `.env`) are only for a server that belongs to one lodge. They collect
  for the lodge named in `MPESA_LODGE` (its id or slug), or, when that's empty, for the only lodge on the server.
  With several lodges they collect for nobody: lodges without their own M-Pesa connection get the deposit texted and
  collect it themselves. Demo mode (`MPESA_MODE=demo`) moves no money and applies to every lodge.
* There are **no server-wide keys** for MTN MoMo, Airtel Money, Paypack or IremboPay at all.
* `tests/payee.test.ts` checks it: one lodge uses the server keys; a second lodge stops them; `MPESA_LODGE` names the
  owner; a lodge's own M-Pesa connection makes Daraja pay that lodge's till with its own keys.

Settings → Connections → Services shows what the server's own M-Pesa keys do on this server.

### M-Pesa per lodge

A Kenyan lodge can connect its own Daraja app:

| Field | |
|---|---|
| Account | Sandbox or Live |
| Account type | **Till** (Buy Goods: `CustomerBuyGoodsOnline`) or **Paybill** (`CustomerPayBillOnline`) |
| Business short code | Till: the store (head office) number. Paybill: the paybill number. |
| Till number | Till only: where guests pay (PartyB). |
| Consumer key / secret | From the app on developer.safaricom.co.ke |
| Passkey | Safaricom emails it when the short code goes live |

**Test** signs in to Daraja. The callback is the usual `/payments/mpesa/callback`.

---

## 2. Payment gateways: IremboPay and Paypack (Rwanda)

Most small lodges won't go through MTN's and Airtel's own approval separately. A gateway is one sign-up and one
set of keys for both networks, for a higher fee per payment. A lodge's own MTN MoMo or Airtel Money account, if
connected, is still used first for its own network.

| | IremboPay | Paypack |
|---|---|---|
| MTN MoMo and Airtel Money numbers | Payment request on the phone | Payment request on the phone |
| Anyone else (foreign guests) | **Payment link**: card, mobile money or bank | Texted how to pay, as before |
| Currencies | RWF, USD, EUR, GBP (set by the payment account) | RWF |
| Lodge needs | Payment account identifier, a product ("Booking deposit") code, secret key | Application ID and secret; webhook secret optional |

### How a deposit goes

**IremboPay.** Simu Desk creates an invoice for the deposit (`POST /payments/invoices`, `X-API-Version: 3`) with
the lodge's product code. For a Rwandan MTN or Airtel number it then sends a payment request to the phone
(`POST /payments/transactions/initiate`). Any other number, or a phone request that can't go out, gets the
invoice's payment page in the confirmation text: *"Pay the RWF 30,000 deposit by card, mobile money or bank here:
https://…"*. The owner's alert says a payment link was sent. Simu Desk reads the invoice (`GET
/payments/invoices/{n}`) until it's `PAID`: every 10 seconds for 5 minutes after a phone request, and every minute
for two hours for a payment link. A link isn't a failure when the guest takes longer: IremboPay's callback still
marks it paid. Paste the **Callback URL** from the card into the IremboPay portal.

**Paypack.** Simu Desk sends a `cashin` (`POST /transactions/cashin`) for the guest's number and checks
`/transactions/find/{ref}` (and the processed event) until it's successful or failed. Add a webhook in Paypack with
the **Webhook address** from the card, in the same mode (live or development). Paypack pings the address with HEAD
before each delivery; Simu Desk answers it.

As with MTN and Airtel, **callbacks are never trusted**: they only make Simu Desk ask the gateway itself. The guest
is told the network they're paying with ("approve the MTN MoMo request"), not the gateway's name; the owner sees
both ("PAID by MTN MoMo through Paypack").

`MOBILE_MONEY_MODE=demo` simulates both gateways. `PAYPACK_BASE_URL` and `IREMBOPAY_BASE_URL` point them elsewhere
(tests, a proxy). `PAYMENT_LINK_POLL_MS` sets how often a payment link is checked.

---

## 3. WhatsApp messages in any language

On the phone, the receptionist sticks to the languages a lodge has switched on, because each needs a voice, fixed
phrases and review. In writing, Gemini reads and writes far more languages. So on WhatsApp, a guest can write in
German, Mandarin, Arabic, Kinyarwanda or anything else and get an answer in that language.

* **What it does:** answers questions, checks availability, holds and confirms bookings, changes and cancellations,
  and deposits, with the same rules and tools as the phone.
* **Language:** East African languages are recognised locally; anything else is identified by Gemini. The
  receptionist is told which language to write in. Languages the lodge's phone line also speaks keep their usual
  route (Kinyarwanda through translation when `TRANSLATE_API_KEY` is set).
* **Texts afterwards:** confirmations, receipts and changes go back on WhatsApp. For a language Simu Desk has no fixed
  texts for, they're written in English and translated before sending.
* **For the owner:** each conversation is under **Calls** as "WhatsApp chat with …", with a translation of every
  message into the lodge's language (Settings → Language). If the guest asks for the owner, the owner gets an alert.
* **Switching it off:** the WhatsApp card has **Stop answering messages**. Messages are then logged under Calls and
  the owner is told once per conversation; nobody answers automatically.
* **Limits:** answering uses the same guardrails as calls (the AI switch, budgets, used-up keys). When the AI can't
  answer, the owner is told instead.

It needs the WhatsApp webhook (the same one the payment buttons use): the Meta app secret saved on the card, and the
Callback URL and Verify token pasted into the Meta app, subscribed to `messages`. Replies go out inside WhatsApp's
24-hour window, which the guest's own message opens, so no message templates are needed.

---

## Files

| | |
|---|---|
| `src/payments/payee.ts` | Who the server's own M-Pesa keys collect for; the "never holds money" rule |
| `src/payments/mpesa.ts` | Daraja STK push with the lodge's or the server's keys; till or paybill |
| `src/payments/gateways.ts` | IremboPay and Paypack clients, status checks, signature check |
| `src/payments/mobilemoney.ts` | `collectorFor`: the lodge's own operator account first, then a gateway |
| `src/flows.ts` | Deposit requests, payment links, polling, results |
| `src/channels/whatsapp-chat.ts` | WhatsApp messages answered by the receptionist; translations for the owner |
| `src/lang/anylang.ts` | Naming the language a message is in; translating into any language |
| `tests/payee.test.ts`, `tests/gateways.test.ts`, `tests/whatsapp-chat.test.ts` | Against fake Daraja, Paypack, IremboPay and Meta |
