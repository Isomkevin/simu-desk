// Lists the English text on every lodge-dashboard page that has no translation yet, in one language.
//   bun scripts/i18n-extract.ts fr [out.json]
export {};
process.env.MOBILE_MONEY_MODE = "demo";
const lang = (process.argv[2] ?? "fr") as any;
const dbm = await import("../src/db");
const { config } = await import("../src/config");
const { translateHtml } = await import("../src/i18n/html");
const { app } = await import("../src/app");
const { seedLodges, pagesFor } = await import("../tests/fixtures/lodges");

dbm.resetDatabase(":memory:");
const { ke, rw, empty } = await seedLodges();
const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
const missing = new Map<string, Set<string>>();
for (const pid of [ke, rw, empty])
  for (const path of pagesFor(pid)) {
    const res = await app.fetch(new Request(`http://localhost${path}`, { headers: auth }));
    if (!(res.headers.get("content-type") ?? "").includes("html")) continue;
    translateHtml(await res.text(), lang, { add: (k) => (missing.get(k) ?? missing.set(k, new Set()).get(k)!).add(path.split("?")[0]!) });
  }
const out = [...missing.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ k, pages: [...v] }));
await Bun.write(process.argv[3] ?? "/tmp/i18n-missing.json", JSON.stringify(out, null, 1));
console.error(`${out.length} strings`);
process.exit(0);
