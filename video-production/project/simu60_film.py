# Simu Desk Live — the one-minute cut for Burn the Chat ("a demo video of about a minute")
import film, music
L = "/home/claude/simu/record/out/simu-desk-live.mp4"
C = "/home/claude/simu/record/out/simu-copilot.mp4"
OUT = "/home/claude/film/simu60"
th = film.Theme("#0B2A20", "#04110C", "#F5B83D", ink="#FFFFFF", sub="#B9D3C7", glow="#1E7A55")
f = film.Film("simu60", OUT, th, music=lambda d: music.warm(d))
vo = lambda k: f"{OUT}/vo_{k}.wav"
L_PANES = [((0, 60, 1380, 800), (40, 66, 1300, 754)), ((1405, 110, 500, 970), (1388, 74, 480, 932))]
DESK_ZOOM, PHONE_ZOOM = (0, 70, 980, 690), (1400, 105, 500, 975)
C_LEFT = (0, 52, 1470, 778)
C_PANES = [(C_LEFT, (40, 90, 1300, 688)), ((1490, 95, 415, 870), (1404, 70, 450, 943))]

f.card(["Simu Desk", "Live"], 4.6, kicker="Burn the Chat · OpenUI", foot="The AI front desk for safari lodges", vo=(0.3, vo("a")))
f.clip(L, 2.0, 10.8, panes=L_PANES, caption=("A guest calls the lodge", "The AI receptionist answers on a real phone line"), vo=(0.2, vo("b")))
f.clip(L, 34.0, 44.6, crop=DESK_ZOOM, caption=("The desk screen builds itself", "Rooms and prices, streamed live in OpenUI Lang"), push=0.04)
f.clip(L, 95.0, 103.8, panes=L_PANES, caption=("Booked, and the deposit is on its way", "An M-Pesa prompt on the guest's phone, mid-call"))
f.clip(L, 103.8, 118.2, crop=PHONE_ZOOM, speed=2.2, gain=0.0, vo=(0.1, vo("d")), push=0.05)
f.card(["Co-Pilot mode"], 3.8, kicker="New", foot="Staff talk. The AI listens and drives the desk.", vo=(0.2, vo("e")))
f.clip(C, 1.8, 7.0, panes=C_PANES, caption=("Staff call the guest from the desk phone", "The guest's phone rings. The co-pilot listens."))
f.clip(C, 22.9, 28.6, crop=C_LEFT, gain=0.0, vo=(0.2, vo("f")), push=0.05)
f.clip(C, 43.6, 47.6, crop=C_LEFT, caption=("Staff tap. The co-pilot does it.", "Holds the room, sends the deposit, texts the guest"), push=0.05)
f.clip(C, 54.0, 61.0, panes=C_PANES)
f.card(["Simu Desk Live"], 4.8, kicker="#BurnTheChat", foot="Real calls on Africa's Talking · 21 mobile-money networks · Co-Pilot for staff · built with OpenUI", vo=(0.3, vo("g")))
total = f.render(f"{OUT}/simu-desk-live-60s.mp4", music_gain=0.26, duck_to=0.3)
print("film", round(total, 1))
