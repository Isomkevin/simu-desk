// Seeds a demo lodge so a fresh install answers calls immediately.
// Run directly with `bun src/seed.ts`, or automatically on first boot when the database is empty.
import { config } from "./config";
import { faqs, properties, roomTypes } from "./repo";
import { normalizePhone } from "./lib/util";

export function seedDemo(opts: { atNumber?: string; ownerPhone?: string } = {}): number {
  const existing = properties.bySlug("kijani-lakeview-cottages");
  if (existing) return existing.id;

  const id = properties.create({
    name: "Kijani Lakeview Cottages",
    slug: "kijani-lakeview-cottages",
    at_number: normalizePhone(opts.atNumber ?? config.at.phoneNumber),
    owner_name: "Wanjiku",
    owner_phone: normalizePhone(opts.ownerPhone ?? process.env.DEMO_OWNER_PHONE ?? ""),
    location: "Moi South Lake Road, Naivasha",
    description:
      "A family-run lodge of six cottages on the shores of Lake Naivasha, 15 minutes from Hell's Gate National Park. Quiet, green, with home-cooked meals.",
    directions:
      "From Naivasha town take Moi South Lake Road for 12 km. We are on the left, 300 m after the Kongoni junction, with a green Kijani sign. A matatu to Kongoni stops at our gate.",
    checkin_time: "14:00",
    checkout_time: "10:00",
    deposit_percent: 30,
    currency: "KES",
    ai_enabled: 1,
    // Demo: Wanjiku's own phone forwards calls she can't answer to the Simu Desk number.
    forwarding_enabled: 1,
    ring_seconds: 20,
    auto_callback: 1,
  });
  // A map pin for the directions texts (fictional spot on the South Lake Road).
  properties.update(id, { map_link: "https://maps.google.com/?q=-0.7754,36.3622" });

  roomTypes.create({
    property_id: id,
    name: "Garden Cottage",
    description: "Double bed, private bathroom with hot shower, veranda facing the garden.",
    capacity: 2,
    price_per_night: 4500,
    total_units: 3,
  });
  roomTypes.create({
    property_id: id,
    name: "Lake View Cottage",
    description: "King bed, lake views, fireplace and private veranda.",
    capacity: 2,
    price_per_night: 7500,
    total_units: 2,
  });
  roomTypes.create({
    property_id: id,
    name: "Family Banda",
    description: "One double and two single beds, kitchenette, sleeps four.",
    capacity: 4,
    price_per_night: 9800,
    total_units: 1,
  });

  const qa: [string, string][] = [
    ["Is breakfast included?", "Yes. Full breakfast is included in every room rate, served 7 to 10 am."],
    ["Do you serve lunch and dinner?", "Yes, home-cooked lunch is KES 1,200 and dinner is KES 1,500 per person. Please order by 4 pm for dinner."],
    ["How do I pay?", "A 30% deposit by M-Pesa secures the booking. The balance is paid on arrival by M-Pesa or cash."],
    ["What is the cancellation policy?", "Free cancellation up to 72 hours before arrival. After that the deposit is not refundable, but we can move your dates once."],
    ["Is there WiFi?", "Yes, free WiFi in all cottages and the dining area."],
    ["Is there parking?", "Yes, free secure parking inside the compound with a night guard."],
    ["Are children welcome?", "Yes. Children under 5 stay free. The Family Banda is best for families."],
    ["Are pets allowed?", "Sorry, we do not allow pets because of the wildlife on the property."],
    ["What activities are nearby?", "Boat rides to Crescent Island, cycling in Hell's Gate, and bird walks along the lake. We can arrange boat rides from KES 1,500 per person."],
    ["Do you offer airport or town pickup?", "We can arrange pickup from Naivasha town for KES 1,000. JKIA pickup is KES 9,000 per car and must be booked a day ahead."],
  ];
  for (const [q, a] of qa) faqs.create(id, q, a);
  return id;
}

if (import.meta.main) {
  const id = seedDemo();
  console.log(`Seeded demo property #${id} (Kijani Lakeview Cottages).`);
}
