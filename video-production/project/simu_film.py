# Simu Desk Live — the Burn the Chat film: the AI receptionist call, then Co-Pilot mode, with voiceover.
import sys
from PIL import Image
import film, music

L = "/home/claude/simu/record/out/simu-desk-live.mp4"
C = "/home/claude/simu/record/out/simu-copilot.mp4"
OUT = "/home/claude/film/simu"
th = film.Theme("#0B2A20", "#04110C", "#F5B83D", ink="#FFFFFF", sub="#B9D3C7", glow="#1E7A55")
f = film.Film("simu", OUT, th, music=lambda d: music.warm(d))
vo = lambda k: f"{OUT}/vo_{k}.wav"

# Receptionist take (page zoomed 1.2): left = desk + desk phone + transcript, right = guest phone
L_LEFT, L_PHONE = (0, 60, 1380, 800), (1405, 110, 500, 970)
L_PANES = [(L_LEFT, (40, 66, 1300, 754)), (L_PHONE, (1388, 74, 480, 932))]
DESK_ZOOM = (0, 70, 980, 690)
PHONE_ZOOM = (1400, 105, 500, 975)
# Co-Pilot take (no zoom)
C_LEFT, C_PHONE = (0, 52, 1470, 778), (1490, 95, 415, 870)
C_PANES = [(C_LEFT, (40, 90, 1300, 688)), (C_PHONE, (1404, 70, 450, 943))]
C_DESKPHONE = (1135, 50, 340, 760)

f.card(["Simu Desk", "Live"], 5.6, kicker="Burn the Chat · OpenUI", foot="The AI front desk for safari lodges", vo=(0.5, vo("a")))
f.clip(L, 0.4, 10.8, panes=L_PANES, caption=("A guest calls the lodge", "The AI receptionist answers on a real phone line"), vo=(0.3, vo("b")), gain=1.0)
f.clip(L, 16.6, 21.0, panes=L_PANES)
f.clip(L, 21.2, 29.2, crop=DESK_ZOOM, speed=1.6, gain=0.0, vo=(0.05, vo("c")), push=0.05)
f.clip(L, 32.1, 44.8, crop=DESK_ZOOM, caption=("The desk screen builds itself", "Rooms and prices, streamed live in OpenUI Lang"), push=0.04)
f.clip(L, 46.2, 50.3, panes=L_PANES)
f.clip(L, 95.0, 103.8, panes=L_PANES, caption=("Booked, and the deposit is on its way", "An M-Pesa prompt on the guest's phone, mid-call"))
f.clip(L, 103.8, 118.2, crop=PHONE_ZOOM, speed=1.45, gain=0.0, vo=(0.2, vo("d")), push=0.05)
f.clip(L, 118.2, 121.0, panes=L_PANES)
f.card(["Co-Pilot mode"], 4.8, kicker="New", foot="Staff talk. The AI listens and drives the desk.", vo=(0.4, vo("e")))
f.clip(C, 1.8, 7.0, panes=C_PANES, caption=("Staff call the guest from the desk phone", "The guest's phone rings. The co-pilot listens."))
f.clip(C, 7.0, 19.6, panes=C_PANES)
f.clip(C, 22.9, 28.6, crop=C_LEFT, gain=0.0, vo=(0.2, vo("f")), push=0.05)
f.clip(C, 30.3, 43.6, panes=C_PANES)
f.clip(C, 43.6, 47.6, crop=C_LEFT, caption=("Staff tap. The co-pilot does it.", "Holds the room, sends the deposit, texts the guest"), push=0.05)
f.clip(C, 54.0, 63.4, panes=C_PANES)
f.card(["Simu Desk Live"], 6.6, kicker="#BurnTheChat", foot="Real calls on Africa's Talking · 21 mobile-money networks · Co-Pilot for staff · built with OpenUI", vo=(0.4, vo("g")))

total = f.render(f"{OUT}/simu-desk-live-film.mp4", music_gain=0.26, duck_to=0.3)
print("film", round(total, 1), "s")
