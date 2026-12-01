import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

// Static marketing site in site/ (deployed to Vercel). These tests keep it honest against the rest of the repo.
const ROOT = resolve(import.meta.dir, "..");
const SITE = join(ROOT, "site");
const read = (file: string) => readFileSync(join(SITE, file), "utf8");
const listing = readFileSync(join(ROOT, "marketplace/LISTING.md"), "utf8");
const index = read("index.html");
const terms = read("terms.html");
const privacy = read("privacy.html");
const pages = { "index.html": index, "terms.html": terms, "privacy.html": privacy };

describe("site files", () => {
  test("every page and static file exists", () => {
    for (const f of ["index.html", "terms.html", "privacy.html", "styles.css", "script.js", "vercel.json", "robots.txt", "sitemap.xml", "logo.svg", "assets/bricolage.woff2", "assets/icon-512.png"]) {
      expect(existsSync(join(SITE, f))).toBe(true);
    }
  });

  test("the enquiry script stays small", () => {
    expect(statSync(join(SITE, "script.js")).size).toBeLessThan(4 * 1024);
  });
});

describe("pricing matches the Marketplace listing", () => {
  test("listing and site show the same plans and amounts", () => {
    expect(listing).toContain("| **Msingi** | KES | 6,900 |");
    expect(listing).toContain("| **Lodge** | KES | 12,500 |");
    expect(listing).toContain("| **Lodge Pro** | KES | 22,000 |");
    expect(index).toContain("KES 6,900");
    expect(index).toContain("KES 12,500");
    expect(index).toContain("KES 22,000");
    expect(index).toContain('"price": "6900"');
    expect(index).toContain('"price": "12500"');
    expect(index).toContain('"price": "22000"');
    expect(listing).toContain("| **Self-run** | KES | 3,900 |");
    expect(listing).toContain("| **Self-run Pro** | KES | 7,900 |");
    expect(index).toContain('"price": "3900"');
    expect(index).toContain('"price": "7900"');
    expect(index).toContain("KES 3,900");
    expect(index).toContain("KES 7,900");
    for (const both of ["KES 15", "KES 9,900", "KES 6,500", "KES 8,500", "KES 2,500", "KES 4,900"]) {
      expect(listing).toContain(both);
      expect(index).toContain(both);
    }
    for (const gone of ["Lodge Plus", "Pay as you go", "KES 4,500"]) {
      expect(listing).not.toContain(gone);
      expect(index).not.toContain(gone);
    }
  });

  test("each plan button preselects a plan that the contact form offers", () => {
    const plans = [...index.matchAll(/href="\?plan=([a-z-]+)#contact"/g)].map((m) => m[1]);
    expect(plans.length).toBe(5);
    for (const plan of plans) expect(index).toContain(`<option value="${plan}"`);
  });
});

describe("contact details", () => {
  const contact = index.slice(index.indexOf('id="contact"'), index.indexOf("<!-- Final CTA -->"));

  test("email, phone and WhatsApp are in the contact section", () => {
    expect(contact).toContain("lesomdynamics@gmail.com");
    expect(contact).toContain("+254 758 750 620");
    expect(contact).toContain("https://wa.me/254758750620");
    expect(contact).toContain('id="contact-form"');
  });

  test("the company name is shown on the site", () => {
    expect(index).toContain("LESOM Dynamics Company Limited");
    expect(index).toContain("&copy; 2026 LESOM Dynamics Venture Studio");
  });

  test("the Marketplace listing gives the same support email", () => {
    expect(listing).toContain("lesomdynamics@gmail.com");
  });
});

describe("SaaS sections on the landing page", () => {
  test("hero, how it works, features, pricing, FAQ, contact and footer are all present", () => {
    for (const id of ["top", "how", "features", "pricing", "faq", "contact"]) expect(index).toContain(`id="${id}"`);
    expect(index).toContain("<footer");
    expect(index).toContain("<h1>");
  });

  test("terms and privacy are linked from the footer", () => {
    expect(index).toContain('href="terms.html"');
    expect(index).toContain('href="privacy.html"');
  });
});

describe("isolation from the app", () => {
  test("no link on the site points at the dashboard or the app's routes", () => {
    for (const [file, html] of Object.entries(pages)) {
      expect({ file, dashboardLinks: [...html.matchAll(/href="[^"]*dashboard/gi)].length }).toEqual({ file, dashboardLinks: 0 });
    }
  });

  test("no inline styles or inline event handlers (keeps the strict CSP valid)", () => {
    for (const [file, html] of Object.entries(pages)) {
      expect({ file, inlineStyle: /\sstyle=/.test(html) }).toEqual({ file, inlineStyle: false });
      expect({ file, inlineHandler: /\son[a-z]+=/i.test(html) }).toEqual({ file, inlineHandler: false });
    }
  });

  test("no third-party scripts, stylesheets or images are loaded", () => {
    for (const [file, html] of Object.entries(pages)) {
      expect({ file, script: /<script[^>]+src="https?:/.test(html) }).toEqual({ file, script: false });
      expect({ file, stylesheet: /<link[^>]+rel="stylesheet"[^>]+href="https?:/.test(html) }).toEqual({ file, stylesheet: false });
      expect({ file, image: /<img[^>]+src="https?:/.test(html) }).toEqual({ file, image: false });
    }
  });

  test("the enquiry script makes no network request; it only opens the mail app", () => {
    const script = read("script.js");
    expect(script).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon/);
    expect(script).toContain('"mailto:" + EMAIL');
  });
});

describe("hosting headers", () => {
  const config = JSON.parse(read("vercel.json"));
  const headers: { key: string; value: string }[] = config.headers[0].headers;
  const header = (key: string) => headers.find((h) => h.key === key)?.value ?? "";

  test("security headers are set for every page", () => {
    expect(config.headers[0].source).toBe("/(.*)");
    for (const key of ["Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security", "X-Frame-Options"]) {
      expect(header(key)).not.toBe("");
    }
  });

  test("the content security policy only allows the site itself", () => {
    const csp = header("Content-Security-Policy");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
  });

  test("clean URLs are on so /terms and /privacy resolve", () => {
    expect(config.cleanUrls).toBe(true);
  });
});

describe("search and sharing", () => {
  test("each page has a title, description and canonical address", () => {
    for (const [file, html] of Object.entries(pages)) {
      expect({ file, title: /<title>[^<]+<\/title>/.test(html) }).toEqual({ file, title: true });
      expect({ file, description: /<meta name="description" content="[^"]+"/.test(html) }).toEqual({ file, description: true });
      expect({ file, canonical: /<link rel="canonical" href="https:\/\/simu-desk\.vercel\.app/.test(html) }).toEqual({ file, canonical: true });
    }
  });

  test("structured data is valid JSON and names the company", () => {
    const match = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(index);
    expect(match).not.toBeNull();
    const data = JSON.parse(match![1]!);
    const types = data["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(types).toEqual(["Organization", "SoftwareApplication"]);
    expect(data["@graph"][0].name).toBe("LESOM Dynamics Company Limited");
  });

  test("robots.txt and sitemap.xml use the same site address", () => {
    expect(read("robots.txt")).toContain("Sitemap: https://simu-desk.vercel.app/sitemap.xml");
    const sitemap = read("sitemap.xml");
    for (const path of ["/", "/terms", "/privacy"]) expect(sitemap).toContain(`<loc>https://simu-desk.vercel.app${path}</loc>`);
  });
});

describe("legal drafts", () => {
  test("terms name the company, the service and Kenyan law", () => {
    expect(terms).toContain("LESOM Dynamics Company Limited");
    expect(terms).toContain("laws of the Republic of Kenya");
  });

  test("privacy names the processors and the Data Protection Act 2019", () => {
    for (const processor of ["Africa's Talking", "Google (Gemini)", "Safaricom (M-Pesa Daraja)", "Vercel"]) {
      expect(privacy).toContain(processor);
    }
    expect(privacy).toContain("Data Protection Act, 2019");
    expect(privacy).toContain("Office of the Data Protection Commissioner");
  });

  test("both drafts are flagged for lawyer review until they are approved", () => {
    expect(terms).toContain("Draft for legal review");
    expect(privacy).toContain("Draft for legal review");
  });
});
