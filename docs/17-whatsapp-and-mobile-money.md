# 17 · WhatsApp calls and mobile-money deposits

Both are set up per lodge, by the owner, under **Connections → WhatsApp and payments**. Each lodge uses its
own WhatsApp number and its own merchant accounts; keys are stored encrypted on the server (`SECRET_KEY`, see
[09-reference](09-reference.md)) and only shown masked.

| | What guests get | Where it works |
|---|---|---|
| **WhatsApp calls** | Tap the call button in the lodge's WhatsApp chat; the same receptionist answers, books, and sends the confirmation back on WhatsApp. | Any country. Free for the guest and the lodge. |
| **MTN MoMo** | A payment request for the deposit on their phone while still on the call; they approve it with their PIN. | Rwanda (078, 079) and Uganda (076, 077, 078, 039). |
| **Airtel Money** | The same, from Airtel. | Rwanda (072, 073), Uganda (070, 074, 075), Tanzania (068, 069, 078). |

Kenyan lodges connect their own M-Pesa till or paybill the same way; the server's own M-Pesa keys only collect for
a server that belongs to one lodge. Rwandan lodges can instead connect a payment gateway (IremboPay or Paypack),
and WhatsApp messages are answered in any language: see [19](19-payments-and-whatsapp-chat.md). Deposits always go
straight to the lodge's own account. Guests whose number isn't on a connected network are texted how to pay, as
before.

**Nothing changes until a connection succeeds.** A WhatsApp number, MTN MoMo or Airtel Money account that is only
saved, or whose last connect/test failed, is ignored: calls to that WhatsApp number are refused, guests get SMS,
no call link is shown or texted, and deposits are texted for the owner to collect.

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

### Call link and QR code

Once WhatsApp is connected the card shows the lodge's call link (`https://wa.me/call/<number>`), a QR code for it,
a printable A5 poster, an SVG download and a ready-made "Call us free on WhatsApp" button for the lodge's own
website. Booking confirmations that go by SMS end with the link, so guests find the free line without being told.

### Deposits inside WhatsApp (payment buttons)

WhatsApp's own payments aren't available in Rwanda, Uganda or Kenya, so the money still moves through MTN MoMo,
Airtel Money or M-Pesa. What WhatsApp adds is the conversation around it. After a WhatsApp call, the confirmation
arrives in the guest's WhatsApp chat with reply buttons:

* **Resend request** sends the payment request again (or, if one went out in the last minute, reminds them to
  check their phone).
* **Another number** asks which number to pay from; the guest types it ("0788 555 666"), Simu Desk checks it's
  on a connected network and sends the request there. Handy when the WhatsApp number isn't the MoMo number.
* A guest whose own number can't be charged (a foreign WhatsApp number) gets one button per connected network
  instead, then types the local number to pay from.

A failed payment comes back with the same buttons. Only the guest who made the booking can use its buttons.

To turn this on, add the Meta **app secret** to the WhatsApp connection, then in the Meta app under
*WhatsApp → Configuration* paste the **Callback URL** and **Verify token** shown on the card and subscribe to
the `messages` field. The card shows *Payment buttons: On* once Meta has verified the address. Every delivery is
checked against Meta's signature (`X-Hub-Signature-256`); unsigned ones are refused.

### What the server needs

* A **domain name** for the server (`PUBLIC_BASE_URL`, or `WHATSAPP_SIP_HOST` if Meta should use another one).
* **TCP 5061 open** to the internet (`install.sh` opens it with ufw; open it in your cloud firewall too).
* The **UDP RTP range** already used by the SIP phone (`SIP_RTP_PORT_MIN`–`MAX`) and `SIP_PUBLIC_IP`.
* A **TLS certificate** for that domain. With the deploy stack (`deploy/docker-compose.yml`) the `certs` service
  copies Caddy's Let's Encrypt certificate to `/data/tls/` within ten minutes of HTTPS going live, and again
  after each renewal; Simu Desk picks it up by itself. Elsewhere, set `WHATSAPP_TLS_CERT` and
  `WHATSAPP_TLS_KEY` to PEM files.

The Connections page says whether the listener is ready and why not. `WHATSAPP_SIP_PORT=0` switches it off.

The AWS and Azure templates open TCP 5061 for you; on other clouds add an inbound TCP 5061 rule yourself.

**On a laptop (showcase, ngrok or Cloudflare tunnels)** WhatsApp calls can't work: a web tunnel only carries
HTTPS, and Meta needs TCP 5061 with a certificate for a fixed name. The card says so, and everything else,
including MoMo and Airtel deposits in their test accounts, works locally.

**Updating a production server:** push to `main` (CI builds the image), then on the server
`sudo bash /opt/simu-desk/deploy/install.sh --update`. That pulls the new image, starts the `certs` service and
opens 5061 in ufw. Lodges that don't connect WhatsApp or mobile money see no difference.

### In the operator console

Each install's lodges show which optional connections they use (WhatsApp, MTN MoMo, Airtel) and how many
WhatsApp calls came in this month. Nothing set up is normal. An install is flagged only when a connection a lodge
set up starts failing, or WhatsApp is connected but the server isn't listening. Only states are reported, never
numbers or keys.

### What the owner needs from Meta

1. The WhatsApp number on the **Cloud API** (WhatsApp Manager), not the WhatsApp Business app.
2. A **verified business** in Meta Business Suite, and the Meta app in Live mode.
3. A **System User token** with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. The number's **Phone number ID**.

Meta decides which numbers can use calling: it needs a messaging limit of at least 2,000. If it refuses, the page
shows Meta's own message.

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
| `src/channels/whatsapp.ts` | Graph API: connect, SIP password, WhatsApp texts and buttons, call link, webhook checks |
| `src/channels/whatsapp-inbound.ts` | Guests' button presses and typed numbers for deposits |
| `src/lib/qr.ts` | QR codes as SVG |
| `src/voice/whatsapp/server.ts` | SIP-over-TLS listener, digest auth, SRTP media, hand-off to the voice brain |
| `src/voice/sip/srtp.ts` | SRTP with AES-CM and HMAC-SHA1-80 (RFC 3711), SDES keys (RFC 4568) |
| `src/web/pages/connections.ts` | The Connections cards and their routes |
| `tests/whatsapp.test.ts`, `tests/mobilemoney.test.ts` | End-to-end tests against fake Meta, MTN and Airtel |
