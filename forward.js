/* İLERİ TEST — kuralları 1 Ocak 2027'de SABİTLENEN iki kitabı canlı veride sanal olarak işletir.
   Her taramada (15 dk) çalışır; Bitget USDT-M 4s ve 15dk mumlarını kullanır (anahtar gerekmez).
   Kurallar backtest_a4.js'teki "İleri test referansı" kitaplarıyla AYNIDIR — 2-3 ay boyunca DEĞİŞTİRİLMEZ.

   GİRİŞ (iki kitapta aynı, sadece LONG):
     yön  : günlük Supertrend(10,3) yukarı + günlük kapanış > günlük EMA50 + 4s Supertrend(10,3) yukarı (kapanmış mumlar)
     desen: son 3 adet 4s mumdan birinin dibi EMA20'ye değmiş/altına inmiş; sinyal mumu EMA20 üstünde ve önceki mumun tepesinin üstünde kapanmış
     stop : son 5 adet 4s mumun dibi − 0,2 ATR(4s); stop mesafesi 0,5–4 ATR
     emir : sinyal mumu kapanış fiyatına limit; 2 saat (8 adet 15dk mum) içinde dolmazsa iptal
     risk : coin başına tek pozisyon, kitap başına aynı anda en fazla 3 pozisyon
   KİTAP "k1k2" (Kâr 1 / Kâr 2): K1 = +1,5R, K2 = +3R · +0,75R'de stop girişe, sonra 5×ATR(15dk) iz (asla girişin altına inmez)
     · K1'de yarısı kapanır, stop K1'e sabitlenir, K2 beklenir · en fazla 96 saat
   KİTAP "iz" (hedefsiz iz süren stop): +1R'de stop girişe, sonra 6×ATR(15dk) iz · hedef yok · en fazla 96 saat
   Yönetim 15dk mumlarıyla; mum içinde önce stop (temkinli). Komisyon: giriş/hedef limit %0,02, stop/süre piyasa %0,06;
   tahmini fonlama: 8 saatte bir pozisyon değerinin %0,01'i (sonuçtan düşülür). */
"use strict";
const fs = require("fs"), path = require("path");

const M15 = 15 * 60e3, H4 = 4 * 3600e3, D1 = 24 * 3600e3;
const START = Date.parse(process.env.FWD_START || "2027-01-01T00:00:00Z");
const MOCK = process.env.MOCK_DIR || "";
const NOW = process.env.NOW_MS ? +process.env.NOW_MS : Date.now();
const FILE = process.env.FWD_FILE || path.join(__dirname, "docs", "data", "ileri.json");
const CAP = 3, MAX_HOLD = 96 * 3600e3, MAKER = 0.02, TAKER = 0.06, FUND_8H = 0.01, K1R = 1.5, K2R = 3, EXPIRE = 8;
const BOOKS = {
  k1k2: { name: "Kâr 1 / Kâr 2", k1k2: true, partial: true, beTrig: 0.75, trailK: 5 },
  iz:   { name: "İz süren stop (hedefsiz)", k1k2: false, partial: false, beTrig: 1, trailK: 6 },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };

/* ---------- veri (t = kapanış zamanı; sadece KAPANMIŞ mumlar) ---------- */
async function getJSON(url) {
  for (let k = 0; k < 3; k++) {
    try { const r = await fetch(url, { headers: { accept: "application/json" } }); if (r.ok) return r.json(); throw new Error("HTTP " + r.status); }
    catch (e) { if (k === 2) throw e; await sleep(1500); }
  }
}
async function candles(sym, gran, size, limit, since) {
  if (MOCK) {
    const all = readJSON(path.join(MOCK, `${sym}-${gran}.json`), []);
    return all.filter(k => k[0] <= NOW).slice(gran === "4H" ? -limit : 0).filter(k => !since || k[0] > since);
  }
  const map = new Map(); let end = NOW;
  for (let page = 0; page < 12; page++) {
    const ep = page === 0 ? "candles" : "history-candles", lim = page === 0 ? limit : 200;
    const j = await getJSON(`https://api.bitget.com/api/v2/mix/market/${ep}?symbol=${sym}USDT&productType=usdt-futures&granularity=${gran}&limit=${lim}&endTime=${end}`);
    if (!j || j.code !== "00000") throw new Error("Bitget: " + (j && j.msg));
    const d = (j.data || []).map(k => [+k[0] + size, +k[1], +k[2], +k[3], +k[4]]);
    if (!d.length) break;
    d.forEach(k => map.set(k[0], k));
    const earliest = Math.min(...d.map(k => k[0] - size));
    if (gran === "4H" || !since || earliest <= since) break;       // 15dk: son işlenen muma kadar geriye git
    end = earliest - 1; await sleep(100);
  }
  return [...map.values()].filter(k => k[0] <= NOW && (!since || k[0] > since)).sort((a, b) => a[0] - b[0]);
}

/* ---------- göstergeler (backtest_mtf.js ile aynı) ---------- */
function ema(a, n) { const k = 2 / (n + 1), o = []; a.forEach((v, i) => o.push(i ? o[i - 1] + k * (v - o[i - 1]) : v)); return o; }
function atr(c, n) { const o = []; let p = null;
  c.forEach((k, i) => { const tr = i ? Math.max(k[2] - k[3], Math.abs(k[2] - c[i - 1][4]), Math.abs(k[3] - c[i - 1][4])) : k[2] - k[3]; p = p == null ? tr : p + (tr - p) / n; o.push(p); }); return o; }
function supertrend(c, n = 10, mult = 3) {
  const a = atr(c, n), dir = [], up = [], dn = [];
  c.forEach((k, i) => { const hl2 = (k[2] + k[3]) / 2, bu = hl2 + mult * a[i], bl = hl2 - mult * a[i];
    if (!i) { up.push(bu); dn.push(bl); dir.push(1); return; }
    const pc = c[i - 1][4];
    up.push(bu < up[i - 1] || pc > up[i - 1] ? bu : up[i - 1]); dn.push(bl > dn[i - 1] || pc < dn[i - 1] ? bl : dn[i - 1]);
    const d = dir[i - 1]; dir.push(d === 1 ? (k[4] < dn[i] ? -1 : 1) : (k[4] > up[i] ? 1 : -1)); });
  return dir;
}
function daily(h4) {                                  // 4s mumlardan UTC günlük (sadece 6 mumu tamam olan günler)
  const out = []; let cur = null, cnt = 0, key = null;
  for (const k of h4) { const kk = Math.floor((k[0] - 1) / D1);
    if (kk !== key) { if (cur && cnt === 6) out.push(cur); key = kk; cur = [(kk + 1) * D1, k[1], k[2], k[3], k[4]]; cnt = 1; }
    else { cur[2] = Math.max(cur[2], k[2]); cur[3] = Math.min(cur[3], k[3]); cur[4] = k[4]; cnt++; } }
  if (cur && cnt === 6) out.push(cur);
  return out;
}
/* son KAPANMIŞ 4s mumdaki long sinyali (backtest_a4.js prepare ile aynı desen) */
function signalAt(h4, i) {
  const d = daily(h4.slice(0, i + 1)); if (d.length < 56 || i < 55) return null;
  const dST = supertrend(d), dE50 = ema(d.map(k => k[4]), 50), hST = supertrend(h4.slice(0, i + 1));
  const pd = d.length - 1, e20 = ema(h4.slice(0, i + 1).map(k => k[4]), 20), A = atr(h4.slice(0, i + 1), 14)[i];
  if (!(dST[pd] === 1 && d[pd][4] > dE50[pd] && hST[i] === 1)) return null;
  const k = h4[i], p = h4[i - 1];
  if (![1, 2, 3].some(j => h4[i - j][3] <= e20[i - j]) || !(k[4] > e20[i] && k[4] > p[2])) return null;
  const stop = Math.min(...h4.slice(i - 4, i + 1).map(b => b[3])) - 0.2 * A, R = k[4] - stop;
  return R >= 0.5 * A && R <= 4 * A ? { t: k[0], px: k[4], stop } : null;
}

/* ---------- tek 15dk mumda yönetim (backtest_a4.js simulate ile aynı sıra) ---------- */
function stepBar(B, st, sym, bar, A, trades) {
  const [t, o, h, l, c] = bar, q = st.pend[sym];
  if (q) {
    if (t > q.expireT) delete st.pend[sym];
    else if (l <= q.px) {
      const e = Math.min(o, q.px), R = e - q.stop;
      if (R > 0) st.pos[sym] = { sym, dir: 1, entry: e, stop: q.stop, stop0: q.stop, R, t1: e + K1R * R, t2: e + K2R * R, k1: false, be: false, ext: e, openT: t - M15, sigT: q.sigT };
      delete st.pend[sym];
    }
  }
  const p = st.pos[sym]; if (!p) return;
  const finish = (px, why, exitFee) => {
    const legR = (px - p.entry) / p.R, legPct = (px / p.entry - 1) * 100, half = B.partial && p.k1;
    const holdH = (t - p.openT) / 3600e3, fund = FUND_8H * holdH / 8;
    const feePct = MAKER + (half ? 0.5 * MAKER + 0.5 * exitFee : exitFee) + fund;
    Object.assign(p, { exitPx: px, exitT: t, exitWhy: why, resR: half ? 0.5 * K1R + 0.5 * legR : legR, feePct });
    p.netR = p.resR - feePct / 100 * p.entry / p.R;
    p.netPct = (half ? 0.5 * (p.t1 / p.entry - 1) * 100 + 0.5 * legPct : legPct) - feePct;
    trades.push(p); delete st.pos[sym];
  };
  if (l <= p.stop) finish(Math.min(p.stop, o), p.k1 ? "Kâr 1 sonrası stop" : p.be ? (p.stop - p.entry > 1e-12 ? "İz süren stop" : "Başa baş") : "Stop", TAKER);
  else {
    if (!p.k1) {
      if (B.k1k2 && h >= p.t1) { p.k1 = true; p.k1T = t; p.stop = p.t1; }
      else {
        if (h > p.ext) p.ext = h;
        if (!p.be && p.ext - p.entry >= B.beTrig * p.R) { p.be = true; if (p.entry > p.stop) p.stop = p.entry; }
        if (p.be) { const tr = p.ext - B.trailK * A; if (tr > p.stop) p.stop = tr; }
      }
    }
    if (p.k1 && h >= p.t2) finish(p.t2, "Kâr 2", MAKER);
    else if (st.pos[sym] && t - p.openT >= MAX_HOLD) finish(c, "Süre doldu (96s)", TAKER);
  }
}

(async () => {
  const S = readJSON(FILE, null) || { start: START, created: NOW, rules: { BOOKS, CAP, K1R, K2R, maxHoldH: MAX_HOLD / 3600e3, maker: MAKER, taker: TAKER, fund8h: FUND_8H }, lastT: {}, books: {} };
  for (const id in BOOKS) S.books[id] = S.books[id] || { pos: {}, pend: {}, trades: [] };
  const latest = readJSON(path.join(__dirname, "docs", "data", "latest.json"), { coins: [] });
  const open = Object.values(S.books).flatMap(b => Object.keys(b.pos).concat(Object.keys(b.pend)));
  const base = process.env.FWD_COINS ? process.env.FWD_COINS.split(",") : (latest.coins || []).map(c => c.sym);
  const syms = [...new Set(base.concat(open))].filter(Boolean);
  if (!syms.length) { console.log("İleri test: coin listesi yok"); return; }

  const events = [], data = {};
  for (const sym of syms) {
    try {
      const h4 = await candles(sym, "4H", H4, 1000);
      const since = Math.max(S.lastT[sym] || 0, START - 2 * D1);
      const m15 = await candles(sym, "15m", M15, 1000, MOCK ? 0 : since - 200 * M15);  // ATR için 200 mum geriden
      if (h4.length < 400 || m15.length < 30) { console.log(sym, "ileri test: yetersiz veri"); continue; }
      const a15 = atr(m15, 14), sigs = new Map();
      for (let i = h4.length - 1; i >= 0 && h4[i][0] > since; i--) { const g = signalAt(h4, i); if (g && g.t >= START) sigs.set(g.t, g); }
      data[sym] = { m15, a15, sigs };
      m15.forEach((k, j) => { if (k[0] > since && k[0] >= START) events.push([k[0], sym, j]); });
      await sleep(MOCK ? 0 : 150);
    } catch (e) { console.log(sym, "ileri test veri hatası:", e.message); }
  }
  // tüm coinlerin yeni 15dk mumları zaman sırasıyla (backtest ile aynı: her zaman adımında 1) bekleyen 2) açık 3) yeni sinyal)
  events.sort((a, b) => a[0] - b[0] || syms.indexOf(a[1]) - syms.indexOf(b[1]));
  const msgs = [];
  for (const [t, sym, j] of events) {
    const D = data[sym], bar = D.m15[j], A = D.a15[j];
    for (const id in BOOKS) {
      const B = BOOKS[id], st = S.books[id], before = st.trades.length, hadPos = !!st.pos[sym];
      stepBar(B, st, sym, bar, A, st.trades);
      if (!hadPos && st.pos[sym]) msgs.push(`🧪 İleri test · ${B.name}: <b>${sym} LONG</b> açıldı · giriş ${st.pos[sym].entry.toPrecision(6)}, stop ${st.pos[sym].stop0.toPrecision(6)}`);
      st.trades.slice(before).forEach(p => msgs.push(`🧪 İleri test · ${B.name}: <b>${sym}</b> kapandı · ${p.exitWhy} · ${(p.netR >= 0 ? "+" : "") + p.netR.toFixed(2)}R`));
      const g = D.sigs.get(t);
      if (g && !st.pos[sym] && !st.pend[sym] && Object.keys(st.pos).length + Object.keys(st.pend).length < CAP)
        st.pend[sym] = { px: g.px, stop: g.stop, sigT: t, expireT: t + EXPIRE * M15 };
    }
    S.lastT[sym] = t;
  }
  S.updated = NOW;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(S));
  for (const id in BOOKS) { const b = S.books[id], c = b.trades, tot = c.reduce((x, p) => x + p.netR, 0);
    console.log(`İleri test · ${BOOKS[id].name}: ${c.length} kapalı, ${Object.keys(b.pos).length} açık, ${Object.keys(b.pend).length} bekleyen emir, toplam ${tot >= 0 ? "+" : ""}${tot.toFixed(2)}R`); }
  msgs.forEach(m => console.log("  » " + m.replace(/<[^>]+>/g, "")));
  const TG = process.env.TELEGRAM_BOT_TOKEN, CH = process.env.TELEGRAM_CHAT_ID;
  if (TG && CH && !MOCK) for (const m of msgs) { try { await fetch(`https://api.telegram.org/bot${TG}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: CH, text: m, parse_mode: "HTML" }) }); } catch (e) {} }
})().catch(e => { console.error("İleri test hatası:", e); process.exit(0); });   // hata taramayı durdurmasın
