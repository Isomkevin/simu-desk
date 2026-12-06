# 20 · The lodge's own language

Guests are always answered in their own language. This guide is about the other side: the language the lodge's
owner and staff see. Each lodge picks English, French, Swahili or Kinyarwanda under **Settings → Language**, and
it applies to:

* **the whole lodge dashboard**: every page, button, form, empty state, toast and the dashboard phone;
* **alerts and summaries**: new bookings, deposits paid, call-backs needed, budget alerts, key warnings, sent by SMS
  or as phone notifications;
* **call summaries**: Gemini writes them in the lodge's language;
* **WhatsApp translations**: guests' messages are translated into it under Calls;
* **the owner's USSD menu**.

A phone or computer can use another language for itself (**Only on this device**), kept in a cookie, without
changing the lodge's. The operator's admin pages stay in English.

## How it works

Pages are written in English. Before a dashboard page goes out, `src/i18n/html.ts` looks up its visible text in the
catalogue and swaps it in. Only text nodes and a few attributes (placeholders, titles, labels, confirmations)
change, so forms, links and scripts work exactly as in English. The unit of translation is a whole sentence with
its formatting: *"Answers questions using only `<a>`what you've told it`</a>`. If it doesn't know, it says so."* is
one entry, and the link stays where the translation puts it. Badges, buttons and icons inside a sentence are
placeholders (`[[1]]`) and are translated on their own. Code, scripts and anything marked `translate="no"` (call
transcripts, greetings guests hear) are never touched. Dates are put into the language with the browser's own
names for days and months ("mar. 15 déc.", "Kuwa kabiri 15 Ukuboza").

The catalogue is `src/i18n/strings/`: one row per string with English, French, Swahili and Kinyarwanda together, so
they can't drift apart. Keys can hold placeholders: `{n} bookings`, `Cancel {ref}?`. Placeholders named `n`, `m`, `d`,
`a`, `b` or `pct` only match numbers. A long text is also tried sentence by sentence, so one sentence that changes
doesn't leave the others in English. A sentence that isn't in the catalogue stays in English: never machine-guessed.

Owner alerts are written in English in the code and translated sentence by sentence when sent
(`ownerText` in `src/i18n/owner.ts`). The USSD menu is translated line by line.

## Keeping it complete

`tests/i18n.test.ts` renders every lodge page (a Kenyan lodge, a Rwandan lodge with connections, an empty lodge;
every booking and call) in each language and fails if anything is left in English other than names, brands and
the lodge's own words. When you add or change English on a page, add the row, or run:

```
bun scripts/i18n-extract.ts fr /tmp/missing.json
```

to list what's missing. The test also checks every row has all four languages with the same placeholders and tags,
and that a translated page has the same forms, fields, buttons and scripts as the English one.

## Review

French, Swahili and Kinyarwanda were written without a native-speaker review. The Settings page says so and asks
owners to report wording that reads wrong. Fix a row in `src/i18n/strings/` and the test keeps the others honest.
