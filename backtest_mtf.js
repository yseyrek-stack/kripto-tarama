/* A3 · ÇOK ZAMAN DİLİMLİ BACKTEST
   Yön büyük zaman diliminden, giriş/çıkış küçük zaman diliminden.

   YÖN (filtre)  : long  = günlük Supertrend(10,3) yukarı VE günlük kapanış > günlük EMA50 VE 4s Supertrend(10,3) yukarı
                   short = üçü de tersi. Uyuşmazsa işlem yok. Sadece KAPANMIŞ günlük/4s mumlar kullanılır.
   GİRİŞ (1s/15dk): trend yönünde geri çekilme + dönüş:
                   long: son 3 mumdan birinin dibi EMA20'ye değmiş/altına inmiş, sinyal mumu EMA20 üstünde VE bir önceki mumun tepesinin üstünde kapanmış.
   STOP          : son 5 mumun en dibi − 0,2 ATR (long). Stop mesafesi 0,5–4 ATR arasında olmalı.
   YÖNETİM       : kâr +beR·R'ye ulaşınca stop girişe (başa baş); sonra stop, görülen en uç fiyattan trailK·ATR geride takip eder.
                   Sabit hedef yok. En fazla 48 saat. Mum içinde önce stop kontrol edilir, sonra yeni uç/iz (temkinli sıra).
   EMİR          : piyasa = sinyalden sonraki mumun açılışından giriş, komisyon %0,06+%0,06
                   limit  = sinyal mumu kapanış fiyatına limit, sonraki 2 mumda dolarsa giriş, komisyon %0,02 (giriş) + %0,06 (stop çıkışı)
   RİSK          : coin başına tek pozisyon, aynı yönde toplam en fazla 3 pozisyon.
   16 kombinasyon: giriş zaman dilimi {1s, 15dk} × başa baş {+0,75R, +1R} × iz {2, 3 ATR} × emir {piyasa, limit}.
   Çıktı: docs/backtest/mtf.json (rapor sayfası A3 kitaplarını diğerlerinin yanında gösterir). */
"use strict";
const fs = require("fs"), path = require("path");

const M15 = 15 * 60e3, H1 = 3600e3, H4 = 4 * H1, D1 = 24 * H1;
const COINS = (process.env.BT_COINS || "BTC,ETH,BNB,XRP,SOL,TRX,DOGE,ZEC,HYPE,XMR").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const START = Date.parse((process.env.BT_START || "2024-01-01") + "T00:00:00Z");
const SPLIT = Date.parse((process.env.BT_SPLIT || "2026-01-01") + "T00:00:00Z");
const FETCH_FROM = START - 120 * D1;                    // günlük EMA50 + Supertrend ısınması
const MAX_HOLD = 48 * H1, CAP = 3;
const FEES = { market: 0.12, limit: 0.08 };              // gidiş-dönüş %
const MOCK = process.env.MOCK_DIR || "";
const OUT = path.join(__dirname, "docs", "backtest");
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- veri: 15dk mumlar (t = KAPANIŞ zamanı) ---------- */
async function getJSON(url, tries = 4) {
  for (let k = 0; k < tries; k++) {
    try { const r = await fetch(url, { headers: { accept: "application/json" } }); if (r.ok) return r.json(); if (r.status === 429) { await sleep(3000); continue; } throw new Error("HTTP " + r.status); }
    catch (e) { if (k === tries - 1) throw e; await sleep(1500); }
  }
}
async function fromBitget(sym) {
  const out = []; let end = Date.now();
  for (let page = 0; page < 1200; page++) {
    const j = await getJSON(`https://api.bitget.com/api/v2/mix/market/history-candles?symbol=${sym}USDT&productType=usdt-futures&granularity=15m&limit=200&endTime=${end}`);
    if (!j || j.code !== "00000") throw new Error("Bitget: " + (j && j.msg));
    const d = (j.data || []).map(k => [+k[0] + M15, +k[1], +k[2], +k[3], +k[4]]);
    if (!d.length) break;
    out.push(...d);
    const earliest = Math.min(...d.map(k => k[0] - M15));
    if (earliest <= FETCH_FROM) break;
    end = earliest - 1; await sleep(60);
  }
  return out;
}
async function fromBinance(sym) {
  const out = []; let s = FETCH_FROM;
  for (let page = 0; page < 200; page++) {
    const d = await getJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}USDT&interval=15m&startTime=${s}&limit=1000`);
    if (!Array.isArray(d) || !d.length) break;
    out.push(...d.map(k => [+k[6] + 1, +k[1], +k[2], +k[3], +k[4]]));
    if (d.length < 1000) break;
    s = +d[d.length - 1][6] + 1; await sleep(100);
  }
  return out;
}
function clean(raw) {
  const m = new Map(); raw.forEach(k => m.set(k[0], k));
  return [...m.values()].filter(k => k[0] - M15 >= FETCH_FROM && k[0] <= Date.now() && k.every(isFinite)).sort((a, b) => a[0] - b[0]);
}
const CACHE = path.join(__dirname, ".bt-cache");          // aynı iş akışındaki A4 adımı veriyi tekrar çekmesin
async function load(sym) {
  const cf = path.join(CACHE, sym + "-15m.json");
  if (!MOCK && fs.existsSync(cf)) { try { const j = JSON.parse(fs.readFileSync(cf, "utf8")); if (j.c && j.c.length > 5000) return j; } catch (e) {} }
  const r = await load0(sym);
  if (!MOCK && r.c.length > 5000) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(cf, JSON.stringify(r)); }
  return r;
}
async function load0(sym) {
  if (MOCK) { try { return { src: "mock", c: clean(JSON.parse(fs.readFileSync(path.join(MOCK, sym + "-15m.json"), "utf8"))) }; } catch (e) { return { src: "yok", c: [] }; } }
  try { const c = clean(await fromBitget(sym)); if (c.length > 5000) return { src: "bitget", c }; } catch (e) { console.log(sym, "Bitget alınamadı:", e.message); }
  try { const c = clean(await fromBinance(sym)); if (c.length > 5000) return { src: "binance", c }; } catch (e) { console.log(sym, "Binance alınamadı:", e.message); }
  return { src: "yok", c: [] };
}

/* ---------- zaman dilimi birleştirme (sadece TAMAMLANMIŞ mumlar) ---------- */
function agg(c15, size) {
  const n = size / M15, out = []; let cur = null, cnt = 0, key = null;
  for (const k of c15) {
    const kk = Math.floor((k[0] - 1) / size);
    if (kk !== key) { if (cur && cnt === n) out.push(cur); key = kk; cur = [(kk + 1) * size, k[1], k[2], k[3], k[4]]; cnt = 1; }
    else { cur[2] = Math.max(cur[2], k[2]); cur[3] = Math.min(cur[3], k[3]); cur[4] = k[4]; cnt++; }
  }
  if (cur && cnt === n) out.push(cur);
  return out;
}
/* ---------- göstergeler ---------- */
function ema(a, n) { const k = 2 / (n + 1), o = []; a.forEach((v, i) => o.push(i ? o[i - 1] + k * (v - o[i - 1]) : v)); return o; }
function atr(c, n) {
  const o = []; let prev = null;
  c.forEach((k, i) => { const tr = i ? Math.max(k[2] - k[3], Math.abs(k[2] - c[i - 1][4]), Math.abs(k[3] - c[i - 1][4])) : k[2] - k[3];
    prev = prev == null ? tr : prev + (tr - prev) / n; o.push(prev); });
  return o;
}
function supertrend(c, n = 10, mult = 3) {
  const a = atr(c, n), dir = [], up = [], dn = [];
  c.forEach((k, i) => {
    const hl2 = (k[2] + k[3]) / 2, bu = hl2 + mult * a[i], bl = hl2 - mult * a[i];
    if (!i) { up.push(bu); dn.push(bl); dir.push(1); return; }
    const pc = c[i - 1][4];
    up.push(bu < up[i - 1] || pc > up[i - 1] ? bu : up[i - 1]);
    dn.push(bl > dn[i - 1] || pc < dn[i - 1] ? bl : dn[i - 1]);
    const d = dir[i - 1];
    dir.push(d === 1 ? (k[4] < dn[i] ? -1 : 1) : (k[4] > up[i] ? 1 : -1));
  });
  return dir;
}

/* ---------- coin başına hazırlık: her giriş mumu için yön + sinyal ---------- */
function prepare(c15, tf) {
  const bars = tf === "15m" ? c15 : agg(c15, H1), d = agg(c15, D1), h4 = agg(c15, H4);
  const dST = supertrend(d), dE50 = ema(d.map(k => k[4]), 50), h4ST = supertrend(h4);
  const e20 = ema(bars.map(k => k[4]), 20), a14 = atr(bars, 14);
  const bias = new Int8Array(bars.length), sig = new Array(bars.length).fill(null);
  let pd = -1, p4 = -1;
  for (let i = 0; i < bars.length; i++) {
    const t = bars[i][0];
    while (pd + 1 < d.length && d[pd + 1][0] <= t) pd++;          // kapanmış son günlük mum
    while (p4 + 1 < h4.length && h4[p4 + 1][0] <= t) p4++;        // kapanmış son 4s mum
    if (pd < 55 || p4 < 15 || i < 25) continue;
    const dl = dST[pd] === 1 && d[pd][4] > dE50[pd], ds = dST[pd] === -1 && d[pd][4] < dE50[pd];
    bias[i] = dl && h4ST[p4] === 1 ? 1 : ds && h4ST[p4] === -1 ? -1 : 0;
    if (!bias[i] || t - (tf === "15m" ? M15 : H1) < START) continue;
    const k = bars[i], p = bars[i - 1], A = a14[i];
    if (bias[i] === 1) {
      const touched = [1, 2, 3].some(j => bars[i - j][3] <= e20[i - j]);
      if (touched && k[4] > e20[i] && k[4] > p[2]) {
        const stop = Math.min(...bars.slice(i - 4, i + 1).map(b => b[3])) - 0.2 * A, R = k[4] - stop;
        if (R >= 0.5 * A && R <= 4 * A) sig[i] = { dir: 1, stop };
      }
    } else {
      const touched = [1, 2, 3].some(j => bars[i - j][2] >= e20[i - j]);
      if (touched && k[4] < e20[i] && k[4] < p[3]) {
        const stop = Math.max(...bars.slice(i - 4, i + 1).map(b => b[2])) + 0.2 * A, R = stop - k[4];
        if (R >= 0.5 * A && R <= 4 * A) sig[i] = { dir: -1, stop };
      }
    }
  }
  return { bars, atr: a14, sig };
}

/* ---------- tek kombinasyonun simülasyonu (tüm coinler, zaman sırasıyla) ---------- */
function simulate(P, combo) {
  const { beR, trailK, order } = combo, fee = FEES[order];
  const syms = Object.keys(P), pos = {}, pend = {}, trades = [];
  const ptr = Object.fromEntries(syms.map(s => [s, 0]));
  const times = [...new Set(syms.flatMap(s => P[s].bars.map(b => b[0])))].sort((a, b) => a - b);
  const openCount = d => syms.filter(s => (pos[s] && pos[s].dir === d) || (pend[s] && pend[s].dir === d)).length;
  const close = (s, px, t, why) => { const p = pos[s], sg = p.dir;
    p.exitPx = px; p.exitT = t; p.exitWhy = why; p.resR = sg * (px - p.entry) / p.R; p.feeR = fee / 100 * p.entry / p.R;
    p.netR = p.resR - p.feeR; p.netPct = sg * (px / p.entry - 1) * 100 - fee; trades.push(p); delete pos[s]; };
  for (const t of times) for (const s of syms) {
    const B = P[s].bars; let i = ptr[s];
    while (i < B.length && B[i][0] < t) i++;
    ptr[s] = i; if (i >= B.length || B[i][0] !== t) continue;
    const [, o, h, l, c] = B[i], A = P[s].atr[i];
    // 1) bekleyen giriş
    const q = pend[s];
    if (q) {
      let fill = null;
      if (order === "market") fill = o;
      else if (q.dir === 1 ? l <= q.px : h >= q.px) fill = q.dir === 1 ? Math.min(o, q.px) : Math.max(o, q.px);
      if (fill != null && q.dir * (fill - q.stop) > 0) {
        pos[s] = { sym: s, dir: q.dir, entry: fill, stop: q.stop, stop0: q.stop, R: q.dir * (fill - q.stop), ext: fill, be: false, openT: t - (combo.tf === "15m" ? M15 : H1), sigT: q.t };
        delete pend[s];
      } else if (order === "market" || i - q.i >= 2) delete pend[s];
    }
    // 2) açık pozisyonu yönet (temkinli sıra: önce stop, sonra uç/başa baş/iz)
    const p = pos[s];
    if (p) {
      const sg = p.dir, adv = sg === 1 ? l : h, fav = sg === 1 ? h : l;
      if (sg * (adv - p.stop) <= 0) close(s, sg === 1 ? Math.min(p.stop, o) : Math.max(p.stop, o), t, p.be ? (p.stop === p.entry ? "Başa baş" : "İz süren stop") : "Stop");
      else {
        if (sg * (fav - p.ext) > 0) p.ext = fav;
        if (!p.be && sg * (p.ext - p.entry) >= beR * p.R) { p.be = true; p.stop = sg === 1 ? Math.max(p.stop, p.entry) : Math.min(p.stop, p.entry); }
        if (p.be) { const tr = p.ext - sg * trailK * A; if (sg * (tr - p.stop) > 0) p.stop = tr; }
        if (t - p.openT >= MAX_HOLD) close(s, c, t, "Süre doldu (48s)");
      }
    }
    // 3) yeni sinyal (sadece pozisyon ve bekleyen emir yoksa)
    const g = P[s].sig[i];
    if (g && !pos[s] && !pend[s] && openCount(g.dir) < CAP) pend[s] = { dir: g.dir, stop: g.stop, px: c, i, t };
  }
  return trades;
}

/* ---------- rapor ---------- */
function stats(c) {
  const w = c.filter(p => p.netR > 0), l = c.filter(p => p.netR <= 0), sum = a => a.reduce((x, p) => x + p.netR, 0);
  let cum = 0, peak = 0, dd = 0; c.slice().sort((a, b) => a.exitT - b.exitT).forEach(p => { cum += p.netR; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); });
  return { n: c.length, open: 0, wr: c.length ? w.length / c.length * 100 : null, avgR: c.length ? sum(c) / c.length : null, totR: sum(c),
    grossR: c.reduce((x, p) => x + p.resR, 0), pf: l.length && sum(l) ? sum(w) / Math.abs(sum(l)) : null, maxDD: dd,
    avgWin: w.length ? sum(w) / w.length : null, avgLoss: l.length ? sum(l) / l.length : null,
    avgHoldH: c.length ? c.reduce((x, p) => x + (p.exitT - p.openT), 0) / c.length / H1 : null };
}
const by = (L, f) => { const g = {}; L.forEach(p => (g[f(p)] = g[f(p)] || []).push(p)); return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, stats(v)])); };

if (require.main !== module) { module.exports = { simulate, prepare, agg, supertrend, ema, atr, load, stats, by, M15, H1, H4, D1 }; return; }
(async () => {
  const t0 = Date.now(); fs.mkdirSync(OUT, { recursive: true });
  const raw = {};
  for (const s of COINS) {
    const { src, c } = await load(s);
    if (c.length < 5000) { console.log(`${s}: veri yok, atlandı`); continue; }
    raw[s] = { src, c };
    console.log(`${s}: ${c.length} adet 15dk mum (${src}) ${new Date(c[0][0]).toISOString().slice(0, 10)} → ${new Date(c[c.length - 1][0]).toISOString().slice(0, 10)}  (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
  }
  const prep = { "1h": {}, "15m": {} };
  for (const s in raw) for (const tf of ["1h", "15m"]) prep[tf][s] = prepare(raw[s].c, tf);
  console.log(`Göstergeler hazır (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);

  const books = [], csv = [];
  for (const tf of ["1h", "15m"]) for (const beR of [0.75, 1]) for (const trailK of [2, 3]) for (const order of ["market", "limit"]) {
    const combo = { tf, beR, trailK, order };
    const T = simulate(prep[tf], combo).filter(p => p.openT >= START);
    const id = `a3|${tf}|be${beR}|tr${trailK}|${order}`;
    const label = `A3 · ${tf === "1h" ? "1s" : "15dk"} · başa baş +${String(beR).replace(".", ",")}R · iz ${trailK} ATR · ${order === "market" ? "piyasa" : "limit"}`;
    const monthly = {}; T.forEach(p => { const k = new Date(p.exitT).toISOString().slice(0, 7); monthly[k] = (monthly[k] || 0) + p.netR; });
    books.push({ id, label, group: "a3", combo, all: stats(T), ins: stats(T.filter(p => p.openT < SPLIT)), oos: stats(T.filter(p => p.openT >= SPLIT)),
      byYear: by(T, p => new Date(p.openT).getUTCFullYear()), byDir: by(T, p => p.dir === 1 ? "long" : "short"), bySetup: { "Geri çekilme + dönüş": stats(T) },
      byCoin: by(T, p => p.sym), byExit: by(T, p => p.exitWhy), monthly });
    T.forEach(p => csv.push([id, p.sym, p.dir === 1 ? "long" : "short", new Date(p.openT).toISOString().slice(0, 16), +p.entry.toPrecision(6), +p.stop0.toPrecision(6),
      +p.exitPx.toPrecision(6), new Date(p.exitT).toISOString().slice(0, 16), p.exitWhy, p.resR.toFixed(3), p.netR.toFixed(3)].join(";")));
  }
  const res = { created: Date.now(), start: START, split: SPLIT, feePct: FEES, cap: CAP, maxHoldH: MAX_HOLD / H1,
    coins: Object.fromEntries(Object.entries(raw).map(([s, d]) => [s, { src: d.src, candles: d.c.length, from: d.c[0][0], to: d.c[d.c.length - 1][0] }])),
    skipped: COINS.filter(s => !raw[s]), books, runtimeSec: Math.round((Date.now() - t0) / 1000) };
  fs.writeFileSync(path.join(OUT, "mtf.json"), JSON.stringify(res));
  fs.writeFileSync(path.join(OUT, "islemler-a3.csv"), "\ufeffkitap;coin;yon;acilis;giris;stop;cikis;cikis_zamani;cikis_nedeni;brut_R;net_R\n" + csv.join("\n"));
  const f = x => x == null ? "   –  " : (x >= 0 ? "+" : "") + x.toFixed(2);
  console.log(`\n${"Kitap".padEnd(58)} işlem doğru  ort.R   top.R  maks.düş  PF  süre(sa) | 2026 ort.R`);
  books.forEach(b => console.log(`${b.label.padEnd(58)} ${String(b.all.n).padStart(5)} ${b.all.wr == null ? "  – " : b.all.wr.toFixed(0).padStart(3) + "%"} ${f(b.all.avgR).padStart(6)} ${f(b.all.totR).padStart(7)} ${f(b.all.maxDD).padStart(8)} ${b.all.pf == null ? "  – " : b.all.pf.toFixed(2)} ${b.all.avgHoldH == null ? "  –" : b.all.avgHoldH.toFixed(1).padStart(5)} | ${f(b.oos.avgR)} (${b.oos.n})`));
  console.log(`\nToplam süre ${res.runtimeSec} sn. Atlanan: ${res.skipped.join(", ") || "yok"}`);
})().catch(e => { console.error(e); process.exit(1); });
