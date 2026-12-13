# 22 · The owner's to-do list, lodge rules and the map pin

## To do

**To do** (under Front desk, with a count when something is open) is where the receptionist leaves what needs the
owner. Each item is also on **Today → Needs you**, and the owner gets a text when it's added.

| Item | Comes from | Buttons |
|---|---|---|
| **Call back** | A guest asked for the owner on a call, WhatsApp or the web; or tapped something on their screen after the call ended | Call, ask the receptionist to call, Done |
| **New booking to approve** | New bookings set to *Ask me first* | Approve (confirms, texts the guest, asks for the deposit) · Decline (frees the room, texts the guest) |
| **Change to approve** | Changes set to *Ask me first* | Approve (moves the booking if still free) · Decline |
| **Cancellation to approve** | Cancellations set to *Ask me first* | Approve (cancels, texts the guest) · Decline |
| **Refund to decide** | Any cancelled booking whose deposit was paid | Refund sent · No refund (Simu Desk never sends money) |

Asks from the same number within half an hour are one item, so a guest who asks twice doesn't produce two texts.
Acting on a booking directly (Bookings → Confirm, Cancel, Change) settles its requests too.

### Asking for the owner

| Where the guest is | What happens |
|---|---|
| Step-by-step phone call, owner's phone set, **not** forwarding to Simu Desk | The call is put through (`<Dial>` from the lodge number). If the owner answers, the to-do closes itself with the talk time; if not, the owner gets a text to call back and it stays open |
| Owner's phone forwards missed calls to Simu Desk | Never dialled (it would loop back): text and to-do |
| Natural-voice (realtime) call, WhatsApp, web, guest screen | Text and to-do; the guest is told the owner will call back |
| No owner phone | The guest is told the message is noted; it's on the to-do list |

## Rules and approvals

**Receptionist → Rules and approvals**:

* **Cancellation policy**: read to every guest who wants to cancel, before anything is cancelled. Empty means
  the answer to the cancellation question under *What it knows* is used.
* **What the receptionist may do on its own**, for new bookings, changes and cancellations: *Receptionist does
  it* or *Ask me first*. With *Ask me first* a new booking keeps the room off sale until you decide, and no
  deposit is asked for; a change is checked (the dates must be free) but not held.
* **Refunds**: *Follow my policy* (the guest is told what the policy gives back) or *I decide each one* (nothing
  is promised). Either way the refund goes on the to-do list.

Rules take effect on the receptionist's next step, even in a conversation already going. Lodge staff using
Co-Pilot on a live call aren't held by them.

## Map pin

**What it knows → Lodge facts → Map pin** takes a share link from Google Maps, Apple Maps, Bing Maps,
OpenStreetMap or Waze, or coordinates (`-0.7754, 36.3622` becomes a Google Maps link). Other links are refused so
a typo isn't texted to every guest. The pin goes with the directions in booking confirmations and whenever a guest
asks the receptionist to text the way.
