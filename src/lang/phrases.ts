// Fixed things Simu Desk says or texts without asking the AI: greetings, "press 1 to confirm", fillers, SMS.
// One pack per language. A language can only answer calls once it has a pack here.
//
// Review status matters: packs written without a native speaker are marked `reviewed: false`, and the review
// kit (/review/<token>) puts every line in front of native speakers. Corrections are saved as operator
// overrides (server setting "phrase.<lang>.<key>") and win over the text below without a code change.
// A lodge's own greeting (Languages page) wins over both.
import { getSetting } from "../governance";

export type PhraseKey =
  | "greeting.standard"
  | "greeting.forwarded"
  | "greeting.callback"
  | "greeting.outreach"
  | "greeting.short"
  | "help"
  | "filler.1"
  | "filler.2"
  | "filler.3"
  | "still_there"
  | "silence_bye"
  | "length_limit"
  | "trouble"
  | "say_again"
  | "goodbye"
  | "confirm_keys"
  | "confirm_say"
  | "menu_item"
  | "menu_intro"
  | "busy"
  | "ai_off"
  | "sms.confirmed"
  | "sms.deposit_auto"
  | "sms.deposit_manual"
  | "sms.deposit_link"
  | "sms.checkin"
  | "sms.deposit_received"
  | "sms.deposit_failed"
  | "sms.whatsapp_call"
  | "wa.btn_resend"
  | "wa.btn_other"
  | "wa.pay_with"
  | "wa.ask_number"
  | "wa.bad_number"
  | "wa.request_sent"
  | "wa.check_phone"
  | "wa.already_paid"
  | "sms.changed"
  | "sms.cancelled"
  | "sms.missed"
  | "sms.requested"
  | "sms.request_noted"
  | "sms.request_declined";

export interface PhrasePack {
  lang: string;
  /** Checked by a native speaker. */
  reviewed: boolean;
  /** Who wrote / checked it, for the operator. */
  provenance: string;
  text: Record<PhraseKey, string>;
}

const en: PhrasePack = {
  lang: "en",
  reviewed: true,
  provenance: "Original Simu Desk wording.",
  text: {
    "greeting.standard": "Hello and welcome to {lodge}. How can I help you today?",
    "greeting.forwarded": "Hello, welcome to {lodge}. {owner} can't pick up right now — I'm the lodge's assistant. How can I help you?",
    "greeting.callback": "Hello, this is {lodge} returning your call — sorry we missed you. How can I help?",
    "greeting.outreach": "Hello, this is {lodge} calling. Is now a good time to talk?",
    "greeting.short": "Hello and welcome.",
    "help": "How can I help you today?",
    "filler.1": "Okay.",
    "filler.2": "Alright.",
    "filler.3": "One moment.",
    still_there: "Hello? Are you still there?",
    silence_bye: "I can't hear you, so I'll end the call now. Please call back anytime. Goodbye!",
    length_limit: "We've been on the line a while, so the owner will call you back to finish this. Thank you!",
    trouble: "Sorry, I'm having trouble on my side. Please hold on, or I can ask the owner to call you back.",
    say_again: "Sorry, could you say that again?",
    goodbye: "Thank you for calling, goodbye!",
    confirm_keys: "Press 1 to confirm, or 2 to change.",
    confirm_say: "Or just say yes to confirm.",
    menu_item: "For English, press {n}.",
    menu_intro: "Sorry, I didn't catch which language you speak.",
    busy: "Thank you for calling {lodge}. We can't take your call right now, but we'll get back to you shortly.",
    ai_off: "Thank you for calling {lodge}. We will call you back shortly.",
    "sms.confirmed": "{lodge}: booking {ref} confirmed. {room}, {in}-{out} ({n}n), {guests} guest(s). Total {total}.",
    "sms.deposit_auto": " Deposit {deposit}: approve the {money_app} request on your phone.",
    "sms.deposit_manual": " Deposit {deposit}: we'll text you how to pay by {money_app}.",
    "sms.deposit_link": " Pay the {deposit} deposit by card, mobile money or bank here: {pay_link}",
    "sms.checkin": " Check-in from {checkin}. Directions: {directions}",
    "sms.deposit_received": "{lodge}: deposit received for {ref}{receipt}. Balance {balance} on arrival. Karibu!",
    "sms.deposit_failed": "{lodge}: we did not receive the deposit for {ref} ({reason}). Call us back and we will resend the {money_app} request.",
    "sms.whatsapp_call": "Call us free on WhatsApp: {wa_link}",
    "wa.btn_resend": "Resend request",
    "wa.btn_other": "Another number",
    "wa.pay_with": "Pay the deposit of {deposit} with:",
    "wa.ask_number": "Send the {money_app} number to pay {deposit} from, like 0788 123 456.",
    "wa.bad_number": "That number isn't on {money_app}. Send another number, or we will text you how to pay.",
    "wa.request_sent": "A {money_app} request for {deposit} is on its way to {phone}. Approve it with your PIN.",
    "wa.check_phone": "The request for {deposit} was just sent to {phone}. Check your phone and approve it with your PIN.",
    "wa.already_paid": "Your deposit for {ref} is already paid. Thank you!",
    "sms.changed": "{lodge}: booking {ref} updated to {room}, {in}-{out}, total {total}.",
    "sms.cancelled": "{lodge}: booking {ref} has been cancelled. We hope to host you another time.",
    "sms.missed": "{lodge}: sorry we missed your call! Call us back on {number} any time - our desk answers 24/7.",
    "sms.requested": "{lodge}: we've reserved {room}, {in}-{out}, for you (ref {ref}). {owner} will confirm by text shortly. No payment yet.",
    "sms.request_noted": "{lodge}: we've passed your request about booking {ref} to {owner}, who will reply by text shortly.",
    "sms.request_declined": "{lodge}: sorry, {owner} couldn't accept your request for booking {ref}. Call us on {number} and we'll help.",
  },
};

const sw: PhrasePack = {
  lang: "sw",
  reviewed: true,
  provenance: "Original Simu Desk wording (Kenyan Swahili), used on live calls.",
  text: {
    "greeting.standard": "Habari! Karibu {lodge}. Ninaweza kukusaidia vipi?",
    "greeting.forwarded": "Habari! Karibu {lodge}. {owner} hawezi kupokea simu sasa hivi, mimi ni msaidizi wake. Ninaweza kukusaidia vipi?",
    "greeting.callback": "Habari! Hii ni {lodge}, tunarudisha simu yako. Samahani tulikukosa. Ninaweza kukusaidia vipi?",
    "greeting.outreach": "Habari! Hii ni {lodge}. Je, ni wakati mzuri wa kuongea?",
    "greeting.short": "Habari, karibu.",
    "help": "Ninaweza kukusaidia vipi?",
    "filler.1": "Mmh, sawa.",
    "filler.2": "Sawa.",
    "filler.3": "Sawa, kidogo tu.",
    still_there: "Hello? Uko hapo?",
    silence_bye: "Sikusikii, kwa hivyo nitakata simu sasa. Karibu upige tena wakati wowote. Kwaheri!",
    length_limit: "Tumekuwa kwenye simu kwa muda, kwa hivyo mwenye nyumba atakupigia kumalizia. Asante sana!",
    trouble: "Samahani, nina tatizo upande wangu. Tafadhali subiri, au nimwombe mwenye nyumba akupigie.",
    say_again: "Samahani, unaweza kurudia?",
    goodbye: "Asante sana kwa kupiga simu. Kwaheri!",
    confirm_keys: "Bonyeza 1 kuthibitisha, au 2 kubadilisha.",
    confirm_say: "Unaweza pia kusema ndiyo.",
    menu_item: "Kwa Kiswahili, bonyeza {n}.",
    menu_intro: "Samahani, sijatambua lugha unayoongea.",
    busy: "Asante kwa kupiga simu {lodge}. Hatuwezi kupokea simu yako sasa hivi, lakini tutakupigia hivi karibuni.",
    ai_off: "Asante kwa kupiga simu {lodge}. Tutakupigia hivi karibuni.",
    "sms.confirmed": "{lodge}: booking {ref} imethibitishwa. {room}, {in}-{out} (usiku {n}), wageni {guests}. Jumla {total}.",
    "sms.deposit_auto": " Amana {deposit}: kubali ombi la {money_app} kwenye simu yako.",
    "sms.deposit_manual": " Amana {deposit}: tutakutumia maelezo ya kulipa kwa {money_app}.",
    "sms.deposit_link": " Lipa amana ya {deposit} kwa kadi, pesa za simu au benki hapa: {pay_link}",
    "sms.checkin": " Kuingia kuanzia {checkin}. Maelekezo: {directions}",
    "sms.deposit_received": "{lodge}: tumepokea amana ya {ref}{receipt}. Salio {balance} utalipa ukifika. Karibu!",
    "sms.deposit_failed": "{lodge}: hatukupokea amana ya {ref} ({reason}). Tupigie tutakutumia ombi la {money_app} tena.",
    "sms.whatsapp_call": "Tupigie bure kwa WhatsApp: {wa_link}",
    "wa.btn_resend": "Tuma ombi tena",
    "wa.btn_other": "Namba nyingine",
    "wa.pay_with": "Lipa amana ya {deposit} kwa:",
    "wa.ask_number": "Tuma namba ya {money_app} utakayolipa {deposit} kutoka, mfano 0788 123 456.",
    "wa.bad_number": "Namba hiyo haiko kwenye {money_app}. Tuma namba nyingine, au tutakutumia ujumbe wa jinsi ya kulipa.",
    "wa.request_sent": "Ombi la {money_app} la {deposit} linatumwa kwa {phone}. Likubali kwa PIN yako.",
    "wa.check_phone": "Ombi la {deposit} limetumwa sasa hivi kwa {phone}. Angalia simu yako na ulikubali kwa PIN yako.",
    "wa.already_paid": "Amana yako ya {ref} tayari imelipwa. Asante!",
    "sms.changed": "{lodge}: booking {ref} imebadilishwa: {room}, {in}-{out}, jumla {total}.",
    "sms.cancelled": "{lodge}: booking {ref} imeghairiwa. Tunatumaini kukukaribisha wakati mwingine.",
    "sms.missed": "{lodge}: samahani tulikosa simu yako! Tupigie kwa {number} wakati wowote - tunajibu saa 24.",
    "sms.requested": "{lodge}: tumekuhifadhia {room}, {in}-{out} (ref {ref}). {owner} atathibitisha kwa SMS hivi punde. Usilipe bado.",
    "sms.request_noted": "{lodge}: tumempa {owner} ombi lako kuhusu booking {ref}. Atakujibu kwa SMS hivi punde.",
    "sms.request_declined": "{lodge}: samahani, {owner} hakuweza kukubali ombi lako la booking {ref}. Tupigie {number} tukusaidie.",
  },
};

const fr: PhrasePack = {
  lang: "fr",
  reviewed: false,
  provenance: "Written for Simu Desk; standard French. Needs a check by a Rwandan or Congolese francophone for tone.",
  text: {
    "greeting.standard": "Bonjour et bienvenue à {lodge}. Comment puis-je vous aider ?",
    "greeting.forwarded": "Bonjour, bienvenue à {lodge}. {owner} ne peut pas répondre pour le moment, je suis l'assistante de l'établissement. Comment puis-je vous aider ?",
    "greeting.callback": "Bonjour, ici {lodge}, nous vous rappelons suite à votre appel. Désolés de l'avoir manqué. Comment puis-je vous aider ?",
    "greeting.outreach": "Bonjour, ici {lodge}. Est-ce un bon moment pour parler ?",
    "greeting.short": "Bonjour et bienvenue.",
    "help": "Comment puis-je vous aider ?",
    "filler.1": "D'accord.",
    "filler.2": "Très bien.",
    "filler.3": "Un instant.",
    still_there: "Allô ? Vous êtes toujours là ?",
    silence_bye: "Je ne vous entends pas, je vais donc raccrocher. N'hésitez pas à rappeler. Au revoir !",
    length_limit: "Nous sommes en ligne depuis un moment ; le responsable vous rappellera pour terminer. Merci beaucoup !",
    trouble: "Désolée, j'ai un petit problème technique. Restez en ligne, ou je peux demander au responsable de vous rappeler.",
    say_again: "Pardon, pouvez-vous répéter ?",
    goodbye: "Merci de votre appel, au revoir !",
    confirm_keys: "Appuyez sur 1 pour confirmer, ou sur 2 pour modifier.",
    confirm_say: "Ou dites simplement oui pour confirmer.",
    menu_item: "Pour le français, appuyez sur {n}.",
    menu_intro: "Pardon, je n'ai pas compris votre langue.",
    busy: "Merci d'avoir appelé {lodge}. Nous ne pouvons pas prendre votre appel pour le moment, mais nous vous rappellerons rapidement.",
    ai_off: "Merci d'avoir appelé {lodge}. Nous vous rappellerons rapidement.",
    "sms.confirmed": "{lodge} : réservation {ref} confirmée. {room}, {in}-{out} ({n} nuit(s)), {guests} pers. Total {total}.",
    "sms.deposit_auto": " Acompte {deposit} : validez la demande {money_app} sur votre téléphone.",
    "sms.deposit_manual": " Acompte {deposit} : nous vous enverrons les détails de paiement par {money_app}.",
    "sms.deposit_link": " Payez l'acompte de {deposit} par carte, mobile money ou virement ici : {pay_link}",
    "sms.checkin": " Arrivée à partir de {checkin}. Itinéraire : {directions}",
    "sms.deposit_received": "{lodge} : acompte reçu pour {ref}{receipt}. Solde {balance} à l'arrivée. Bienvenue !",
    "sms.deposit_failed": "{lodge} : acompte non reçu pour {ref} ({reason}). Rappelez-nous et nous renverrons la demande {money_app}.",
    "sms.whatsapp_call": "Appelez-nous gratuitement sur WhatsApp : {wa_link}",
    "wa.btn_resend": "Renvoyer",
    "wa.btn_other": "Autre numéro",
    "wa.pay_with": "Payez l'acompte de {deposit} avec :",
    "wa.ask_number": "Envoyez le numéro {money_app} qui paiera {deposit}, par exemple 0788 123 456.",
    "wa.bad_number": "Ce numéro n'est pas sur {money_app}. Envoyez un autre numéro, ou nous vous dirons par SMS comment payer.",
    "wa.request_sent": "Une demande {money_app} de {deposit} part vers {phone}. Validez-la avec votre code PIN.",
    "wa.check_phone": "La demande de {deposit} vient d'être envoyée au {phone}. Regardez votre téléphone et validez-la avec votre code PIN.",
    "wa.already_paid": "Votre acompte pour {ref} est déjà payé. Merci !",
    "sms.changed": "{lodge} : réservation {ref} modifiée : {room}, {in}-{out}, total {total}.",
    "sms.cancelled": "{lodge} : réservation {ref} annulée. Au plaisir de vous accueillir une autre fois.",
    "sms.missed": "{lodge} : désolés d'avoir manqué votre appel ! Rappelez-nous au {number} à tout moment, nous répondons 24h/24.",
    "sms.requested": "{lodge} : nous vous avons réservé {room}, {in}-{out} (réf. {ref}). {owner} confirmera par SMS sous peu. Aucun paiement pour l'instant.",
    "sms.request_noted": "{lodge} : votre demande concernant la réservation {ref} a été transmise à {owner}, qui vous répondra par SMS sous peu.",
    "sms.request_declined": "{lodge} : désolé, {owner} n'a pas pu accepter votre demande pour la réservation {ref}. Appelez-nous au {number}, nous vous aiderons.",
  },
};

const rw: PhrasePack = {
  lang: "rw",
  reviewed: false,
  provenance:
    "Drafted for Simu Desk WITHOUT a native speaker. Every line must be checked through the review kit before Kinyarwanda answers live calls.",
  text: {
    "greeting.standard": "Muraho! Murakaza neza kuri {lodge}. Nabafasha iki?",
    "greeting.forwarded": "Muraho! Murakaza neza kuri {lodge}. {owner} ntaboneka muri aka kanya, ndi umufasha we. Nabafasha iki?",
    "greeting.callback": "Muraho! Ni {lodge}, turabahamagara kuko mwaduhamagaye ntitubashe kwitaba. Mutwihanganire. Nabafasha iki?",
    "greeting.outreach": "Muraho! Ni {lodge} ibahamagara. Ese ubu ni igihe cyiza cyo kuvugana?",
    "greeting.short": "Muraho, murakaza neza.",
    "help": "Nabafasha iki?",
    "filler.1": "Sawa.",
    "filler.2": "Yego, akanya gato.",
    "filler.3": "Ndabyumva.",
    still_there: "Muraho? Muracyari ku murongo?",
    silence_bye: "Sinumva ijwi ryanyu, reka nsoze telefoni. Mushobora kongera kuduhamagara igihe cyose. Murabeho!",
    length_limit: "Tumaze igihe kirekire kuri telefoni, umuyobozi azabahamagara kugira ngo turangize. Murakoze cyane!",
    trouble: "Mutwihanganire, mfite ikibazo cya tekiniki. Mwategereza gato, cyangwa nsabe umuyobozi abahamagare.",
    say_again: "Mutwihanganire, mwasubiramo?",
    goodbye: "Murakoze cyane kuduhamagara. Murabeho!",
    confirm_keys: "Mukande 1 kugira ngo mwemeze, cyangwa 2 kugira ngo muhindure.",
    confirm_say: "Cyangwa muvuge yego kugira ngo mwemeze.",
    menu_item: "Ku Kinyarwanda, kanda {n}.",
    menu_intro: "Mutwihanganire, sinamenye ururimi muvuga.",
    busy: "Murakoze guhamagara {lodge}. Ntidushobora kwitaba ubu, ariko turabahamagara vuba.",
    ai_off: "Murakoze guhamagara {lodge}. Turabahamagara vuba.",
    "sms.confirmed": "{lodge}: icyumba {ref} cyafashwe. {room}, {in}-{out} (amajoro {n}), abashyitsi {guests}. Igiteranyo {total}.",
    "sms.deposit_auto": " Avansi {deposit}: emeza ubusabe bwa {money_app} kuri telefoni yanyu.",
    "sms.deposit_manual": " Avansi {deposit}: tuzaboherereza uko mwishyura kuri {money_app}.",
    "sms.deposit_link": " Mwishyure avansi ya {deposit} mukoresheje ikarita, mobile money cyangwa banki hano: {pay_link}",
    "sms.checkin": " Kwakirwa guhera {checkin}. Inzira: {directions}",
    "sms.deposit_received": "{lodge}: twakiriye avansi ya {ref}{receipt}. Asigaye {balance} muzayishyura mugeze. Murakaza neza!",
    "sms.deposit_failed": "{lodge}: ntitwakiriye avansi ya {ref} ({reason}). Muduhamagare tuboherereze ubusabe bwa {money_app} indi nshuro.",
    "sms.whatsapp_call": "Muduhamagare ku buntu kuri WhatsApp: {wa_link}",
    "wa.btn_resend": "Ongera wohereze",
    "wa.btn_other": "Indi nimero",
    "wa.pay_with": "Mwishyure avansi ya {deposit} mukoresheje:",
    "wa.ask_number": "Mutwoherereze nimero ya {money_app} izishyura {deposit}, urugero 0788 123 456.",
    "wa.bad_number": "Iyo nimero ntiri kuri {money_app}. Mutwoherereze indi nimero, cyangwa tuzabandikira uko mwishyura.",
    "wa.request_sent": "Ubusabe bwa {money_app} bwa {deposit} buroherejwe kuri {phone}. Mubwemeze ukoresheje PIN yanyu.",
    "wa.check_phone": "Ubusabe bwa {deposit} bumaze koherezwa kuri {phone}. Murebe kuri telefoni yanyu mubwemeze ukoresheje PIN.",
    "wa.already_paid": "Avansi yanyu ya {ref} yamaze kwishyurwa. Murakoze!",
    "sms.changed": "{lodge}: icyumba {ref} cyahinduwe: {room}, {in}-{out}, igiteranyo {total}.",
    "sms.cancelled": "{lodge}: icyumba {ref} cyahagaritswe. Tuzishimira kubakira ubundi.",
    "sms.missed": "{lodge}: mutwihanganire ntitwabashije kwitaba! Muduhamagare kuri {number} igihe cyose.",
    "sms.requested": "{lodge}: twabagiriye {room}, {in}-{out} (ref {ref}). {owner} arabemeza kuri SMS vuba. Ntimwishyure ubu.",
    "sms.request_noted": "{lodge}: icyifuzo cyanyu kuri {ref} twagishyikirije {owner}, arabasubiza kuri SMS vuba.",
    "sms.request_declined": "{lodge}: mutwihanganire, {owner} ntiyabashije kwemera icyifuzo cyanyu kuri {ref}. Muduhamagare kuri {number} tubafashe.",
  },
};

export const PACKS: Record<string, PhrasePack> = { en, sw, fr, rw };
export const PHRASE_KEYS = Object.keys(en.text) as PhraseKey[];

export const hasPack = (lang: string) => !!PACKS[lang];

/** Operator correction saved from the review kit, if any. */
export function phraseOverrideKey(lang: string, key: PhraseKey) {
  return `phrase.${lang}.${key}`;
}

/** The text for `key` in `lang` (English when the language has no pack), with {placeholders} filled. */
export function phrase(lang: string, key: PhraseKey, vars: Record<string, string | number> = {}): string {
  const pack = PACKS[lang] ?? en;
  const raw = getSetting(phraseOverrideKey(pack.lang, key)) || pack.text[key] || en.text[key];
  return fill(raw, vars);
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)).trim();
}
