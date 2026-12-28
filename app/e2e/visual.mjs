// Visual regression (hub AGENTS.md section 3): walks every "Visual use case"
// of TESTING.md at desktop 1400, laptop 1024 and phone 390 widths, takes a
// picture of the window, and compares it with e2e/visual/baseline/.
//
//   npm run visual              compare (exit 1 on any difference)
//   npm run visual -- --update  accept the current pictures as the baselines
//
// Output in e2e/visual/out/: <case>-<width>.png, <case>-<width>.diff.png
// (changed pixels in red) and report.json. No new dependency: Playwright is
// already used by the journeys, and the pixel comparison runs in Chromium's
// own canvas. CHROME_PATH (optional) points at another Chromium binary.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { chromium, openApp, startServer } from "./harness.mjs";

const here = new URL("./visual/", import.meta.url).pathname;
const BASE = `${here}baseline/`;
const OUT = `${here}out/`;
const UPDATE = process.argv.includes("--update");
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
/** A picture fails when more than this many pixels changed, or its size changed. */
const MAX_PIXELS = 5; // a missing French accent is ~12 px
/** A pixel counts as changed when one channel moved by more than this (0-255). */
const TOLERANCE = 48;

const VIEWPORTS = [
  { name: "1400", width: 1400, height: 900 },
  { name: "1024", width: 1024, height: 600 }, // her small laptop
  { name: "390", width: 390, height: 844 }, // required width; not a real target of a desktop app
];

// ---- deterministic data (same books as e2e/screenshots.mjs) ----
const everyday = (f) => { f.state.ui = { guideDone: true, tips: ["kindle", "firstPut", "take"] }; };
const library = (f) => {
  f.state.ui = { guideDone: true, tips: ["kindle", "firstPut", "take"] };
  f.addPcBook("Le Comte de Monte-Cristo - Alexandre Dumas", "epub", 1_800_000, { ready: true, converting: false, kindle_size: 2_300_000 });
  f.addPcBook("Les Misérables - Victor Hugo", "mobi", 2_600_000);
  f.addPcBook("Recettes de grand-mère", "pdf", 31_000_000);
  f.addPcBook("Germinal - Émile Zola", "epub", 900_000, { ready: true, converting: false, kindle_size: 1_100_000 });
  f.addPcBook("Madame Bovary - Gustave Flaubert", "azw3", 700_000);
  f.addPcBook("Livre acheté protégé", "epub", 500_000, { converting: false, error: "drm", light: "rouge", advice: "Ce livre est protégé contre la copie : il ne peut pas aller sur cette liseuse." });
};
const kindleBooks = (f) => {
  f.plug();
  f.addKindleBook("Hugo, Victor/Les Miserables.mobi", "Les Misérables", "Hugo, Victor", 2_600_000);
  f.addKindleBook("Asimov, Isaac/L'aube de Fondation.mobi", "L'aube de Fondation", "Asimov, Isaac", 600_000);
  f.addKindleBook("Saint-Exupery, Antoine de/Le Petit Prince.azw", "Le Petit Prince", "Saint-Exupéry, Antoine de", 900_000, "azw");
};
const books = (sel = "li.book") => async (page) => { await page.waitForSelector(sel); };

/** Each use case: seeds for the fake backend, then the steps to reach the state. Ids match TESTING.md. */
const CASES = [
  { id: "V01-guide", seed: [], go: async (p) => { await p.waitForSelector("#guide:not([hidden])"); } },
  { id: "V02-empty-library", seed: [everyday], go: async (p) => { await p.waitForSelector("#pc-empty:not([hidden])"); } },
  { id: "V03-library-no-kindle", seed: [library], go: books() },
  { id: "V04-kindle-plugged", seed: [library, kindleBooks], go: books(".k-item") },
  { id: "V05-kindle-almost-full", seed: [library, (f) => { f.plug(160 * 1024 * 1024); f.addKindleBook("Gros.pdf", "Atlas du monde", null, 125 * 1024 * 1024, "pdf"); }], go: books(".k-item") },
  { id: "V06-new-download-offer", seed: [library, (f) => f.addDownload("Candide - Voltaire.epub")], go: async (p) => { await p.waitForSelector(".offer"); } },
  {
    id: "V07-book-details", seed: [library, kindleBooks], widths: ["1400", "1024"], // the computer list is off-screen at 390
    go: async (p) => { await p.waitForSelector(".k-item"); await p.click("li.book:has-text('Germinal')"); await p.waitForSelector("#details:not([hidden])"); },
  },
  {
    id: "V08-ticked-for-a-trip", seed: [library, kindleBooks], widths: ["1400", "1024"], // same
    go: async (p) => { await p.waitForSelector(".k-item"); for (let n = 0; n < 3; n++) await p.locator("li.book input[type=checkbox]").nth(n).click(); await p.waitForSelector("#pc-bar:not([hidden])"); },
  },
  {
    id: "V09-find-results", seed: [library],
    go: async (p) => { await p.waitForSelector("li.book"); await p.click("#btn-find"); await p.click("#f-suggest >> text=Victor Hugo"); await p.waitForSelector(".f-book"); },
  },
  {
    id: "V10-ask-for-a-book", seed: [library],
    go: async (p) => { await p.waitForSelector("li.book"); await p.click("#btn-find"); await p.click("#f-suggest >> text=Victor Hugo"); await p.waitForSelector(".f-book"); await p.click("#f-ask-open"); await p.waitForSelector("#f-ask:not([hidden])"); },
  },
  {
    id: "V11-ejected", seed: [everyday, (f) => f.plug()],
    go: async (p) => { await p.waitForSelector("#btn-eject:not([hidden])"); await p.click("#btn-eject"); await p.waitForSelector("#bigmsg:not([hidden])"); },
  },
  {
    id: "V12-updating", seed: [everyday, (f) => { f.state.update = "0.3.0"; }],
    go: async (p) => { await p.waitForSelector("#updating:not([hidden])"); },
  },
  {
    id: "V13-first-tip", seed: [(f) => { f.state.ui = { guideDone: true, tips: ["kindle"] }; f.plug(); f.addPcBook("Candide - Voltaire", "mobi", 400_000); }],
    go: async (p) => { await p.waitForSelector("#tip:not([hidden])"); },
  },
];

// Freeze motion: no animation, no transition, no caret; seeded Math.random.
const FREEZE = () => {
  let s = 42;
  Math.random = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const css = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
  const add = () => { const st = document.createElement("style"); st.textContent = css; document.documentElement.appendChild(st); };
  if (document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
};

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  });
  await page.waitForTimeout(400); // pending timers of the app (tips, polls) fire on unchanged data
}

/** Compares two PNGs in a canvas; returns { changed, sameSize, box, diff (PNG base64) }. */
async function compare(cmpPage, a, b) {
  return cmpPage.evaluate(async ({ a, b, tol }) => {
    const load = (src) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = src; });
    const [ia, ib] = await Promise.all([load(`data:image/png;base64,${a}`), load(`data:image/png;base64,${b}`)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { sameSize: false, changed: -1, size: [ia.width, ia.height, ib.width, ib.height] };
    const w = ia.width, h = ia.height;
    const px = (img) => { const c = new OffscreenCanvas(w, h); const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
    const da = px(ia).data, db = px(ib);
    const out = new ImageData(w, h);
    let changed = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i] - db.data[i]), Math.abs(da[i + 1] - db.data[i + 1]), Math.abs(da[i + 2] - db.data[i + 2]), Math.abs(da[i + 3] - db.data[i + 3]));
      if (d > tol) {
        changed++;
        out.data.set([255, 0, 0, 255], i);
        const p = i / 4, x = p % w, y = (p - x) / w;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      } else {
        const g = (da[i] + da[i + 1] + da[i + 2]) / 3;
        out.data.set([g, g, g, 60], i);
      }
    }
    const c = new OffscreenCanvas(w, h); c.getContext("2d").putImageData(out, 0, 0);
    const blob = await c.convertToBlob({ type: "image/png" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { sameSize: true, changed, box: changed ? `x ${x0}-${x1}, y ${y0}-${y1}` : null, diff: btoa(bin) };
  }, { a, b, tol: TOLERANCE });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
mkdirSync(BASE, { recursive: true });
const { server, url } = await startServer();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const cmpPage = await browser.newPage();
const report = [];
let failed = 0;

for (const c of CASES.filter((c) => !ONLY || c.id.startsWith(ONLY))) {
  for (const vp of VIEWPORTS.filter((v) => !c.widths || c.widths.includes(v.name))) {
    const name = `${c.id}-${vp.name}`;
    const { page, context, errors } = await openApp(browser, url, [FREEZE, ...c.seed], { viewport: { width: vp.width, height: vp.height } });
    let row = { name };
    try {
      await c.go(page);
      await settle(page);
      const png = await page.screenshot({ animations: "disabled", caret: "hide" });
      writeFileSync(`${OUT}${name}.png`, png);
      if (errors.length) row.errors = errors.map(String);
      if (UPDATE) {
        row.status = "updated";
      } else if (!existsSync(`${BASE}${name}.png`)) {
        row.status = "no-baseline";
      } else {
        const r = await compare(cmpPage, readFileSync(`${BASE}${name}.png`).toString("base64"), png.toString("base64"));
        if (r.diff) writeFileSync(`${OUT}${name}.diff.png`, Buffer.from(r.diff, "base64"));
        row = { ...row, changed: r.changed, box: r.box, size: r.size };
        row.status = !r.sameSize ? "size-changed" : r.changed > MAX_PIXELS ? "changed" : "same";
      }
    } catch (e) {
      row.status = "error";
      row.error = String(e).split("\n")[0];
    } finally {
      await context.close();
    }
    if (row.errors?.length && row.status !== "error") row.status = "page-error";
    if (!["same", "updated"].includes(row.status)) failed++;
    report.push(row);
    console.log(`${row.status.padEnd(12)} ${name}${row.changed > 0 ? ` (${row.changed} px, ${row.box})` : ""}${row.error ? ` ${row.error}` : ""}`);
  }
}

if (UPDATE) {
  if (!ONLY) for (const f of readdirSync(BASE)) if (f.endsWith(".png")) rmSync(`${BASE}${f}`);
  for (const r of report) if (r.status === "updated") copyFileSync(`${OUT}${r.name}.png`, `${BASE}${r.name}.png`);
}
writeFileSync(`${OUT}report.json`, JSON.stringify({ maxPixels: MAX_PIXELS, tolerance: TOLERANCE, failed, pictures: report }, null, 2));
await browser.close();
server.close();
console.log(`${report.length} pictures, ${failed} failed${UPDATE ? " (baselines updated)" : ""}; see ${OUT}`);
process.exit(failed ? 1 : 0);
