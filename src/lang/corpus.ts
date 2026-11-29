// Labelled guest utterances for language identification, speech-recognition prompts and conversation tests.
//
// PROVENANCE — read before trusting results:
//  • en, fr, sw lines were written by the Simu Desk team (sw lines follow wording heard on live Kenyan calls).
//  • rw lines were written WITHOUT a native speaker. They are good enough to test that the plumbing routes and
//    detects Kinyarwanda, not to prove the experience is natural. Native speakers replace or correct them
//    through the review kit (recorded clips land in data/review-clips with their reference text).
//
// `slots` are the facts a correct transcript must keep exactly (numbers, dates, names): the most expensive
// things to get wrong on a booking call.

export interface Utterance {
  key: string;
  lang: "en" | "sw" | "rw" | "fr";
  text: string;
  slots?: string[];
  /** Kind of hospitality content, for coverage. */
  topic: "greeting" | "availability" | "price" | "booking" | "name" | "phone" | "date" | "payment" | "amenity" | "directions" | "cancel" | "change" | "dietary" | "access" | "urgent" | "closing";
  reviewed: boolean;
}

const u = (lang: Utterance["lang"], key: string, topic: Utterance["topic"], text: string, slots?: string[], reviewed = lang !== "rw"): Utterance => ({ key: `${lang}.${key}`, lang, text, topic, slots, reviewed });

export const UTTERANCES: Utterance[] = [
  u("en", "avail", "availability", "Hello, do you have a room for two people this Friday?", ["two", "Friday"]),
  u("en", "price", "price", "How much is the cottage per night?"),
  u("en", "book", "booking", "I'd like to book for three nights please", ["three"]),
  u("en", "yes", "booking", "Yes, that's fine"),
  u("en", "name", "name", "My name is John Smith", ["John Smith"]),
  u("en", "phone", "phone", "My number is zero seven eight eight, one two three, four five six", ["0788 123 456"]),
  u("en", "pay", "payment", "Can I pay the deposit tomorrow?"),
  u("en", "checkin", "date", "What time is check in?"),
  u("en", "breakfast", "amenity", "Is breakfast included?"),
  u("en", "cancel", "cancel", "I want to cancel my booking"),
  u("en", "arrive", "date", "We are arriving on Saturday evening", ["Saturday"]),
  u("en", "bye", "closing", "Thank you very much, goodbye"),
  u("en", "parking", "amenity", "Do you have parking?"),
  u("en", "veg", "dietary", "My wife is vegetarian, can the kitchen manage?"),

  u("sw", "avail", "availability", "Habari, mna chumba kwa watu wawili wikendi hii?", ["wawili"]),
  u("sw", "price", "price", "Bei ni ngapi kwa usiku mmoja?"),
  u("sw", "book", "booking", "Nataka kubook siku tatu", ["tatu"]),
  u("sw", "yes", "booking", "Ndiyo, sawa kabisa"),
  u("sw", "name", "name", "Jina langu ni Amina Otieno", ["Amina Otieno"]),
  u("sw", "pay", "payment", "Naweza kulipa kesho?"),
  u("sw", "arrive", "date", "Tutafika Jumamosi jioni", ["Jumamosi"]),
  u("sw", "bye", "closing", "Asante sana, kwaheri"),
  u("sw", "breakfast", "amenity", "Kuna chakula cha asubuhi?"),
  u("sw", "cancel", "cancel", "Nataka kughairi booking yangu"),
  u("sw", "one", "booking", "Hapana, chumba kimoja tu"),
  u("sw", "parking", "amenity", "Mna parking ya magari?"),

  u("rw", "avail", "availability", "Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?", ["babiri", "gatanu"]),
  u("rw", "price", "price", "Igiciro ni angahe ku ijoro rimwe?"),
  u("rw", "book", "booking", "Ndashaka gufata icyumba amajoro atatu", ["atatu"]),
  u("rw", "yes", "booking", "Yego, ni byiza"),
  u("rw", "name", "name", "Nitwa Uwase Diane", ["Uwase Diane"]),
  u("rw", "pay", "payment", "Nshobora kwishyura ejo?"),
  u("rw", "arrive", "date", "Tuzagera ku wa gatandatu nimugoroba", ["gatandatu"]),
  u("rw", "bye", "closing", "Murakoze cyane, murabeho"),
  u("rw", "breakfast", "amenity", "Hari ifunguro rya mu gitondo?"),
  u("rw", "cancel", "cancel", "Ndashaka guhagarika icyumba nafashe"),
  u("rw", "one", "booking", "Oya, icyumba kimwe gusa"),
  u("rw", "parking", "amenity", "Mufite aho guparika imodoka?"),

  u("fr", "avail", "availability", "Bonjour, avez-vous une chambre pour deux personnes ce vendredi ?", ["deux", "vendredi"]),
  u("fr", "price", "price", "Combien coûte la nuit ?"),
  u("fr", "book", "booking", "Je voudrais réserver trois nuits s'il vous plaît", ["trois"]),
  u("fr", "yes", "booking", "Oui, c'est parfait"),
  u("fr", "name", "name", "Je m'appelle Jean Mugisha", ["Jean Mugisha"]),
  u("fr", "pay", "payment", "Est-ce que je peux payer l'acompte demain ?"),
  u("fr", "arrive", "date", "Nous arrivons samedi soir", ["samedi"]),
  u("fr", "bye", "closing", "Merci beaucoup, au revoir"),
  u("fr", "breakfast", "amenity", "Le petit-déjeuner est inclus ?"),
  u("fr", "cancel", "cancel", "Je veux annuler ma réservation"),
  u("fr", "one", "booking", "Non, une seule chambre"),
  u("fr", "parking", "amenity", "Avez-vous un parking ?"),
];

/** Turns where the guest mixes languages; the main language is `lang`, the other `with`. */
export const MIXED: Array<{ text: string; lang: string; with: string }> = [
  { text: "Nataka room ya watu wawili for this weekend", lang: "sw", with: "en" },
  { text: "Ndashaka icyumba for two people ku wa gatanu", lang: "rw", with: "en" },
];

/** Scripted booking conversations for the text-level task evaluation (scripts/lang-eval.ts tasks). */
export interface Scenario {
  key: string;
  lang: "en" | "sw" | "rw" | "fr";
  title: string;
  /** Guest turns, in order. {checkin}/{checkout} are filled with real dates. */
  turns: string[];
  expect: { nights: number; guests: number; name: string };
  reviewed: boolean;
}

export const SCENARIOS: Scenario[] = [
  {
    key: "en.book2",
    lang: "en",
    title: "English booking, two nights",
    turns: ["Hi, do you have a room for two people from {checkin} to {checkout}?", "The cheapest one is fine.", "My name is John Smith.", "Yes, that's all correct."],
    expect: { nights: 2, guests: 2, name: "John Smith" },
    reviewed: true,
  },
  {
    key: "sw.book2",
    lang: "sw",
    title: "Swahili booking, two nights",
    turns: ["Habari, mna chumba kwa watu wawili kuanzia {checkin} hadi {checkout}?", "Chumba cha bei nafuu ni sawa.", "Jina langu ni Amina Otieno.", "Ndiyo, ni sawa."],
    expect: { nights: 2, guests: 2, name: "Amina Otieno" },
    reviewed: true,
  },
  {
    key: "rw.book2",
    lang: "rw",
    title: "Kinyarwanda booking, two nights",
    turns: ["Muraho, mufite icyumba cy'abantu babiri kuva {checkin} kugeza {checkout}?", "Icyumba gihendutse ni cyiza.", "Nitwa Uwase Diane.", "Yego, ni byo."],
    expect: { nights: 2, guests: 2, name: "Uwase Diane" },
    reviewed: false,
  },
  {
    key: "fr.book2",
    lang: "fr",
    title: "French booking, two nights",
    turns: ["Bonjour, avez-vous une chambre pour deux personnes du {checkin} au {checkout} ?", "La moins chère, s'il vous plaît.", "Je m'appelle Jean Mugisha.", "Oui, c'est correct."],
    expect: { nights: 2, guests: 2, name: "Jean Mugisha" },
    reviewed: false,
  },
  {
    key: "switch.rw-en",
    lang: "rw",
    title: "Starts in Kinyarwanda, switches to English",
    turns: ["Muraho, mufite icyumba cy'abantu babiri kuva {checkin} kugeza {checkout}?", "Sorry, can we continue in English please?", "The cheapest room. My name is Diane Uwase.", "Yes, correct."],
    expect: { nights: 2, guests: 2, name: "Diane Uwase" },
    reviewed: false,
  },
];
