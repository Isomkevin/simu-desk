# 17 · WhatsApp calls and mobile-money deposits

Both are set up per lodge, by the owner, under **Connections → WhatsApp and mobile money**. Each lodge uses its
own WhatsApp number and its own merchant accounts; keys are stored encrypted on the server (`SECRET_KEY`, see
[09-reference](09-reference.md)) and only shown masked.

| | What guests get | Where it works |
|---|---|---|
| **WhatsApp calls** | Tap the call button in the lodge's WhatsApp chat; the same receptionist answers, books, and sends the confirmation back on WhatsApp. | Any country. Free for the guest and the lodge. |
| **MTN MoMo** | A payment request for the deposit on their phone while still on the call; they approve it with their PIN. | Rwanda (078, 079) and Uganda (076, 077, 078, 039). |
| **Airtel Money** | The same, from Airtel. | Rwanda (072, 073), Uganda (070, 074, 075), Tanzania (068, 069, 078). |

Kenyan lodges keep M-Pesa (Daraja, server-wide). Guests whose number isn't on a connected network are texted how
to pay, as before.

---

## WhatsApp calls

### How it works

```
guest's WhatsApp ─► Meta ─SIP over TLS (5061)─► Simu Desk ─SRTP (SDES)⇄─► the lodge's voice brain
```

Simu Desk uses the WhatsApp Cloud API's **SIP mode**. When the owner presses **Save and connect**, Simu Desk:

1. checks the token and that the phone number ID really belongs to the number entered;
2. switches calling on for the number, with SIP pointing at this server (`<your domain>:5061`) and SDES key exchange;
3. reads back the SIP password Meta generates (`include_sip_credentials=true`) and stores it encrypted.

For each call Meta opens a TLS connection and sends an INVITE. Simu Desk answers with a digest challenge (407),
Meta repeats the INVITE with the SIP password, and Simu Desk answers with G.711 over SRTP
(AES_CM_128_HMAC_SHA1_80). Audio starts at once, which is also the first SRTP packet Meta waits for. Calls show
under **Calls** as "WhatsApp call from …".

For 24 hours after a WhatsApp call, that guest's texts (confirmation, deposit, changes, cancellations) go on
WhatsApp, which is inside WhatsApp's customer-service window. If WhatsApp refuses one, it falls back to SMS.
Messages shows which channel each went on. Texts to the owner stay on SMS.

### What the server needs

* A **domain name** for the server (`PUBLIC_BASE_URL`, or `WHATSAPP_SIP_HOST` if Meta should use another one).
* **TCP 5061 open** to the internet (`install.sh` opens it with ufw; open it in your cloud firewall too).
* The **UDP RTP range** already used by the SIP phone (`SIP_RTP_PORT_MIN`–`MAX`) and `SIP_PUBLIC_IP`.
* A **TLS certificate** for that domain. With the deploy stack (`deploy/docker-compose.yml`) the `certs` service
  copies Caddy's Let's Encrypt certificate to `/data/tls/` within ten minutes of HTTPS going live, and again
  after each renewal; Simu Desk picks it up by itself. Elsewhere, set `WHATSAPP_TLS_CERT` and
  `WHATSAPP_TLS_KEY` to PEM files.

The Connections page says whether the listener is ready and why not. `WHATSAPP_SIP_PORT=0` switches it off.

### What the owner needs from Meta

1. The WhatsApp number on the **Cloud API** (WhatsApp Manager), not the WhatsApp Business app.
2. A **verified business** in Meta Business Suite, and the Meta app in Live mode.
3. A **System User token** with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. The number's **Phone number ID**.

Meta decides which numbers can use calling. If it refuses, the page shows Meta's own message.

---

## MTN MoMo and Airtel Money

### The flow

1. The guest confirms on the call. If their number is MTN (or Airtel) and the lodge connected that account, Simu
   Desk asks the operator to send them a payment request for the deposit, and the receptionist tells them to
   approve it with their PIN.
2. Simu Desk asks the operator for the result every 10 seconds for up to 5 minutes
   (`MOBILE_MONEY_POLL_MS`, `MOBILE_MONEY_POLL_MAX_MS`), and also as soon as the operator calls back.
3. **Callbacks are never trusted.** They only make Simu Desk ask the operator itself; a forged "SUCCESSFUL"
   changes nothing.
4. Paid: the booking shows the operator's transaction ID, the guest gets a receipt text, the owner a text.
   Declined or no answer: the guest is told and the owner sees it on Today. A payment that succeeds after Simu
   Desk stopped waiting is still recorded when the operator calls back.
5. Requests left pending when the server restarts are picked up again at boot.

### MTN MoMo

* **Trying it:** sign up at MTN's MoMo developer portal (Rwanda: momodeveloper.mtn.co.rw), subscribe to
  *Collection*, paste the primary key with *Account: Sandbox*, and save: Simu Desk makes the sandbox API user and
  key for you. The sandbox only takes EUR and play money.
* **Live:** MTN gives you an API user, API key, Collection subscription key and a country code
  (`mtnrwanda`, `mtnuganda`). The API address defaults to `https://proxy.momoapi.mtn.co.rw` for Rwanda and
  `https://proxy.momoapi.mtn.com` elsewhere; override it if MTN gives you another.
* The callback link is sent with each request when the server has a public HTTPS address. If MTN rejects it
  (callback host not registered with the API user), Simu Desk retries without one and relies on checking.

### Airtel Money

* Create an app at developers.airtel.africa with the *Collection* product for your country. UAT (test) keys work
  at once; Airtel reviews the app before giving live keys.
* Paste the **callback link** shown on the card into the app's settings.
* Airtel takes the number without its country code; Simu Desk does that.

### Testing locally

`MOBILE_MONEY_MODE=demo` approves every request after about six seconds without calling MTN or Airtel, for
demos on a laptop. Leave it unset on a real server.

---

## Files

| | |
|---|---|
| `src/connections.ts` | Per-lodge connection store (`lodge_connections`), field specs, encrypted secrets |
| `src/payments/mobilemoney.ts` | Operator detection, MTN MoMo and Airtel Money clients, status checks |
| `src/flows.ts` | `depositMethod`, requests, polling (`watchDeposit`), `checkDeposit`, idempotent results |
| `src/channels/whatsapp.ts` | Graph API: connect, SIP password, WhatsApp texts |
| `src/voice/whatsapp/server.ts` | SIP-over-TLS listener, digest auth, SRTP media, hand-off to the voice brain |
| `src/voice/sip/srtp.ts` | SRTP with AES-CM and HMAC-SHA1-80 (RFC 3711), SDES keys (RFC 4568) |
| `src/web/pages/connections.ts` | The Connections cards and their routes |
| `tests/whatsapp.test.ts`, `tests/mobilemoney.test.ts` | End-to-end tests against fake Meta, MTN and Airtel |
