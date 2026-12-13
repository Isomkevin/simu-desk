# 23 · Simulator: test calls before guests call

**Settings → Simulator** (also step 5 of the Go-live checklist, *Test your receptionist*) lets the owner call the
receptionist from the on-screen phone on the **Live call** page before connecting a real number.

## What's real and what isn't

A test call runs the real receptionist, tools, rooms, prices and rules. What it makes is marked as a test
(`is_test` on calls, bookings, messages and to-dos) and kept apart:

| | On a test call |
|---|---|
| Bookings | Made and shown on the Simulator, **not** in Bookings, Calendar, Today or stats, and they never take a real room off sale |
| Guest texts | Shown on the on-screen phone; never sent over the network, even if the call has ended |
| Deposits | The on-screen M-Pesa prompt; after the call, a simulated payment. Never a real STK push |
| Owner alerts and call summary | Kept with the test; not texted or pushed to the owner |
| "Speak to the owner" | Kept with the test; not on To do |
| Ring-backs | None |
| AI usage | Real, and counted on Usage (the AI provider bills it) |

A real caller never finds a test booking, and a test call never finds a real one. **Clear test data** on the
Simulator removes every test call and what it made; real records are untouched. "Try it out" chats are unchanged
(they're *Test chats* under Calls).

## Then call the real number once

The Simulator can't check real SMS delivery, a real M-Pesa prompt or phone-line sound. When a test call ends the
Live call page says so, and the Simulator and checklist step *Point your number at Simu Desk and call it once*
ask the owner to ring the real number once from their own phone.
