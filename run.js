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
const V = require("./variants.js");

const API = "https://api.coingecko.com/api/v3";
const KEY = process.env.COINGECKO_API_KEY || "";               // ücretsiz Demo anahtarı (önerilir)
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "", TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const THR = parseFloat(process.env.PAPER_THR || "1");          // 1 = sadece 4/4 (HAZIR), 0.75 = YAKIN dahil
const TOP_N = parseInt(process.env.TOP_N || "10", 10);
const OHLC_MAX_AGE = parseInt(process.env.OHLC_MAX_AGE_MIN || "110", 10) * 60000;
const DAILY_MAX_AGE = 6 * 3600e3;                               // günlük kapanışlar 6 saatte bir yenilenir
const MOCK = process.env.MOCK_DIR || "";                        // test için: yerel JSON dosyalarından oku
const NOW = process.env.NOW_MS ? +process.env.NOW_MS : Date.now();
const DATA = path.join(__dirname, "docs", "data");
const GAP = KEY ? 2100 : 6000;                                  // istekler arası bekleme (ms)

const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const writeJSON = (f, o) => fs.writeFileSync(f, JSON.stringify(o));
let calls = 0, lastReq = 0;

async function get(url, retries = 2) {
  if (MOCK) { calls++; const m = url.match(/coins\/markets/) ? "markets" : url.match(/coins\/([^/]+)\/market_chart/) ? url.match(/coins\/([^/]+)\//)[1] + (/days=1(&|$)/.test(url) ? "-5m" : "-daily") : url.match(/coins\/([^/]+)\/ohlc/)[1];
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
const METHOD_INFO = [{ id: "m1", name: "Analiz 1 · Rejim/RSI-MACD" }, { id: "m2", name: "Analiz 2 · Supertrend" }];
// anlık fiyattan kapat (ters sinyalde otomatik reverse için); engine.paperStep ile aynı K/Z mantığı
function closePaperAt(p, px, now, why, closedMap) {
  const sg = p.dir === "long" ? 1 : -1, half = (p.exitMode !== "trail" && p.state === "t1");
  const leg = q => sg * (q - p.entry) / p.R, legPct = q => sg * (q / p.entry - 1) * 100;
  p.state = "closed"; p.exitPx = px; p.exitWhy = why; p.exitT = now;
  p.resR = half ? 0.5 * leg(p.t1) + 0.5 * leg(px) : leg(px);
  p.pnl = half ? 0.5 * legPct(p.t1) + 0.5 * legPct(px) : legPct(px);
  if (p.prevState !== "closed") (closedMap[p.sym + "|" + p.dir] = closedMap[p.sym + "|" + p.dir] || []).push(p);
  p.prevState = "closed";
}

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  const cache = readJSON(path.join(DATA, "ohlc-cache.json"), {});
  const dcache = readJSON(path.join(DATA, "daily-cache.json"), {});
  let paper = readJSON(path.join(DATA, "paper.json"), []);
  paper.forEach(p => { p.variant = p.variant || "temel"; p.exitMode = p.exitMode || "fixed"; });   // eski kayıtlar
  const prev = readJSON(path.join(DATA, "latest.json"), { coins: [] });
  // çift tetiklemeye karşı: son tarama çok yeniyse hiçbir şey yapma (GitHub zamanlaması + dış tetikleyici aynı anda gelebilir)
  const MIN_GAP = parseFloat(process.env.MIN_INTERVAL_MIN || "8") * 60000;
  if (!MOCK && prev.updated && NOW - prev.updated < MIN_GAP && process.env.FORCE !== "1") {
    console.log(`Son tarama ${Math.round((NOW - prev.updated) / 60000)} dk önce yapılmış; bu tetikleme atlandı.`); return; }
  const prevStatus = Object.fromEntries(prev.coins.flatMap(c => {
    const o = [];
    if (c.long) o.push([c.sym + "|m1|long", c.long.status], [c.sym + "|m1|short", c.short.status]);
    if (c.long2) o.push([c.sym + "|m2|long", c.long2.status], [c.sym + "|m2|short", c.short2.status]);
    return o;
  }));
  const msgs = [], opened = {}, closed = {};
  const vname = id => (V.VARIANTS.find(v => v.id === id) || { name: id }).name;

  const mk = await get(`${API}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=30&page=1&price_change_percentage=24h`);
  const top = mk.filter(c => { const s = (c.symbol || "").toUpperCase();
    return !M.EXCLUDE.has(s) && !(Math.abs((c.current_price || 0) - 1) < 0.03 && Math.abs(c.price_change_percentage_24h || 0) < 1); }).slice(0, TOP_N);
  // BTC önce işlenir: altcoinlerin BTC filtresi onun rejimini kullanır
  const order = top.map((c, i) => ({ c, rank: i + 1 })).sort((a, b) => (b.c.id === "bitcoin") - (a.c.id === "bitcoin"));
  let btcRegime = "unknown";

  const coins = [];
  for (const { c, rank } of order) {
    const sym = c.symbol.toUpperCase(), price = c.current_price;
    const out = { rank, sym, id: c.id, name: c.name, price, ch24: c.price_change_percentage_24h };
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
      const E = M.engine(R, "m1"), E2 = M.engine(M.compute(raw.map(([t, o, h, l, cl]) => ({ t, o, h, l, c: cl }))), "m2");
      const METHODS = [{ m: "m1", E }, { m: "m2", E: E2 }];

      // günlük trend (hata olursa "bilinmiyor" — filtre engellemez)
      let daily = { key: "unknown", label: "bilinmiyor" };
      try {
        let d = dcache[c.id];
        if (!d || NOW - d.t > DAILY_MAX_AGE) { const mc = await get(`${API}/coins/${c.id}/market_chart?vs_currency=usd&days=120&interval=daily`); d = dcache[c.id] = { t: NOW, closes: mc.prices.map(x => x[1]) }; }
        daily = V.dailyTrend(d.closes.slice(0, -1).concat([price]));
      } catch (e) { console.log(sym, "günlük veri alınamadı:", e.message); }
      if (c.id === "bitcoin") btcRegime = E.regime.key;
      const ctx = { daily: daily.key, btc: btcRegime, isBTC: c.id === "bitcoin" };

      const filt = d => Object.fromEntries(V.VARIANTS.map(v => [v.id, V.allowed(v, d, ctx).ok]));
      Object.assign(out, { regime: E.regime.label, regimeKey: E.regime.key, regimeTxt: E.regime.txt, long: slim(E.long), short: slim(E.short),
        regime2: E2.regime.label, regime2Key: E2.regime.key, long2: slim(E2.long), short2: slim(E2.short), ohlcAge: Math.round((NOW - ent.t) / 60000),
        rsi: R[R.length - 1].rsi, bw: R[R.length - 1].bw, atrPct: R[R.length - 1].atr / price * 100, daily: daily.key, dailyLabel: daily.label,
        allow: { long: filt("long"), short: filt("short") } });

      // sinyal geçişleri (her iki yöntem için)
      for (const { m, E: EM } of METHODS) for (const d of ["long", "short"]) {
        const S = EM[d], D = d === "long" ? "LONG" : "SHORT", ML = m === "m2" ? "A2·Supertrend" : "A1·Rejim";
        if (S.status === "ready" && prevStatus[sym + "|" + m + "|" + d] !== "ready") {
          const blocked = V.VARIANTS.filter(v => !V.allowed(v, d, ctx).ok).map(v => v.name);
          msgs.push(`${d === "long" ? "🟢" : "🔴"} <b>${sym} ${D} HAZIR</b> · ${ML} — ${S.name}\nGiriş ≈ ${M.usd(S.entry)} · Stop ${M.usd(S.stop)} · H1 ${M.usd(S.t1)} (R:R ${M.fmt(S.rr1, 2)})` +
            (blocked.length ? `\nFiltre engeli: ${blocked.join(", ")}` : ""));
        }
      }
      // açılış mumu kapanmış işlemler için o mumun içini 5 dk'lık fiyatlarla bir kez doldur
      const need0 = paper.filter(p => p.sym === sym && p.state !== "closed" && !p.obs0done && NOW >= Math.ceil(p.openT / M.CANDLE_MS) * M.CANDLE_MS);
      if (need0.length) try {
        const m5 = await get(`${API}/coins/${c.id}/market_chart?vs_currency=usd&days=1`);
        need0.forEach(p => { const end = Math.ceil(p.openT / M.CANDLE_MS) * M.CANDLE_MS;
          p.obs0 = m5.prices.filter(([t]) => t > p.openT && t <= end + 300000); p.obs0done = true; });
      } catch (e) { console.log(sym, "5 dk veri alınamadı:", e.message); }
      // sanal işlemler: güncelle
      const ev = [];
      paper.filter(p => p.sym === sym && p.state !== "closed").forEach(p => { p.atr0 = p.atr0 || R[R.length - 1].atr; V.step(p, R, price, NOW, ev); });
      ev.forEach(({ p }) => (closed[p.sym + "|" + p.dir] = closed[p.sym + "|" + p.dir] || []).push(p));
      // sanal işlemler: aç (her yöntem × her varyant ayrı kayıt; ters sinyalde otomatik reverse)
      if (THR > 0) for (const { m, E: EM } of METHODS) for (const d of ["long", "short"]) {
        const S = EM[d], sg = d === "long" ? 1 : -1;
        if (S.status === "avoid" || S.ratio < THR - 1e-9) continue;
        if (!(sg * (price - S.stop) > 0) || !(sg * (S.t1 - price) > 0)) continue;
        const Rk = sg * (price - S.stop);
        if (Rk < 0.5 * S.R) continue;                                // fiyat stopa çok yakın: risk/getiri bozulur
        for (const v of V.VARIANTS) {
          if (!V.allowed(v, d, ctx).ok) continue;
          const openv = paper.find(p => p.sym === sym && p.variant === v.id && (p.method || "m1") === m && p.state !== "closed");
          if (openv) {
            if (openv.dir === d) continue;                           // aynı yön zaten açık
            closePaperAt(openv, price, NOW, "Ters sinyal", closed);  // karşı yön → mevcut pozu kapat, ters aç
          }
          paper.push({ id: NOW + "-" + sym + "-" + d + "-" + v.id + "-" + m, variant: v.id, method: m, exitMode: v.exit, sym, name: c.name, dir: d, key: S.key, setup: S.name, score: S.ratio, label: S.label,
            regime: EM.regime.label, daily: daily.key, btc: btcRegime, atr0: R[R.length - 1].atr,
            openT: NOW, entry: price, stop0: S.stop, stop: S.stop, t1: S.t1, t2: S.t2, R: Rk, rr1: sg * (S.t1 - price) / Rk, rr2: sg * (S.t2 - price) / Rk,
            state: "open", hi: price, lo: price, last: price, lastT: NOW, obs: [[NOW, price]], resR: 0, pnl: 0 });
          (opened[sym + "|" + d] = opened[sym + "|" + d] || { S, price, vs: [] }).vs.push(v.name + "·" + (m === "m2" ? "A2" : "A1"));
        }
      }
    } catch (e) { out.err = String(e.message || e); console.log(sym, "hata:", out.err); }
    coins.push(out);
  }
  coins.sort((a, b) => a.rank - b.rank);
  // top 10'dan düşen coinlerdeki açık işlemler: sadece fiyatla güncelle (mum yok)
  const priceOf = Object.fromEntries(mk.map(c => [c.symbol.toUpperCase(), c.current_price]));
  paper.filter(p => p.state !== "closed" && !coins.some(c => c.sym === p.sym && !c.err) && priceOf[p.sym]).forEach(p => {
    const ev = []; V.step(p, [], priceOf[p.sym], NOW, ev); ev.forEach(({ p }) => (closed[p.sym + "|" + p.dir] = closed[p.sym + "|" + p.dir] || []).push(p)); });

  // mesajlar: aynı coin+yön için varyantlar tek mesajda toplanır
  for (const [k, o] of Object.entries(opened)) { const [sym, d] = k.split("|");
    msgs.push(`📝 Sanal ${d === "long" ? "LONG" : "SHORT"} açıldı: <b>${sym}</b> · ${o.S.name}\nGiriş ${M.usd(o.price)} · Stop ${M.usd(o.S.stop)} · H1 ${M.usd(o.S.t1)}\nVaryantlar: ${o.vs.join(", ")}`); }
  for (const [k, ps] of Object.entries(closed)) { const [sym, d] = k.split("|");
    msgs.push(`📝 Sanal ${d === "long" ? "LONG" : "SHORT"} kapandı: <b>${sym}</b>\n` + ps.map(p => `${vname(p.variant)}: ${p.exitWhy} · <b>${(p.resR >= 0 ? "+" : "") + M.fmt(p.resR, 2)}R</b> (${M.pct(p.pnl, 2)})`).join("\n")); }

  // önbellekleri top 10 ile sınırla
  Object.keys(cache).forEach(id => { if (!top.some(c => c.id === id)) delete cache[id]; });
  Object.keys(dcache).forEach(id => { if (!top.some(c => c.id === id)) delete dcache[id]; });
  writeJSON(path.join(DATA, "ohlc-cache.json"), cache);
  writeJSON(path.join(DATA, "daily-cache.json"), dcache);
  writeJSON(path.join(DATA, "paper.json"), paper);
  writeJSON(path.join(DATA, "latest.json"), { updated: NOW, thr: THR, calls, btcRegime, methods: METHOD_INFO, variants: V.VARIANTS.map(v => ({ id: v.id, name: v.name, exit: v.exit })), trailAtr: V.TRAIL_ATR, beAt: M.BE_AT, coins });
  const s = M.perfStats(paper);
  console.log(`Tamam: ${coins.filter(c => !c.err).length}/${coins.length} coin, ${calls} API isteği, BTC rejimi ${btcRegime}, ${s.n} sanal işlem (${s.open} açık), toplam ${M.fmt(s.totR || 0, 2)}R`);
  msgs.forEach(m => console.log("  » " + m.replace(/<[^>]+>/g, "").replace(/\n/g, " / ")));
  for (const m of msgs) await telegram(m);
})().catch(e => { console.error(e); process.exit(1); });
