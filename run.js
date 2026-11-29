/* Bulut tarayıcı: GitHub Actions her çalıştığında
   1) piyasa değerine göre top 10'u alır (stabil/sarılı coinler hariç),
   2) 4 saatlik mumları çeker (CoinGecko kotasını korumak için ~2 saatte bir; arada önbellek + anlık fiyat),
   3) tarayıcıdaki motorun AYNISI ile long/short planlarını hesaplar,
   4) sanal işlemleri açar / günceller / kapatır,
   5) sonuçları docs/data/ altına yazar (GitHub Pages paneli bunları okur),
   6) isteğe bağlı Telegram bildirimi gönderir. */
"use strict";
const fs = require("fs"), path = require("path");
const M = require("./engine.js");

const API = "https://api.coingecko.com/api/v3";
const KEY = process.env.COINGECKO_API_KEY || "";               // ücretsiz Demo anahtarı (önerilir)
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const THR = parseFloat(process.env.PAPER_THR || "1");          // 1 = sadece 4/4 (HAZIR), 0.75 = YAKIN dahil
const TOP_N = parseInt(process.env.TOP_N || "10", 10);
const OHLC_MAX_AGE = parseInt(process.env.OHLC_MAX_AGE_MIN || "110", 10) * 60000;
const MOCK = process.env.MOCK_DIR || "";                        // test için: yerel JSON dosyalarından oku
const NOW = process.env.NOW_MS ? +process.env.NOW_MS : Date.now();
const DATA = path.join(__dirname, "docs", "data");
const GAP = KEY ? 2100 : 6000;                                  // istekler arası bekleme (ms)

const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const writeJSON = (f, o) => fs.writeFileSync(f, JSON.stringify(o));
let calls = 0, lastReq = 0;

async function get(url, retries = 2) {
  if (MOCK) { calls++; const m = url.match(/coins\/markets/) ? "markets" : url.match(/coins\/([^/]+)\/ohlc/)[1];
    return readJSON(path.join(MOCK, m + ".json"), null); }
  const w = lastReq + GAP - Date.now(); if (w > 0) await sleep(w); lastReq = Date.now();
  calls++;
  let r;
  try { r = await fetch(url, { headers: Object.assign({ accept: "application/json" }, KEY ? { "x-cg-demo-api-key": KEY } : {}) }); }
  catch (e) { if (retries > 0) { await sleep(30000); return get(url, retries - 1); } throw e; }
  if (r.status === 429 && retries > 0) { console.log("  429, 60 sn bekleniyor…"); await sleep(60000); return get(url, retries - 1); }
  if (!r.ok) throw new Error("HTTP " + r.status + " " + url);
  return r.json();
}
async function telegram(text) {
  if (!TG_TOKEN || !TG_CHAT || MOCK) return;
  try { await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: "HTML", disable_web_page_preview: true }) }); }
  catch (e) { console.log("Telegram hatası:", e.message); }
}
const slim = S => ({ R: S.R, key: S.key, name: S.name, status: S.status, label: S.label, ratio: S.ratio, metCount: S.metCount,
  entry: S.entry, stop: S.stop, t1: S.t1, t2: S.t2, rr1: S.rr1, rr2: S.rr2, why: S.why, entryNote: S.entryNote, invalid: S.invalid,
  need: S.need.map(n => ({ txt: n.txt, met: n.met, note: n.note })), avoid: S.avoid.filter(a => a.hit).map(a => a.txt) });

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  const cache = readJSON(path.join(DATA, "ohlc-cache.json"), {});
  let paper = readJSON(path.join(DATA, "paper.json"), []);
  const prev = readJSON(path.join(DATA, "latest.json"), { coins: [] });
  const prevStatus = Object.fromEntries(prev.coins.flatMap(c => c.long ? [[c.sym + "|long", c.long.status], [c.sym + "|short", c.short.status]] : []));
  const msgs = [];

  const mk = await get(`${API}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=30&page=1&price_change_percentage=24h`);
  const top = mk.filter(c => { const s = (c.symbol || "").toUpperCase();
    return !M.EXCLUDE.has(s) && !(Math.abs((c.current_price || 0) - 1) < 0.03 && Math.abs(c.price_change_percentage_24h || 0) < 1); }).slice(0, TOP_N);

  const coins = [];
  for (const [i, c] of top.entries()) {
    const sym = c.symbol.toUpperCase(), price = c.current_price;
    const out = { rank: i + 1, sym, id: c.id, name: c.name, price, ch24: c.price_change_percentage_24h };
    try {
      let ent = cache[c.id];
      if (!ent || NOW - ent.t > OHLC_MAX_AGE) { const raw = await get(`${API}/coins/${c.id}/ohlc?vs_currency=usd&days=30`); ent = cache[c.id] = { t: NOW, raw }; }
      // önbellekteki mumlara anlık fiyatı işle: son mumun kapanışı/uç değerleri güncellenir
      const raw = ent.raw.map(x => x.slice());
      const last = raw[raw.length - 1];
      if (NOW > last[0]) raw.push([Math.min(NOW, last[0] + M.CANDLE_MS), last[4], Math.max(last[4], price), Math.min(last[4], price), price]);
      else { last[2] = Math.max(last[2], price); last[3] = Math.min(last[3], price); last[4] = price; }
      if (raw.length < M.WARMUP + 20) throw new Error("az veri");
      const R = M.compute(raw.map(([t, o, h, l, cl]) => ({ t, o, h, l, c: cl })));
      const E = M.engine(R);
      Object.assign(out, { regime: E.regime.label, regimeTxt: E.regime.txt, long: slim(E.long), short: slim(E.short), ohlcAge: Math.round((NOW - ent.t) / 60000),
        rsi: R[R.length - 1].rsi, bw: R[R.length - 1].bw, atrPct: R[R.length - 1].atr / price * 100 });

      // sinyal geçişleri
      for (const d of ["long", "short"]) {
        const S = E[d], D = d === "long" ? "LONG" : "SHORT";
        if (S.status === "ready" && prevStatus[sym + "|" + d] !== "ready")
          msgs.push(`${d === "long" ? "🟢" : "🔴"} <b>${sym} ${D} HAZIR</b> — ${S.name}\nGiriş ≈ ${M.usd(S.entry)} · Stop ${M.usd(S.stop)} · H1 ${M.usd(S.t1)} (R:R ${M.fmt(S.rr1, 2)})`);
      }
      // sanal işlemler: güncelle
      const ev = [];
      paper.filter(p => p.sym === sym && p.state !== "closed").forEach(p => M.paperStep(p, R, price, NOW, ev));
      ev.forEach(({ p }) => msgs.push(`📝 Sanal ${p.dir === "long" ? "LONG" : "SHORT"} kapandı: <b>${p.sym}</b> · ${p.exitWhy} · <b>${(p.resR >= 0 ? "+" : "") + M.fmt(p.resR, 2)}R</b> (${M.pct(p.pnl, 2)})`));
      // sanal işlemler: aç
      if (THR > 0) for (const d of ["long", "short"]) {
        const S = E[d], sg = d === "long" ? 1 : -1;
        if (S.status === "avoid" || S.ratio < THR - 1e-9) continue;
        if (paper.some(p => p.sym === sym && p.dir === d && p.state !== "closed")) continue;
        if (!(sg * (price - S.stop) > 0) || !(sg * (S.t1 - price) > 0)) continue;
        const Rk = sg * (price - S.stop);
        if (Rk < 0.5 * S.R) continue;                                // fiyat stopa çok yakın: risk/getiri bozulur
        paper.push({ id: NOW + "-" + sym + "-" + d, sym, name: c.name, dir: d, key: S.key, setup: S.name, score: S.ratio, label: S.label, regime: E.regime.label,
          openT: NOW, entry: price, stop0: S.stop, stop: S.stop, t1: S.t1, t2: S.t2, R: Rk, rr1: sg * (S.t1 - price) / Rk, rr2: sg * (S.t2 - price) / Rk,
          state: "open", hi: price, lo: price, last: price, lastT: NOW, obs: [[NOW, price]], resR: 0, pnl: 0 });
        msgs.push(`📝 Sanal ${d === "long" ? "LONG" : "SHORT"} açıldı: <b>${sym}</b> · ${S.name} · giriş ${M.usd(price)}, stop ${M.usd(S.stop)}, H1 ${M.usd(S.t1)}`);
      }
    } catch (e) { out.err = String(e.message || e); console.log(sym, "hata:", out.err); }
    coins.push(out);
  }
  // top 10'dan düşen coinlerdeki açık işlemler: sadece fiyatla güncelle (mum yok)
  const priceOf = Object.fromEntries(mk.map(c => [c.symbol.toUpperCase(), c.current_price]));
  paper.filter(p => p.state !== "closed" && !coins.some(c => c.sym === p.sym && !c.err) && priceOf[p.sym]).forEach(p => {
    const ev = []; M.paperStep(p, [], priceOf[p.sym], NOW, ev); ev.forEach(({ p }) => msgs.push(`📝 Sanal kapandı: <b>${p.sym}</b> · ${p.exitWhy} · ${(p.resR >= 0 ? "+" : "") + M.fmt(p.resR, 2)}R`)); });

  // önbelleği top 10 ile sınırla
  Object.keys(cache).forEach(id => { if (!top.some(c => c.id === id)) delete cache[id]; });
  writeJSON(path.join(DATA, "ohlc-cache.json"), cache);
  writeJSON(path.join(DATA, "paper.json"), paper);
  writeJSON(path.join(DATA, "latest.json"), { updated: NOW, thr: THR, calls, coins });
  const s = M.perfStats(paper);
  console.log(`Tamam: ${coins.filter(c => !c.err).length}/${coins.length} coin, ${calls} API isteği, ${s.n} sanal işlem (${s.open} açık), toplam ${M.fmt(s.totR || 0, 2)}R`);
  msgs.forEach(m => console.log("  » " + m.replace(/<[^>]+>/g, "")));
  for (const m of msgs) await telegram(m);
})().catch(e => { console.error(e); process.exit(1); });
