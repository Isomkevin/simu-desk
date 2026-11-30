# 5. First real calls

Have the dashboard open at <http://localhost:3000/dashboard> while you test. It refreshes on its own when something happens.

## 5.1 Call the lodge

From **any phone except the owner's phone** (`DEMO_OWNER_PHONE`), dial your AT number (`AT_PHONE_NUMBER`).

What you'll hear depends on the mode:

| Mode | When | What it feels like |
|---|---|---|
| **Realtime** | SIP phone shows *registered* (log, or Connections page) | A natural conversation. You can interrupt it, and it replies in about a second. The dashboard sidebar shows *Realtime voice*. |
| **Turn-based** | No SIP, or SIP dropped | The AI greets you, you speak and pause, a short "Mmh, sawa" plays, then it answers. Dashboard pill: *turn-based voice*. |

## 5.2 Book a room (script)

Say, in Swahili or English (mixing is fine):

1. *"Habari, mna chumba Ijumaa hii hadi Jumapili kwa watu wawili?"* → it checks availability and quotes real prices.
2. *"Nataka Lake View Cottage. Jina langu ni Amina Otieno."* → it reads the booking back.
3. **Confirm:**
   - turn-based: **press 1** on the keypad (2 = change)
   - realtime: say *"Ndiyo, thibitisha"*
4. It gives you a reference like **SD-7K3Q**, letter by letter.

What happens next:
- **Dashboard**: the booking appears as *confirmed*, with the deposit *pending*.
- **M-Pesa**: in demo mode the deposit turns *demo paid* after about 6 s. In Daraja mode an STK prompt pops up on the caller's phone.
- **SMS**: the caller gets a confirmation (reference, dates, total, directions) and a deposit receipt. The owner gets a *NEW BOOKING* alert and a *deposit PAID* alert.
- **Hang up**: within a few seconds the owner gets a one-line **call summary SMS**, and **Recent calls** shows the full transcript.

## 5.3 Try the other things guests do

- *"Is breakfast included? How do I get there from Naivasha town?"* → answers from your FAQs and directions.
- *"Nataka kubadilisha booking yangu iwe wikendi ijayo"* → changes the booking (it finds it by your number) and texts the new details.
- *"Cancel my booking"* → mentions the cancellation policy, cancels, and texts both of you.
- *"I want a discount for a group of 15"* → passes you to the owner. With forwarding on, the owner gets an SMS asking them to call back instead.

## 5.4 Owner USSD menu (AT simulator)

1. Open <https://simulator.africastalking.com>, enter the **owner's phone number**, and launch.
2. Open **USSD** and dial your sandbox code (e.g. `*384*1234#`).
3. You'll see:
   ```
   Simu Desk - Kijani Lakeview Cottages
   1. Tonight's rooms
   2. Arrivals today
   3. Close rooms
   4. Reopen rooms
   5. AI desk: ON (turn off)
   6. Recent calls
   7. Missed-call setup
   ```
4. Try **3 → 1 (Tonight) → 2 (Lake View) → 2**. Both Lake View cottages are now closed tonight. Call again and ask for Lake View tonight: the AI offers other rooms or dates.

## 5.5 Web test console (no phone needed)

**Dashboard → Try it out** talks to the same AI with the same tools and books real bookings. Turn on *Read replies aloud* to hear them. Use it to practise, and as your **backup** if the phone network fails on stage.

## 5.6 Missed calls: AI picks up and rings back

You need **two phones**: the *owner* phone (`DEMO_OWNER_PHONE`) and a *guest* phone.

**A. AI picks up calls the owner misses**
1. Dashboard → **Receptionist → Missed calls**: make sure *Catch the calls you miss on your own phone* is switched on, then **Save**.
2. On the **owner phone**, dial the three codes shown there, one at a time (each shows a confirmation on screen):
   - `**61*<AT number>*11*20#`: forward if not answered within 20 s
   - `**67*<AT number>#`: forward if busy
   - `**62*<AT number>#`: forward if off or out of network
   (Or press **Text these codes to the owner**, or use USSD option 7.)
3. From the **guest phone**, call the **owner's normal number**. Let it ring without answering.
4. After about 20 s the call forwards and Simu Desk answers: *"Habari! Karibu… Wanjiku can't pick up right now — I'm the lodge's assistant…"*
5. The owner gets the call summary by SMS: *"Simu Desk call from +2547…: …"*

To turn forwarding off after the hackathon, dial **`##002#`** on the owner phone.

**B. Automatic ring-back**
1. From the guest phone, call the AT number and **hang up as soon as it answers**, without speaking.
2. About 45 s later (`CALLBACK_DELAY_SECONDS`) the guest phone rings from the lodge number: *"…returning your call — sorry we missed you."*
3. If the guest doesn't answer the ring-back, they get an SMS: *"sorry we missed your call! Call us back…"*
4. Dashboard → **Today → Missed calls** lists each one. Answered ring-backs add to the **recovered** count.

**C. Let the receptionist call**

Next to every **Call back** button (on a call, a booking, and missed guests on Today) there's **Let the
receptionist call**. Pick what it's for (finish their booking, answer their question, confirm their booking
details, something else), add a note if you like ("The Garden Cottage is free this weekend; you can offer late
check-out"), and choose now, in 30 minutes or tomorrow morning. The receptionist calls from your Simu Desk
number, says who it is and checks it's a good time, then does the job with the guest's last call and booking in
mind. It never offers prices or extras beyond your normal rates and your note.

![Have the receptionist call: purpose, a note, and when](ScreenShots/agent-sheet.png)

*Scheduling a receptionist call from a guest's call. The same sheet is on bookings and on Today.*

- Only between 8 am and 8 pm (`CALL_HOURS`); a later request waits for the morning.
- No answer: one more try 15 minutes later, then an SMS to the guest and a note to you.
- At most three such calls per guest a day; not to blocked numbers; not when the AI is paused or the allowance
  is used up.

The **Receptionist calls** tab on the **Calls** page lists every call you've asked for: what's coming up, with
**Change** (purpose, note, time), **Call now** and **Cancel**, and what's done, with the result (answered and
booked, no answer, couldn't call, cancelled), a link to the call and its summary. Remove finished ones from the
list with the bin. **New call** starts one for any number, and you can pick an exact time.

There's one ring-back per guest every 2 hours, none if the guest has already called back and spoken, and never to the owner's number. For the demo, set `CALLBACK_DELAY_SECONDS=10` in `.env` so the ring-back comes quickly on stage, then restart the server.

## 5.7 Call a guest back from the dashboard

1. Open the dashboard on its **HTTPS** address (the tunnel or your server, not `localhost`).
2. Tap the green **phone** button at the bottom right, or tap any guest's number on **Today**, **Calls** or a booking.
3. The first time, the browser asks to use the microphone: **Allow**.
4. Press **Call**. The guest's phone rings, showing the **lodge's AT number**, not yours. Use **Mute** and **Hang up** as on a normal phone.

If it says the phone couldn't start, check that `AT_API_KEY` and the lodge's AT number are set (**Settings**), and that the AT number's Voice callback URL points at this server: the browser call reaches the guest through that same callback.

✅ **Done when:** you've made a booking by phone, seen the SMS, used USSD, had a missed call picked up, and called a guest back from the dashboard.

Next: [6. Publish on the AT Marketplace →](06-marketplace.md)
