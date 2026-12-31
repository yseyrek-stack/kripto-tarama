/* BACKTEST — canlı sistemin kurallarını geçmiş 4 saatlik veride mum mum çalıştırır.

   - Veri: Bitget USDT-M vadeli 4s mumları (anahtar gerekmez). Bitget erişilemezse Binance (data-api.binance.vision) spot 4s mumları.
   - Motor: engine.js ve variants.js HİÇ DEĞİŞTİRİLMEDEN kullanılır (canlı tarayıcıyla aynı kod).
   - Her mum kapanışında sadece O ANA KADARKİ son 180 mum (canlıdaki 30 günlük pencere) görülür; geleceğe bakılmaz.
   - Giriş: sinyal mumunun kapanış fiyatı. Yönetim: canlıdaki paperStep / iz süren stop (Hedef 1'de yarısı, başa baş, Hedef 2, 7 gün).
   - Komisyon: gidiş-dönüş BT_FEE yüzdesi (varsayılan %0,10) her işlemden düşülür.
   - Kitaplar: 2 yöntem × 5 varyant (canlıyla aynı) + iyileştirme denemeleri.
   Çıktı: docs/backtest/sonuc.json, docs/backtest/islemler.csv (docs/backtest/index.html bunları gösterir). */
"use strict";
const fs = require("fs"), path = require("path");
const M = require("./engine.js"), V = require("./variants.js");

const H = M.CANDLE_MS;
const COINS = (process.env.BT_COINS || "BTC,ETH,BNB,XRP,SOL,TRX,DOGE,ZEC,HYPE,XMR").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const START = Date.parse((process.env.BT_START || "2024-01-01") + "T00:00:00Z");
const SPLIT = Date.parse((process.env.BT_SPLIT || "2026-01-01") + "T00:00:00Z");   // bundan sonrası "görülmemiş" dönem
const FEE_PCT = parseFloat(process.env.BT_FEE || "0.10");
const THR = parseFloat(process.env.PAPER_THR || "1");
const WINDOW = 180;
const FETCH_FROM = START - 60 * 86400e3;          // 180 mumluk pencere + günlük trend (55+ gün) için ısınma
const MOCK = process.env.MOCK_DIR || "";
const OUT = path.join(__dirname, "docs", "backtest");
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- veri ---------- */
async function getJSON(url, tries = 3) {
  for (let k = 0; k < tries; k++) {
    try { const r = await fetch(url, { headers: { accept: "application/json" } }); if (r.ok) return r.json(); if (r.status === 429) { await sleep(3000); continue; } throw new Error("HTTP " + r.status); }
    catch (e) { if (k === tries - 1) throw e; await sleep(1500); }
  }
}
async function fromBitget(sym) {
  const out = []; let end = Date.now();
  for (let page = 0; page < 80; page++) {
    const j = await getJSON(`https://api.bitget.com/api/v2/mix/market/history-candles?symbol=${sym}USDT&productType=usdt-futures&granularity=4H&limit=200&endTime=${end}`);
    if (!j || j.code !== "00000") throw new Error("Bitget: " + (j && j.msg));
    const d = (j.data || []).map(k => [+k[0] + H, +k[1], +k[2], +k[3], +k[4]]);    // ts = açılış → kapanış zamanına çevir
    if (!d.length) break;
    out.push(...d);
    const earliest = Math.min(...d.map(k => k[0] - H));
    if (earliest <= FETCH_FROM) break;
    end = earliest - 1; await sleep(120);
  }
  return out;
}
async function fromBinance(sym) {
  const out = []; let s = FETCH_FROM;
  for (let page = 0; page < 20; page++) {
    const d = await getJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}USDT&interval=4h&startTime=${s}&limit=1000`);
    if (!Array.isArray(d) || !d.length) break;
    out.push(...d.map(k => [+k[6] + 1, +k[1], +k[2], +k[3], +k[4]]));
    if (d.length < 1000) break;
    s = +d[d.length - 1][6] + 1; await sleep(200);
  }
  return out;
}
function clean(raw) {
  const m = new Map(); raw.forEach(k => m.set(k[0], k));
  return [...m.values()].filter(k => k[0] - H >= FETCH_FROM && k[0] <= Date.now() && k.every(isFinite)).sort((a, b) => a[0] - b[0]);
}
async function load(sym) {
  if (MOCK) { try { return { src: "mock", c: clean(JSON.parse(fs.readFileSync(path.join(MOCK, sym + ".json"), "utf8"))) }; } catch (e) { return { src: "yok", c: [] }; } }
  // Bitget'ten START'tan önceki 180 mumluk ısınma da gelir (geriye doğru çekilir)
  try { const c = clean(await fromBitget(sym)); if (c.length > WINDOW + 100) return { src: "bitget", c }; } catch (e) { console.log(sym, "Bitget alınamadı:", e.message); }
  try { const c = clean(await fromBinance(sym)); if (c.length > WINDOW + 100) return { src: "binance", c }; } catch (e) { console.log(sym, "Binance alınamadı:", e.message); }
  return { src: "yok", c: [] };
}

/* ---------- sinyaller (her mum için, sadece geçmişe bakarak) ---------- */
const slim = S => ({ status: S.status, ratio: S.ratio, R: S.R, entry: S.entry, stop: S.stop, t1: S.t1, t2: S.t2, key: S.key, name: S.name, flip: /^flip/.test(S.entryNote || "") });
function signals(c) {
  const sig = new Array(c.length).fill(null);
  for (let i = WINDOW - 1; i < c.length; i++) {
    if (c[i][0] - H < START) continue;
    const win = c.slice(i - WINDOW + 1, i + 1);
    const mk = () => win.map(([t, o, h, l, cl]) => ({ t, o, h, l, c: cl }));
    const R1 = M.compute(mk()), E1 = M.engine(R1, "m1"), E2 = M.engine(M.compute(mk()), "m2");
    sig[i] = { regime: E1.regime.key, atr: R1[R1.length - 1].atr,
      m1: { long: slim(E1.long), short: slim(E1.short), regime: E1.regime.label },
      m2: { long: slim(E2.long), short: slim(E2.short), regime: E2.regime.label } };
  }
  return sig;
}
/* günlük trend: o güne kadarki günlük kapanışlar (4s mumlardan) + o anki fiyat */
function dailyKeys(c) {
  const day = t => Math.floor((t - 1) / 86400e3), closes = [], keys = new Array(c.length);
  let curDay = null;
  for (let i = 0; i < c.length; i++) {
    const d = day(c[i][0]);
    if (curDay !== null && d !== curDay) closes.push(c[i - 1][4]);
    curDay = d;
    keys[i] = V.dailyTrend(closes.slice(-119).concat([c[i][4]])).key;
  }
  return keys;
}

/* ---------- kitaplar ---------- */
const BOOKS = [];
for (const m of ["m1", "m2"]) for (const v of V.VARIANTS) BOOKS.push({ id: `${m}|${v.id}`, method: m, variant: v, label: `${m === "m1" ? "A1 Rejim" : "A2 Supertrend"} · ${v.name}`, group: "canlı" });
const TEMEL = V.VARIANTS.find(v => v.id === "temel");
BOOKS.push(
  { id: "x|m1-kirilimsiz", method: "m1", variant: TEMEL, skipKeys: ["squeezeUp", "squeezeDn"], label: "A1 · sıkışma kırılımları çıkarılmış", group: "deneme" },
  { id: "x|m1-cap3", method: "m1", variant: TEMEL, cap: 3, label: "A1 · aynı yönde en fazla 3 pozisyon", group: "deneme" },
  { id: "x|m1-kirilimsiz-cap3", method: "m1", variant: TEMEL, skipKeys: ["squeezeUp", "squeezeDn"], cap: 3, label: "A1 · kırılımsız + en fazla 3 pozisyon", group: "deneme" },
  { id: "x|m2-flip", method: "m2", variant: TEMEL, flipOnly: true, label: "A2 · sadece trend dönerken giriş", group: "deneme" },
  { id: "x|m2-cap3", method: "m2", variant: TEMEL, cap: 3, label: "A2 · aynı yönde en fazla 3 pozisyon", group: "deneme" },
  { id: "x|m2-flip-cap3", method: "m2", variant: TEMEL, flipOnly: true, cap: 3, label: "A2 · dönüşte giriş + en fazla 3 pozisyon", group: "deneme" },
  { id: "x|m2-longonly", method: "m2", variant: TEMEL, dirs: ["long"], label: "A2 · sadece long", group: "deneme" },
);

function closeAt(p, px, t, why) {           // run.js'deki ters sinyal kapanışıyla aynı K/Z mantığı
  const sg = p.dir === "long" ? 1 : -1, half = (p.exitMode !== "trail" && p.state === "t1");
  const leg = q => sg * (q - p.entry) / p.R, legPct = q => sg * (q / p.entry - 1) * 100;
  p.state = "closed"; p.exitPx = px; p.exitWhy = why; p.exitT = t;
  p.resR = half ? 0.5 * leg(p.t1) + 0.5 * leg(px) : leg(px);
  p.pnl = half ? 0.5 * legPct(p.t1) + 0.5 * legPct(px) : legPct(px);
}
function net(p) { const feeR = (FEE_PCT / 100) * p.entry / p.R; p.netR = p.resR - feeR; p.netPct = p.pnl - FEE_PCT; return p; }

(async () => {
  const t0 = Date.now();
  fs.mkdirSync(OUT, { recursive: true });
  const data = {};
  for (const s of COINS) {
    const { src, c } = await load(s);
    if (c.length < WINDOW + 50) { console.log(`${s}: veri yok, atlandı`); continue; }
    data[s] = { src, c, rows: c.map(([t, o, h, l, cl]) => ({ t, o, h, l, c: cl })) };
    console.log(`${s}: ${c.length} mum (${src}) ${new Date(c[0][0]).toISOString().slice(0, 10)} → ${new Date(c[c.length - 1][0]).toISOString().slice(0, 10)}`);
  }
  for (const s in data) { data[s].sig = signals(data[s].c); data[s].daily = dailyKeys(data[s].c); data[s].idx = new Map(data[s].c.map((k, i) => [k[0], i])); }
  console.log(`Sinyaller hesaplandı (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);

  const btcReg = new Map(); if (data.BTC) data.BTC.c.forEach((k, i) => { if (data.BTC.sig[i]) btcReg.set(k[0], data.BTC.sig[i].regime); });
  const times = [...new Set(Object.values(data).flatMap(d => d.c.map(k => k[0])))].filter(t => t - H >= START).sort((a, b) => a - b);
  const trades = Object.fromEntries(BOOKS.map(b => [b.id, []]));

  for (const t of times) {
    for (const s in data) {
      const D = data[s], i = D.idx.get(t); if (i == null || !D.sig[i]) continue;
      const price = D.c[i][4], sg0 = D.sig[i];
      for (const b of BOOKS) {
        const book = trades[b.id];
        // 1) açık işlemleri bu mumun kapanışına kadar güncelle
        for (const p of book) if (p.sym === s && p.state !== "closed") {
          const Rs = D.rows.slice(p.i0 + 1, i + 1).map((r, k) => ({ ...r, atr: (D.sig[p.i0 + 1 + k] || sg0).atr }));
          V.step(p, Rs, price, t + 1, []);
        }
        // 2) yeni giriş (run.js ile aynı kurallar)
        const E = sg0[b.method], ctx = { daily: D.daily[i], btc: btcReg.get(t) || "unknown", isBTC: s === "BTC" };
        for (const d of ["long", "short"]) {
          const S = E[d], sg = d === "long" ? 1 : -1;
          if (b.dirs && !b.dirs.includes(d)) continue;
          if (S.status === "avoid" || S.ratio < THR - 1e-9) continue;
          if (b.skipKeys && b.skipKeys.includes(S.key)) continue;
          if (b.flipOnly && !S.flip) continue;
          if (!(sg * (price - S.stop) > 0) || !(sg * (S.t1 - price) > 0)) continue;
          const Rk = sg * (price - S.stop); if (Rk < 0.5 * S.R) continue;
          if (!V.allowed(b.variant, d, ctx).ok) continue;
          const openv = book.find(p => p.sym === s && p.state !== "closed");
          if (openv) { if (openv.dir === d) continue; closeAt(openv, price, t, "Ters sinyal"); }
          if (b.cap && book.filter(p => p.state !== "closed" && p.dir === d).length >= b.cap) continue;
          book.push({ sym: s, dir: d, key: S.key, setup: S.name, regime: E.regime, exitMode: b.variant.exit, i0: i, openT: t, entry: price,
            stop0: S.stop, stop: S.stop, t1: S.t1, t2: S.t2, R: Rk, atr0: sg0.atr, state: "open", hi: price, lo: price, last: price, obs: [[t, price]], resR: 0, pnl: 0 });
        }
      }
    }
  }
  const lastT = times[times.length - 1];
  console.log(`Simülasyon bitti (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);

  /* ---------- rapor ---------- */
  const yearOf = t => new Date(t).getUTCFullYear();
  function stats(L) {
    const c = L.filter(p => p.state === "closed").map(net);
    const w = c.filter(p => p.netR > 0), l = c.filter(p => p.netR <= 0), sum = a => a.reduce((x, p) => x + p.netR, 0);
    let cum = 0, peak = 0, dd = 0; c.slice().sort((a, b) => a.exitT - b.exitT).forEach(p => { cum += p.netR; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); });
    return { n: c.length, open: L.length - c.length, wr: c.length ? w.length / c.length * 100 : null, avgR: c.length ? sum(c) / c.length : null, totR: sum(c),
      grossR: c.reduce((x, p) => x + p.resR, 0), pf: l.length && sum(l) ? sum(w) / Math.abs(sum(l)) : null, maxDD: dd,
      avgWin: w.length ? sum(w) / w.length : null, avgLoss: l.length ? sum(l) / l.length : null };
  }
  const by = (L, f) => { const g = {}; L.forEach(p => (g[f(p)] = g[f(p)] || []).push(p)); return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, stats(v)])); };
  const monthly = L => { const g = {}; L.filter(p => p.state === "closed").forEach(p => { const k = new Date(p.exitT).toISOString().slice(0, 7); g[k] = (g[k] || 0) + p.netR; }); return g; };
  const books = BOOKS.map(b => { const L = trades[b.id];
    return { id: b.id, label: b.label, group: b.group, method: b.method, variant: b.variant.id, all: stats(L),
      ins: stats(L.filter(p => p.openT < SPLIT)), oos: stats(L.filter(p => p.openT >= SPLIT)),
      byYear: by(L, p => yearOf(p.openT)), byDir: by(L, p => p.dir), bySetup: by(L, p => p.setup), byCoin: by(L, p => p.sym),
      byExit: by(L.filter(p => p.state === "closed"), p => p.exitWhy), monthly: monthly(L) }; });
  const res = { created: Date.now(), start: START, split: SPLIT, end: lastT, feePct: FEE_PCT, thr: THR, window: WINDOW,
    coins: Object.fromEntries(Object.entries(data).map(([s, d]) => [s, { src: d.src, candles: d.c.length, from: d.c[0][0], to: d.c[d.c.length - 1][0] }])),
    skipped: COINS.filter(s => !data[s]), books, runtimeSec: Math.round((Date.now() - t0) / 1000) };
  fs.writeFileSync(path.join(OUT, "sonuc.json"), JSON.stringify(res));
  const head = "kitap;coin;yon;kurulum;rejim;acilis;giris;stop;hedef1;hedef2;cikis;cikis_zamani;cikis_nedeni;brut_R;net_R;net_yuzde";
  const r6 = x => +(+x).toPrecision(6);
  const rowsCsv = BOOKS.filter(b => b.group === "deneme" || b.variant.id === "temel").flatMap(b => trades[b.id].filter(p => p.state === "closed").map(p => [b.id, p.sym, p.dir, p.setup, p.regime, new Date(p.openT).toISOString().slice(0, 16), r6(p.entry), r6(p.stop0), r6(p.t1), r6(p.t2),
    r6(p.exitPx), new Date(p.exitT).toISOString().slice(0, 16), p.exitWhy, p.resR.toFixed(3), p.netR.toFixed(3), p.netPct.toFixed(3)].join(";")));
  fs.writeFileSync(path.join(OUT, "islemler.csv"), "\ufeff" + head + "\n" + rowsCsv.join("\n"));

  const f = x => x == null ? "   –  " : (x >= 0 ? "+" : "") + x.toFixed(2);
  console.log(`\n${"Kitap".padEnd(44)} işlem  doğru   ort.R   top.R  maks.düşüş  PF   | 2026 (görülmemiş) ort.R`);
  books.forEach(b => console.log(`${b.label.padEnd(44)} ${String(b.all.n).padStart(5)}  ${b.all.wr == null ? "  – " : b.all.wr.toFixed(0).padStart(3) + "%"}  ${f(b.all.avgR).padStart(6)}  ${f(b.all.totR).padStart(7)}  ${f(b.all.maxDD).padStart(9)}  ${b.all.pf == null ? "  –" : b.all.pf.toFixed(2)} | ${f(b.oos.avgR)} (${b.oos.n})`));
  console.log(`\nToplam süre ${res.runtimeSec} sn. Komisyon gidiş-dönüş %${FEE_PCT}. Atlanan: ${res.skipped.join(", ") || "yok"}`);
})().catch(e => { console.error(e); process.exit(1); });
