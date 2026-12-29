// Geräte-Abgleich MB FIT ↔ Datenbank ↔ Lebenskompass, mit nachgebauter Supabase (sortiert Felder um wie jsonb).
import { chromium } from "playwright";
const BASE = process.env.BASE || "http://localhost:8099/";
const fail = (m) => { console.error("❌ " + m); process.exitCode = 1; }, ok = (m) => console.log("✅ " + m);
const is = (n, c, i) => c ? ok(n) : fail(n + " — " + JSON.stringify(i));
const jsonb = (v) => Array.isArray(v) ? v.map(jsonb) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map(k => [k, jsonb(v[k])])) : v;
const db = new Map(); let journal = null, n = 0, posts = 0, down = false; const errors = [];
const H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
async function sb(r) {
  const q = r.request(), u = new URL(q.url()), m = q.method(), send = (b, s = 200) => r.fulfill({ status: s, headers: H, body: JSON.stringify(b) });
  if (m === "OPTIONS") return r.fulfill({ status: 200, headers: H });
  if (down) return r.abort();
  if (u.pathname.endsWith("/verify")) return send({ access_token: "a.e30.c", refresh_token: "r", expires_in: 3600, user: { id: "u1", email: "t@t.de" } });
  if (u.pathname.endsWith("/otp")) return send({});
  if (u.pathname.endsWith("/journal")) { if (m === "POST") { posts++; journal = jsonb(JSON.parse(q.postData()).data); return send(null, 201); } return send(journal ? [{ data: journal }] : []); }
  if (m === "POST") { const b = JSON.parse(q.postData()); posts++; const row = { key: b.key, data: jsonb(b.data), updated_at: String(++n) }; db.set(b.key, row); return send([{ updated_at: row.updated_at }], 201); }
  const k = u.searchParams.get("key") || "", rows = [...db.values()];
  return send(k.startsWith("eq.") ? rows.filter(x => x.key === k.slice(3)) : k.startsWith("like.") ? rows.filter(x => x.key.startsWith(k.slice(5, -1))) : rows.filter(x => k.slice(4, -1).split(",").includes(x.key)));
}
const browser = await chromium.launch();
const SESS = JSON.stringify({ at: "a.e30.c", rt: "r", exp: Date.now() + 9e9, email: "t@t.de", uid: "u1" });
async function dev({ sess = true, path = "", seed = null, onb = true } = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await c.route(/^(?!http:\/\/localhost)/, r => r.abort()); await c.route(/supabase\.co/, sb);
  await c.addInitScript(([s, sd, o]) => { if (localStorage.getItem("x")) return; localStorage.setItem("x", "1"); if (o) localStorage.setItem("fittracker:onboarded", "1"); if (s) localStorage.setItem("lebenskompass.auth2", s); if (sd) localStorage.setItem("fittracker:db", sd); }, [sess ? SESS : null, seed && JSON.stringify(seed), onb]);
  const p = await c.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.goto(BASE + path); await p.waitForTimeout(500); return p;
}
const T = (d = 0) => { const x = new Date(Date.now() + d * 864e5); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const st = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fittracker:db")));
const sync = async (...ps) => { for (const p of ps) { await p.waitForTimeout(450); await p.evaluate(() => FitSync.run(true)); await p.waitForTimeout(100); } };

// 1) Handy mit echten Daten meldet sich über den kopierten Link an
const seed = { profile: { kcalTarget: 2400, heightCm: 183 }, entries: [{ id: "e1", date: T(), meal: "mittag", name: "Reis", grams: 200, kcal: 260, protein: 5, carbs: 56, fat: 1 }, { id: "e0", date: T(-1), meal: "abend", name: "Quark", grams: 500, kcal: 335, protein: 60, carbs: 20, fat: 1 }],
  weights: [{ id: "w1", date: T(-1), kg: 109.4 }], supplements: [{ id: "a1", name: "Ashwagandha (KSM-66)", dose: "300–600 mg", when: "abend", cyclic: false }], suppLog: { [T()]: { a1: true } }, water: { [T()]: 500 }, journal: { [T()]: { flags: { lesen: true }, mood: 4, note: "gut" } } };
const a = await dev({ sess: false, seed });
is("Hinweis zum Einrichten", (await a.textContent("#nudges")).includes("Geräte-Abgleich einrichten"));
is("Ohne Anmeldung verlässt nichts das Gerät", posts === 0, posts);
await a.click("#syNudge"); await a.fill("#syMail", "t@t.de"); await a.click("#syGo"); await a.waitForSelector("#syCode");
await a.fill("#syCode", "https://x.supabase.co/auth/v1/verify?token=abc&type=signup"); await a.click("#syGo"); await a.waitForTimeout(800);
is("Angemeldet und abgeglichen", /Zuletzt abgeglichen heute/.test(await a.textContent("#syncBox")), await a.textContent("#syncBox"));
is("Fotos und Whoop-Schlüssel nicht hochgeladen", ![...db.values()].some(r => /photo|whoopkey/i.test(JSON.stringify(r.data).replace("whoopBonus", ""))));

// 2) Neues Gerät: bekommt alles, Startwerte überschreiben nichts
const b = await dev({ onb: false }); await sync(b); let s = await st(b);
is("Neues Gerät hat Einträge, Gewicht, Ziel", s.entries.length === 2 && s.weights[0].kg === 109.4 && s.profile.kcalTarget === 2400 && s.profile.heightCm === 183, s.profile);
is("Supplements nicht doppelt, gelöschte Beispiele bleiben weg", s.supplements.length === 1 && s.supplements[0].id === "a1", s.supplements.map(x => x.name));
is("Journal, Wasser, Haken übernommen", s.journal[T()].note === "gut" && s.journal[T()].flags.lesen && s.water[T()] === 500 && s.suppLog[T()].a1, s.journal);
is("Begrüßung schließt sich", !(await b.$eval("#obSheet", e => e.classList.contains("show"))));
s = await st(a); await sync(a); is("Handy unverändert", (await st(a)).profile.kcalTarget === 2400 && (await st(a)).supplements.length === 1);

// 3) Ruhe: ohne Änderung wird nichts geschrieben
await sync(b, a, b, a); const p0 = posts; await sync(a, b, a, b); is("Ohne Änderung keine Schreibvorgänge", posts === p0, posts - p0);

// 4) Gleichzeitig offline ändern, dann abgleichen
down = true;
await a.evaluate(() => { state.entries.push({ id: "e2", date: selDate, meal: "snack", name: "Apfel", grams: 100, kcal: 52, protein: 0, carbs: 14, fat: 0 }); state.journal[selDate].mood = 5; persist(); });
await b.evaluate(() => { state.entries.push({ id: "e3", date: selDate, meal: "snack", name: "Skyr", grams: 200, kcal: 126, protein: 22, carbs: 8, fat: 0 }); state.entries = state.entries.filter(e => e.id !== "e1"); state.journal[selDate].flags.stress = true; persist(); });
await sync(a, b); is("Ausfall: Daten bleiben, Hinweis sichtbar", (await st(a)).entries.length === 3 && /wiederholt/.test(await a.textContent("#syncBox"))); down = false;
await sync(a, b, a, b); const sa = await st(a), sbb = await st(b), ids = (x) => x.entries.map(e => e.id).sort().join();
is("Beide haben neue Einträge, gelöschter ist weg", ids(sa) === "e0,e2,e3" && ids(sbb) === "e0,e2,e3", [ids(sa), ids(sbb)]);
is("Journal feldweise zusammengeführt", [sa, sbb].every(x => x.journal[T()].mood === 5 && x.journal[T()].flags.stress && x.journal[T()].flags.lesen), [sa.journal, sbb.journal]);

// 5) Datenverlust im Browser löscht nichts auf anderen Geräten
await a.evaluate(() => { for (let i = 0; i < 40; i++) state.entries.push({ id: "m" + i, date: selDate, meal: "snack", name: "M" + i, grams: 1, kcal: 1, protein: 0, carbs: 0, fat: 0 }); persist(); }); await sync(a, b);
await b.evaluate(() => { localStorage.removeItem("fittracker:db"); }); await b.reload(); await b.waitForTimeout(600); await sync(b, a);
is("Verlorene Daten kommen zurück", (await st(b)).entries.length === 43 && (await st(a)).entries.length === 43, [(await st(b)).entries.length, (await st(a)).entries.length]);

// 6) Altes Backup einspielen: Neueres bleibt erhalten
await b.setInputFiles("#importFile", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ state: { ...seed, supplements: seed.supplements } })) }); await b.waitForTimeout(300); await sync(b, a, b);
is("Backup ergänzt statt zu löschen", (await st(a)).entries.length === 44 && (await st(b)).entries.length === 44, [(await st(a)).entries.length, (await st(b)).entries.length]);

// 7) Während der Eingabe wird nichts weggezogen
await a.click('nav.tabs button[data-tab="diary"]'); await a.click("#fab"); await a.fill("#fName", "Halb getippt");
await b.evaluate(() => { state.water[selDate] = 1500; persist(); }); await sync(b); await a.evaluate(() => FitSync.run()); await a.waitForTimeout(300);
is("Offene Eingabe bleibt", (await a.inputValue("#fName")) === "Halb getippt"); await a.evaluate(() => { showSheet("food", false); document.activeElement.blur(); }); await sync(a);
is("Danach kommt der neue Stand", /1[.,]5/.test(await a.textContent("#tab-diary")) && (await st(a)).water[T()] === 1500);

// 8) Lebenskompass hakt aus der Datenbank ab, Abwählen bleibt
const k = await dev({ path: "lebenskompass/" }); await k.waitForTimeout(900);
const hab = () => k.evaluate((d) => { const s = LK.state(), x = s.days[d] || { habits: {} }; return s.habits.filter(h => x.habits && x.habits[h.id]).map(h => h.name).join("|"); }, T());
if (new Date().getHours() >= 3) {
  is("Lebenskompass: Ashwagandha abgehakt", /Ashwagandha/.test(await hab()), await hab());
  await k.click('.htile.on:has-text("Ashwagandha")'); await k.waitForTimeout(1800); await k.evaluate(() => LK.sync()); await k.waitForTimeout(500);
  is("Lebenskompass: Abgewählt bleibt abgewählt", !/Ashwagandha/.test(await hab()), await hab());
}
is("Lebenskompass: Kcal-Ziel gestern abgehakt", await k.evaluate((d) => { const s = LK.state(); return s.habits.some(h => /kcal/i.test(h.name) && s.days[d] && s.days[d].habits && s.days[d].habits[h.id]); }, T(-1)));
const p1 = posts; for (let i = 0; i < 3; i++) { await k.evaluate(() => LK.sync()); await k.waitForTimeout(250); } is("Lebenskompass schreibt ohne Änderung nicht", posts === p1, posts - p1);
errors.length ? fail("JS-Fehler: " + errors.join(" | ")) : ok("keine JS-Fehler");
await browser.close();
