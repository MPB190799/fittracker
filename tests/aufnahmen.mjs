// Videoaufnahmen der Flotte im Lebenskompass, mit nachgebauter Datenbank.
import { chromium } from "playwright";
const BASE = (process.env.BASE || "http://localhost:8099/") + "lebenskompass/", SHOTS = process.env.SHOTS;
const fail = (m) => { console.error("❌ " + m); process.exitCode = 1; }, ok = (m) => console.log("✅ " + m);
const is = (n, c, i) => c ? ok(n) : fail(n + " — " + JSON.stringify(i));
const KEY = "k".repeat(43), H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const V = (n, titel, min) => ({ id: "auf-" + n, titel, min, link: "https://onedrive.live.com/?id=" + n });
let liste, meld, down = false, journal = null, anfragen = [], halt = null; const errors = [];
const reset = () => { liste = { offen: [V("a1", "Rithm Capital", 25), V("b2", "Nordic American Tankers", 24), V("c3", "Universal Corporation", 25), V("d4", "Ambev", 26)], fertig: ["auf-z9"] }; meld = {}; down = false; };
const flotte = () => { for (const [id, f] of Object.entries(meld)) { if (f) { liste.offen = liste.offen.filter(o => o.id !== id); if (!liste.fertig.includes(id)) liste.fertig.push(id); } } meld = {}; };
async function sb(r) {
  const q = r.request(), u = new URL(q.url()), send = (b, s = 200) => r.fulfill({ status: s, headers: H, body: JSON.stringify(b) });
  if (q.method() === "OPTIONS") return r.fulfill({ status: 200, headers: H });
  if (down) return r.abort();
  const b = q.method() === "POST" ? JSON.parse(q.postData()) : null; anfragen.push([u.pathname, b]);
  if (u.pathname.includes("/rpc/")) {
    if (b.p_key !== KEY) return send({ message: "schluessel ungueltig" }, 403);
    if (u.pathname.endsWith("aufnahmen_melden")) { meld[b.p_id] = b.p_fertig; return send({ ok: true }); }
    const a = JSON.parse(JSON.stringify({ liste, stand: new Date().toISOString(), meldungen: meld })); if (halt) await halt; return send(a);
  }
  if (u.pathname.endsWith("/journal")) { if (b) { journal = b.data; return send(null, 201); } return send(journal ? [{ data: journal }] : []); }
  return send([]);
}
const browser = await chromium.launch();
async function dev({ hash = "#aufnahmen=" + KEY, sess = false, seed = null, view = { width: 390, height: 844 }, tag = "2026-12-29" } = {}) {
  const c = await browser.newContext({ viewport: view });
  await c.route(/^(?!http:\/\/localhost)/, r => r.abort()); await c.route(/supabase\.co/, sb);
  await c.addInitScript(([s, sd, t]) => { window.LK_TODAY = localStorage.getItem("tag") || t; if (localStorage.getItem("x")) return; localStorage.setItem("x", "1"); if (s) localStorage.setItem("lebenskompass.auth2", JSON.stringify({ at: "a.e30.c", rt: "r", exp: Date.now() + 9e9, email: "t@t.de", uid: "u1" })); if (sd) localStorage.setItem("lebenskompass.v1", sd); }, [sess, seed && JSON.stringify(seed), tag]);
  const p = await c.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.goto(BASE + hash); await p.waitForTimeout(600); return p;
}
const tasks = (p, dt = "2026-12-29") => p.evaluate(d => (LK.state().days[d]?.tasks || []).map(t => t.id + (t.done ? "+" : "")).join(), dt);
const zieh = async (p) => { await p.evaluate(() => LK.auf()); await p.waitForTimeout(250); };
const tag = async (p, t) => { await p.evaluate(x => localStorage.setItem("tag", x), t); await p.reload(); await p.waitForTimeout(600); };
const tab = (p, v) => p.click(`nav [data-v="${v}"]`);
const bild = async (p, n) => { if (SHOTS) { await p.waitForTimeout(2700); await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true }); } };
const chk = (id) => `.task[data-id="${id}"] `;

// 1) Verbinden: genau ein Video heute, eigene Einträge unberührt, Schlüssel weder in Adresse noch in den Tagebuchdaten
reset(); const eigen = { name: "Marco", days: { "2026-12-29": { tasks: [{ id: "x1", text: "Eigene Aufgabe", area: "Job", done: false, star: true }], ratings: {}, gut: "alt", erfolge: ["", "", ""], reviewed: false } } };
let p = await dev({ seed: eigen });
is("Ein Video heute, eigene Aufgabe bleibt", await tasks(p) === "x1,auf-a1", await tasks(p));
is("Eigener Text unberührt", await p.evaluate(() => LK.state().days["2026-12-29"].gut) === "alt");
is("Schlüssel nicht in Adresse und Tagebuchdaten", !p.url().includes(KEY) && !(await p.evaluate(() => localStorage.getItem("lebenskompass.v1"))).includes(KEY), p.url());
is("Skript-Link da", await p.getAttribute(chk("auf-a1") + "a.auflink", "href") === "https://onedrive.live.com/?id=a1");
is("Ohne Anmeldung geht nichts aus dem Tagebuch raus", anfragen.every(([, b]) => Object.keys(b).every(k => /^p_(key|id|fertig)$/.test(k))), anfragen);
await zieh(p); await zieh(p); is("Mehrfach holen verdoppelt nichts", await tasks(p) === "x1,auf-a1", await tasks(p)); await bild(p, "heute-handy");
await tab(p, "morgen"); let tx = await p.textContent(".aufplan");
is("Vorschau: je Tag eins ab morgen", /30\.12\.Nordic.*31\.12\.Universal.*1\.1\.Ambev/.test(tx) && !/Rithm/.test(tx), tx); await bild(p, "morgen-handy");

// 2) Haken geht zur Flotte, heute kommt kein zweites nach
await tab(p, "heute"); await p.click(chk("auf-a1") + ".chk"); await p.waitForTimeout(200);
is("Haken gemeldet", meld["auf-a1"] === true, meld); await zieh(p); is("Nach Haken kein weiteres heute", await tasks(p) === "x1,auf-a1+", await tasks(p));
await p.click(chk("auf-a1") + ".chk"); await p.waitForTimeout(200); is("Haken zurückgenommen", meld["auf-a1"] === false && await tasks(p) === "x1,auf-a1", meld);
await p.click(chk("auf-a1") + ".chk"); await p.waitForTimeout(200); flotte(); await zieh(p); is("Nach Verarbeitung bleibt der Haken", await tasks(p) === "x1,auf-a1+", await tasks(p));
await tag(p, "2026-12-30"); is("Nächster Tag, nächstes Video", await tasks(p, "2026-12-30") === "auf-b2", await tasks(p, "2026-12-30"));

// 3) Liegen geblieben: rückt weiter, nichts doppelt
await tag(p, "2027-01-02"); is("Unerledigtes rückt auf heute", await tasks(p, "2027-01-02") === "auf-b2" && await tasks(p, "2026-12-30") === "", [await tasks(p, "2027-01-02"), await tasks(p, "2026-12-30")]);
await p.click(chk("auf-b2") + '[data-a="move"]'); await zieh(p); is("Auf morgen geschoben: heute bleibt frei", await tasks(p, "2027-01-02") === "" && await tasks(p, "2027-01-03") === "auf-b2", await tasks(p, "2027-01-02"));
await tab(p, "morgen"); tx = await p.textContent(".aufplan"); is("Vorschau zeigt verschobenes, danach das nächste", /3\.1\.Nordic.*4\.1\.Universal.*5\.1\.Ambev/.test(tx), tx);

// 4) Flotte erkennt die Aufnahme selbst; zurückgezogenes Skript verschwindet
await tag(p, "2027-01-03"); liste.offen = liste.offen.filter(o => o.id !== "auf-b2"); liste.fertig.push("auf-b2"); await zieh(p);
is("Aufnahme erkannt: von selbst abgehakt", await tasks(p, "2027-01-03") === "auf-b2+", await tasks(p, "2027-01-03"));
await tag(p, "2027-01-04"); is("Dann Universal", await tasks(p, "2027-01-04") === "auf-c3"); const c3 = liste.offen.shift(); await zieh(p);
is("Skript nicht mehr geprüft: raus, nächstes rein", await tasks(p, "2027-01-04") === "auf-d4", await tasks(p, "2027-01-04"));
liste.offen.unshift(c3); await tag(p, "2027-01-05"); is("Wieder geprüft: kommt wieder in den Plan", (await p.evaluate(() => 1)) && /Universal/.test((await tab(p, "morgen"), await p.textContent(".aufplan"))));
// 5) Löschen gilt, ist umkehrbar
await tab(p, "heute"); await p.click(chk("auf-d4") + '[data-a="del"]'); await zieh(p); await tag(p, "2027-01-06");
is("Gelöschtes kommt nicht wieder", await tasks(p, "2027-01-06") === "auf-c3", await tasks(p, "2027-01-06")); is("Löschen meldet nichts als aufgenommen", !("auf-d4" in meld), meld);
await tab(p, "daten"); await bild(p, "daten-handy"); await p.click('[data-a="aufback"]'); await tab(p, "morgen"); is("Gelöschtes zurückgeholt", /Ambev/.test(await p.textContent(".aufplan")));

// 6) Funkloch: Haken bleibt und wird nachgereicht
await tab(p, "heute"); down = true; await p.click(chk("auf-c3") + ".chk"); await zieh(p); await p.reload(); await p.waitForTimeout(500);
is("Offline: Haken bleibt", await tasks(p, "2027-01-06") === "auf-c3+" && !("auf-c3" in meld)); down = false; await zieh(p); is("Später nachgereicht", meld["auf-c3"] === true, meld);
// 7) Überholte Antwort hebt den Haken nicht auf
reset(); p = await dev(); let los; halt = new Promise(r => los = r); p.evaluate(() => { LK.auf(); }); await p.waitForTimeout(150); await p.click(chk("auf-a1") + ".chk"); await p.waitForTimeout(150); los(); halt = null; await p.waitForTimeout(300);
is("Alte Antwort überschreibt neuen Haken nicht", await tasks(p) === "auf-a1+" && meld["auf-a1"] === true, await tasks(p));
await zieh(p); await tag(p, "2026-12-30"); is("Folgetag ohne Wiederholung, auch bevor die Flotte es verarbeitet hat", await tasks(p, "2026-12-30") === "auf-b2", await tasks(p, "2026-12-30"));
// 8) Tag abgeschlossen: nichts Neues mehr
reset(); p = await dev({ seed: { name: "Marco", days: { "2026-12-29": { tasks: [], ratings: {}, erfolge: ["", "", ""], reviewed: true } } } }); is("Abgeschlossener Tag bleibt in Ruhe", await tasks(p) === "", await tasks(p));
// 9) Tippen wird nicht gestört
reset(); p = await dev({ hash: "" }); is("Ohne Verbindung keine Anfrage, keine Karte", await tasks(p) === "" && !(await p.$(".aufplan")));
await tab(p, "daten"); await p.fill('form[data-f="auf"] input', "Unsinn"); await p.click('form[data-f="auf"] button'); is("Falscher Link: klare Meldung", /kein gültiger Link/.test(await p.textContent("#app")));
await p.fill('form[data-f="auf"] input', "https://x.de/#aufnahmen=" + KEY); await p.click('form[data-f="auf"] button'); await p.waitForTimeout(400); is("Verbinden per eingefügtem Link", await tasks(p) === "auf-a1", await tasks(p));
await tab(p, "heute"); await p.fill("#intention", "Halb getip"); liste.offen.shift(); await zieh(p); is("Eingabe bleibt beim Abgleich stehen", await p.inputValue("#intention") === "Halb getip" && await p.evaluate(() => document.activeElement.id) === "intention");
await tab(p, "daten"); await p.click('[data-a="aufoff"]'); is("Trennen räumt Offenes weg", await tasks(p) === "" && !(await p.evaluate(() => localStorage.getItem("lebenskompass.aufnahmen"))));
// 10) Ungültiger Schlüssel
p = await dev({ hash: "#aufnahmen=" + "q".repeat(43) }); await tab(p, "daten"); is("Ungültiger Schlüssel: Hinweis statt Fehler", /gilt nicht mehr/.test(await p.textContent("#app")));
// 11) Angemeldet: erst Tagebuch zusammenführen, dann einplanen (sonst ginge der Text vom anderen Gerät verloren)
reset(); journal = { name: "Marco", areas: ["Job", "MB Capital"], habits: [{ id: "h0", name: "Sport" }], days: { "2026-12-29": { tasks: [{ id: "h1", text: "Handy", area: "Job", done: false, star: false }], ratings: {}, gut: "vom Handy", erfolge: ["", "", ""], reviewed: false } }, goals: {}, notes: {}, _u: { "d:2026-12-29": Date.now() - 6e4 } };
p = await dev({ sess: true }); await p.waitForTimeout(2200); is("Text vom anderen Gerät bleibt", await p.evaluate(() => LK.state().days["2026-12-29"].gut) === "vom Handy" && await tasks(p) === "h1,auf-a1", await tasks(p));
is("Und in der Datenbank steht beides", journal.days["2026-12-29"].gut === "vom Handy" && journal.days["2026-12-29"].tasks.length === 2, journal.days);
const p2 = await dev({ sess: true }); await p2.waitForTimeout(500); is("Zweites Gerät: nicht doppelt", await tasks(p2) === "h1,auf-a1", await tasks(p2));
// 12) Bilder, kein seitliches Überlaufen
for (const [n, w, h] of [["handy-klein", 360, 640], ["handy", 390, 844], ["ipad", 820, 1180], ["pc", 1280, 900]]) {
  reset(); liste.offen[0].titel = "China Mengniu Dairy Company Limited Sonderanalyse Langname"; p = await dev({ view: { width: w, height: h }, seed: eigen });
  for (const v of ["heute", "morgen", "daten"]) { await tab(p, v); const b = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); is(`${n}/${v} ohne Überlauf`, b <= 0, b); await bild(p, n + "-" + v); }
  await p.context().close();
}
is("Keine Skriptfehler", !errors.length, errors);
await browser.close();
