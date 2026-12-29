// MB FIT — Geräte-Abgleich über Marcos eigene Supabase-Datenbank (Zustimmung Marco 29.12.2026).
// Gleiche Anmeldung wie der Lebenskompass (AUTH_KEY). Tabelle lk_docs, Zeilen "fit:base" (Profil, Supplements,
// Lebensmittel, Vorlagen, Phase) und "fit:JJJJ-MM" (alles mit Datum). Jeder Einzelwert trägt einen Zeitstempel,
// der neuere gewinnt; Gelöschtes wird als Löschvermerk (x) mitgeführt. Fotos und der Whoop-Schlüssel bleiben lokal.
"use strict";
const FitSync = (() => {
  const SB_URL = "https://ckscoezravjwtcrjxckr.supabase.co", SB_KEY = "sb_publishable_8eadKa2_HTc-CFGb7mRcUw_7DGLYB6D";
  const AUTH_KEY = "lebenskompass.auth2", META_KEY = "fittracker:sync", OK_KEY = "fittracker:syncok";
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } } };
  const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  // Schlüssel sortiert ausgeben: die Datenbank gibt Felder in anderer Reihenfolge zurück als wir sie schicken.
  const canon = (v) => v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? "[" + v.map(x => canon(x === undefined ? null : x)).join() + "]"
    : "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join() + "}";
  const hash = (v) => { const s = canon(v); let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };

  // ---------- Zustand ↔ Einzelwerte ----------
  function items() {
    const o = {}, put = (k, d, v) => { if (v !== undefined) o[k] = { d, v }; }, mon = (d) => String(d).slice(0, 7);
    for (const k of Object.keys(state.profile)) put("p:" + k, "base", state.profile[k]);
    put("phase", "base", state.phase || null);
    for (const f of state.foods) if (f && f.name) put("f:" + foodKey(f.name), "base", f);
    for (const t of state.templates) put("t:" + t.id, "base", t);
    for (const s of state.supplements) put("s:" + s.id, "base", s);
    for (const e of state.entries) if (e && e.id && e.date) put("e:" + e.id, mon(e.date), e);
    for (const w of state.weights) if (w && w.date) put("w:" + w.date, mon(w.date), w);
    for (const d of Object.keys(state.suppLog)) for (const id of Object.keys(state.suppLog[d] || {})) if (state.suppLog[d][id]) put("sl:" + d + ":" + id, mon(d), true);
    for (const d of Object.keys(state.water)) put("wa:" + d, mon(d), state.water[d]);
    for (const d of Object.keys(state.bodyLog)) put("b:" + d, mon(d), state.bodyLog[d]);
    for (const d of Object.keys(state.journal)) {
      const j = state.journal[d] || {};
      for (const k of Object.keys(j.flags || {})) put("j:" + d + ":f:" + k, mon(d), !!j.flags[k]);
      if (j.mood) put("j:" + d + ":mood", mon(d), j.mood);
      if (j.note) put("j:" + d + ":note", mon(d), j.note);
    }
    return o;
  }
  function setItem(key, v) {
    const p = key.split(":"), t = p[0], rest = key.slice(t.length + 1), del = v === undefined;
    const inList = (list, same) => { const i = list.findIndex(same); if (del) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = v; else list.push(v); };
    if (t === "p") state.profile[rest] = del ? DEFAULT.profile[rest] : v;
    else if (t === "phase") state.phase = v || null;
    else if (t === "f") inList(state.foods, x => foodKey(x.name) === rest);
    else if (t === "t") inList(state.templates, x => x.id === rest);
    else if (t === "s") inList(state.supplements, x => x.id === rest);
    else if (t === "e") inList(state.entries, x => x.id === rest);
    else if (t === "w") { inList(state.weights, x => x.date === rest); state.weights.sort((a, b) => a.date.localeCompare(b.date)); }
    else if (t === "wa") { if (del) delete state.water[rest]; else state.water[rest] = v; }
    else if (t === "b") { if (del) delete state.bodyLog[rest]; else state.bodyLog[rest] = v; }
    else if (t === "sl") {
      const d = p[1], id = p.slice(2).join(":"), m = state.suppLog[d] || {};
      if (del) delete m[id]; else m[id] = true;
      if (Object.keys(m).length) state.suppLog[d] = m; else delete state.suppLog[d];
    } else if (t === "j") {
      const d = p[1], j = state.journal[d] || { flags: {}, mood: 0, note: "" }; if (!j.flags) j.flags = {};
      if (p[2] === "f") { const k = p.slice(3).join(":"); if (del) delete j.flags[k]; else j.flags[k] = v; }
      else j[p[2]] = del ? (p[2] === "mood" ? 0 : "") : v;
      if (Object.keys(j.flags).length || j.mood || j.note) state.journal[d] = j; else delete state.journal[d];
    }
  }
  // Unberührte Startwerte (Beispiel-Supplements, Standardziele) dürfen echte Daten nie überschreiben.
  function pristine(k, v) {
    if (k === "phase") return !v;
    if (k.startsWith("p:")) return canon(v) === canon(DEFAULT.profile[k.slice(2)] === undefined ? null : DEFAULT.profile[k.slice(2)]);
    if (k.startsWith("s:")) return SEED_SUPPS.some(s => s.name === v.name && s.dose === v.dose && s.when === v.when) && !Object.values(state.suppLog).some(m => m && m[v.id]);
    return false;
  }

  // ---------- Änderungen erkennen: m[key]=[Zeit,Prüfwert,Dokument], x[key]=[Löschzeit,Dokument] ----------
  const fresh = () => ({ m: {}, x: {}, r: {}, d: {}, l: null });
  const loadMeta = () => { const m = parse(ls.get(META_KEY)); return m && m.m && m.x && m.r && m.d ? m : null; };
  let meta = loadMeta(), timer = null, dtimer = null, running = false, again = false;
  const st = { msg: "", fails: 0, stage: "email", email: "", err: "", busy: false };
  const saveMeta = () => ls.set(META_KEY, JSON.stringify(meta));
  function diff(nowTs) {
    const cur = items(), t = Date.now(); let n = 0;
    if (meta) {
      const known = Object.keys(meta.m), gone = known.filter(k => !cur[k]);
      // Schutz: Ist plötzlich über die Hälfte weg, hat der Browser Daten verloren. Dann holen statt überall löschen.
      if (gone.length > 20 && gone.length > known.length / 2) meta = null;
      else for (const k of gone) { const d = meta.m[k][2]; delete meta.m[k]; meta.x[k] = [t, d]; meta.d[d] = 1; n++; }
    }
    const first = !meta && !nowTs; if (!meta) meta = fresh();
    for (const k of Object.keys(cur)) {
      const { d, v } = cur[k], h = hash(v), m = meta.m[k];
      if (m && m[1] === h) continue;
      meta.m[k] = [first ? (pristine(k, v) ? 0 : 1) : t, h, d]; delete meta.x[k]; meta.d[d] = 1; n++;
    }
    if (n) saveMeta();
    return n;
  }
  function localDoc(doc) {
    const cur = items(), o = { i: {}, x: {} };
    for (const k of Object.keys(cur)) if (cur[k].d === doc && meta.m[k]) o.i[k] = [meta.m[k][0], cur[k].v];
    for (const k of Object.keys(meta.x)) if (meta.x[k][1] === doc) o.x[k] = meta.x[k][0];
    return o;
  }
  // Gleiches Supplement auf zwei Geräten hat verschiedene Kennungen → auf die der Datenbank umstellen.
  function alignSupps(remote) {
    const byName = {}; for (const k of Object.keys(remote.i)) if (k.startsWith("s:")) byName[foodKey(remote.i[k][1].name)] = k.slice(2);
    for (const s of state.supplements) {
      const to = byName[foodKey(s.name)], from = s.id;
      if (!to || to === from || remote.i["s:" + from] || state.supplements.some(x => x.id === to)) continue;
      s.id = to; delete meta.m["s:" + from]; meta.m["s:" + to] = [0, hash(s), "base"];
      for (const d of Object.keys(state.suppLog)) if (state.suppLog[d][from]) {
        const old = meta.m["sl:" + d + ":" + from]; delete state.suppLog[d][from]; state.suppLog[d][to] = true;
        delete meta.m["sl:" + d + ":" + from]; meta.m["sl:" + d + ":" + to] = [old ? old[0] : 1, hash(true), d.slice(0, 7)]; meta.d[d.slice(0, 7)] = 1;
      }
    }
  }
  function merge(doc, remote) {
    let ch = false; const ri = remote.i || {}, rx = remote.x || {};
    if (doc === "base") {
      alignSupps({ i: ri });
      if (!meta.l) for (const s of state.supplements.slice()) if (!ri["s:" + s.id] && pristine("s:" + s.id, s)) { setItem("s:" + s.id, undefined); delete meta.m["s:" + s.id]; ch = true; }
    }
    for (const k of Object.keys(ri)) {
      const [rt, v] = ri[k], m = meta.m[k], x = meta.x[k], h = hash(v);
      if (m && m[1] === h) { m[0] = Math.max(m[0], rt); continue; }
      if ((m ? m[0] : x ? x[0] : -1) > rt || (!m && x && x[0] === rt)) continue;
      setItem(k, v); meta.m[k] = [rt, h, doc]; delete meta.x[k]; ch = true;
    }
    for (const k of Object.keys(rx)) {
      const m = meta.m[k];
      if (m && m[0] > rx[k]) continue;
      if (m) { setItem(k, undefined); delete meta.m[k]; ch = true; }
      meta.x[k] = [Math.max(rx[k], meta.x[k] ? meta.x[k][0] : 0), doc];
    }
    return ch;
  }

  // ---------- Anmeldung ----------
  const getSess = () => { const s = parse(ls.get(AUTH_KEY)); return s && s.rt ? s : null; };
  const jwt = (t) => { try { return JSON.parse(decodeURIComponent(escape(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))))); } catch { return {}; } };
  const setSess = (j) => { if (!j) return ls.set(AUTH_KEY, null); const c = jwt(j.access_token); ls.set(AUTH_KEY, JSON.stringify({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000, email: (j.user && j.user.email) || c.email || "", uid: (j.user && j.user.id) || c.sub || "" })); };
  async function api(method, path, body, tok, prefer) {
    const h = { apikey: SB_KEY, "Content-Type": "application/json" }; if (tok) h.Authorization = "Bearer " + tok; if (prefer) h.Prefer = prefer;
    const r = await fetch(SB_URL + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), j = parse(await r.text());
    if (!r.ok) { const e = new Error((j && (j.msg || j.error_description || j.message)) || "HTTP " + r.status); e.status = r.status; throw e; }
    return j;
  }
  async function token() {
    const s = getSess(); if (!s) throw Object.assign(new Error("nologin"), { out: true });
    if (s.exp - Date.now() > 60000) return s;
    try { setSess(await api("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: s.rt })); }
    catch (e) {
      const n = getSess(); if (n && n.rt !== s.rt) return n; // Lebenskompass hat gerade erneuert
      if ([400, 401, 403].includes(e.status)) { setSess(null); e.out = true; }
      throw e;
    }
    return getSess();
  }
  async function sendLink(email) {
    st.busy = true; st.err = ""; card();
    try { await api("POST", "/auth/v1/otp?redirect_to=" + encodeURIComponent(LK_URL), { email, create_user: true }); st.stage = "code"; st.email = email; }
    catch (e) { st.err = e.status === 429 ? "Es sind nur wenige Mails pro Stunde möglich. Bitte später noch einmal versuchen." : "Senden fehlgeschlagen: " + e.message; }
    st.busy = false; card();
  }
  async function useLink(txt) {
    st.busy = true; st.err = ""; card();
    try {
      if (txt.includes("access_token=")) {
        const q = new URLSearchParams(txt.slice(txt.indexOf("#") + 1)); if (!q.get("refresh_token")) throw new Error("unvollständig");
        setSess({ access_token: q.get("access_token"), refresh_token: q.get("refresh_token"), expires_in: q.get("expires_in") });
      } else {
        const m = txt.match(/[?&]token=([^&#\s]+)/), ty = (txt.match(/[?&]type=([a-z_]+)/) || [])[1] || "magiclink";
        setSess(await api("POST", "/auth/v1/verify", m ? { type: ty, token_hash: decodeURIComponent(m[1]) } : { type: "email", email: st.email, token: txt.replace(/\s/g, "") }));
      }
      st.stage = "email"; st.busy = false; card(); run(true);
    } catch { st.busy = false; st.err = "Link ungültig oder abgelaufen. Bitte neu anfordern."; card(); }
  }

  // ---------- Abgleich ----------
  const typing = () => { const a = document.activeElement; return !document.hidden && ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || !!document.querySelector(".sheet.show:not(#obSheet)") || document.body.classList.contains("cam-open")); };
  // Anderes Fenster derselben App hat gespeichert → dessen Stand übernehmen, bevor wir vergleichen.
  let raw = ls.get(LS_KEY);
  function reload() { const r = ls.get(LS_KEY); if (r && r !== raw) { raw = r; state = load(); meta = loadMeta(); return true; } return false; }
  async function run(force) {
    if (!getSess()) return card();
    if (running) { again = true; return; }
    if (typing() && !force) { schedule(5000); return; }
    running = true; again = false; let changed = reload(), open = null;
    try {
      diff(); const s = await token();
      if (meta.l && meta.l !== s.uid) { meta = null; diff(); }
      const remote = {};
      for (let off = 0; ; off += 1000) {
        const rows = await api("GET", "/rest/v1/lk_docs?select=key,updated_at&key=like.fit:*&order=key&limit=1000&offset=" + off, null, s.at);
        for (const r of rows || []) remote[r.key.slice(4)] = r.updated_at;
        if (!rows || rows.length < 1000) break;
      }
      if (!meta.l && Object.keys(remote).length) for (const k of Object.keys(meta.m)) meta.m[k][0] = Math.min(meta.m[k][0], 1); // neues Gerät: Datenbank hat Vorrang
      const todo = [...new Set([...Object.keys(remote).filter(k => meta.r[k] !== remote[k]), ...Object.keys(meta.d)])].sort((a, b) => (b === "base") - (a === "base") || a.localeCompare(b));
      for (const doc of todo) {
        const row = remote[doc] ? (await api("GET", "/rest/v1/lk_docs?select=data,updated_at&key=eq.fit:" + doc, null, s.at))[0] : null;
        diff(); // was in der Zwischenzeit eingegeben wurde, zählt mit
        if (row && row.data && merge(doc, row.data)) { changed = true; raw = JSON.stringify(state); if (!ls.set(LS_KEY, raw)) throw new Error("Speicher voll"); }
        const mine = localDoc(doc); delete meta.d[doc]; if (row) meta.r[doc] = row.updated_at;
        open = doc;
        if (!row || canon({ i: row.data.i || {}, x: row.data.x || {} }) !== canon(mine)) {
          const r = await api("POST", "/rest/v1/lk_docs?on_conflict=user_id,key&select=updated_at", { user_id: s.uid, key: "fit:" + doc, data: mine }, s.at, "resolution=merge-duplicates,return=representation");
          if (r && r[0]) meta.r[doc] = r[0].updated_at;
        }
        open = null; saveMeta();
      }
      meta.l = s.uid; saveMeta(); st.msg = ""; st.fails = 0; ls.set(OK_KEY, String(Date.now()));
    } catch (e) {
      if (open && meta) meta.d[open] = 1; if (meta) saveMeta();
      if (e.out) st.msg = "Bitte neu anmelden."; else { st.msg = "Abgleich gerade nicht möglich. Er wird automatisch wiederholt."; st.fails++; }
      if (!e.status && !e.out && !(e instanceof TypeError)) console.error(e);
    }
    running = false;
    if (changed) { if (state.entries.length + state.weights.length) finishOb(); redraw(); }
    card(); renderNudges(); link(); if (again) schedule(1000);
  }
  let late = false;
  function redraw() { if (typing()) { late = true; return; } late = false; renderAll(); if (!whoopKey()) drawTrend(); }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => run(), ms); }
  function touch() { raw = ls.get(LS_KEY); clearTimeout(dtimer); dtimer = setTimeout(() => { if (diff() && getSess()) schedule(1500); }, 400); }
  // Nach Backup-Import: Inhalt des Backups gilt als neu; was dort fehlt, kommt aus der Datenbank zurück statt gelöscht zu werden.
  function imported() { const l = meta && meta.l; meta = null; diff(true); meta.l = l; saveMeta(); raw = ls.get(LS_KEY); schedule(500); }

  // ---------- Anzeige ----------
  const lastOk = () => +ls.get(OK_KEY) || 0;
  const active = () => !!getSess() && Date.now() - lastOk() < 3 * 864e5;
  function when(t) { const d = new Date(t), h = pad2(d.getHours()) + ":" + pad2(d.getMinutes()); return d.toDateString() === new Date().toDateString() ? "heute um " + h : d.toLocaleDateString("de-DE") + " um " + h; }
  function card() {
    const box = $("#syncBox"); if (!box) return;
    const s = getSess(), err = st.err ? `<p class="hint" style="color:var(--red)">${esc(st.err)}</p>` : "", dis = st.busy ? " disabled" : "";
    if (s) {
      box.innerHTML = `<p class="hint">Angemeldet als <b>${esc(s.email)}</b>. ${st.msg ? `<span style="color:var(--red)">${esc(st.msg)}</span>` : lastOk() ? "Zuletzt abgeglichen " + when(lastOk()) + "." : "Erster Abgleich läuft …"} Fotos bleiben nur auf diesem Gerät.</p>
        <div class="row"><button class="ghost" id="syNow">Jetzt abgleichen</button><button class="ghost" id="syOut">Abmelden</button></div>`;
      $("#syNow").onclick = () => run(true);
      $("#syOut").onclick = () => { if (confirm("Auf diesem Gerät abmelden? Im selben Browser wird auch der Lebenskompass abgemeldet. Deine Daten bleiben hier gespeichert.")) { setSess(null); st.msg = ""; card(); link(); renderNudges(); } };
    } else if (st.stage === "code") {
      box.innerHTML = `<p class="hint">Mail an <b>${esc(st.email)}</b> ist unterwegs. <b>Den Link nicht antippen</b>, sondern lange drücken, „Link kopieren“ wählen und hier einfügen.</p>
        <div class="field"><label for="syCode">Link aus der Mail</label><input id="syCode" autocomplete="off" autocapitalize="off" /></div>${err}
        <div class="row"><button class="primary" id="syGo"${dis}>Anmelden</button><button class="ghost" id="syBack">Zurück</button></div>`;
      $("#syGo").onclick = () => { const v = $("#syCode").value.trim(); if (v.length > 3) useLink(v); };
      $("#syBack").onclick = () => { st.stage = "email"; st.err = ""; card(); };
    } else {
      box.innerHTML = `<p class="hint">${st.msg ? `<span style="color:var(--red)">${esc(st.msg)}</span> ` : ""}Einmal anmelden, dann gleichen sich deine Geräte von selbst ab und der Lebenskompass hakt Kcal-Ziel und Supplements ab. Essen, Gewicht, Supplements, Journal und Whoop-Werte liegen dann auch in deiner eigenen Datenbank. Fotos bleiben nur auf diesem Gerät.</p>
        <div class="field"><label for="syMail">E-Mail</label><input id="syMail" type="email" autocomplete="email" autocapitalize="off" value="${esc(st.email)}" /></div>${err}
        <div class="row"><button class="primary" id="syGo"${dis}>Anmelde-Link senden</button></div>`;
      $("#syGo").onclick = () => { const v = $("#syMail").value.trim(); if (v.indexOf("@") < 1) { st.err = "Bitte eine gültige E-Mail eingeben."; card(); } else sendLink(v); };
    }
  }
  function link() { const a = $("#toLK"); if (a) a.textContent = getSess() ? "Lebenskompass öffnen →" : "Tag an Lebenskompass übergeben →"; }
  function nudge() {
    if (+ls.get("fittracker:synclater") > Date.now()) return "";
    const b = (t, x, go) => `<div class="card nudge"><div class="nudge-t">${t}</div><div class="nudge-s">${x}</div><div class="row nudge-b"><button class="primary" id="syNudge">${go}</button><button class="ghost" id="syLater">Später</button></div></div>`;
    if (!getSess()) return state.entries.length + state.weights.length ? b("Geräte-Abgleich einrichten", "Deine Daten liegen nur auf diesem Gerät. Einmal anmelden, dann sind sie doppelt gesichert.", "Anmelden") : "";
    if (st.fails >= 3 && navigator.onLine !== false && Date.now() - lastOk() > 864e5) return b("Abgleich klappt nicht", (lastOk() ? "Letzter Abgleich " + when(lastOk()) + "." : "Noch kein Abgleich gelungen.") + " Deine Daten sind auf diesem Gerät gespeichert.", "Ansehen");
    return "";
  }
  function bindNudge() {
    const g = $("#syNudge"), l = $("#syLater");
    if (g) g.onclick = () => { switchTab("goals"); card(); const c = $("#syncCard"); if (c) c.scrollIntoView({ block: "center" }); };
    if (l) l.onclick = () => { ls.set("fittracker:synclater", String(Date.now() + 7 * 864e5)); renderNudges(); };
  }
  function start() {
    diff(); card(); link(); renderNudges(); run();
    document.addEventListener("visibilitychange", () => { if (document.hidden) { if (diff() || Object.keys(meta.d).length) run(true); } else { if (reload()) redraw(); run(); } });
    document.addEventListener("focusout", () => setTimeout(() => { if (late) redraw(); }, 300));
    window.addEventListener("storage", (e) => { if (e.key === LS_KEY && reload()) redraw(); if (e.key === AUTH_KEY) { card(); link(); } });
    setInterval(() => { if (late) redraw(); if (!document.hidden) run(); }, 60000);
  }
  return { start, touch, imported, active, nudge, bindNudge, run, session: getSess };
})();
FitSync.start();
