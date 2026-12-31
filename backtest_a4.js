/* A4 · KÂR 1 / KÂR 2 + BAŞA BAŞ TABANLI İZ SÜREN STOP + SEÇİCİ GİRİŞ
   Yön   : günlük Supertrend(10,3) + günlük EMA50 + 4s Supertrend(10,3) aynı yönde (A3 ile aynı).
   Giriş : 1s veya 4s grafikte EMA20'ye geri çekilme + dönüş (A3 ile aynı desen). 15dk'da GİRİŞ YOK.
           Limit emir: sinyal mumu kapanış fiyatı; 1s için 1 saat, 4s için 2 saat içinde dolmazsa iptal.
   Seviyeler (açılışta sabit): Stop = son 5 mumun dibi/tepesi ± 0,2 ATR · Kâr 1 = +1,5R · Kâr 2 = +3R.
   Yönetim (15dk mumlarla izlenir):
     • Kâr 1'e kadar: kâr +0,75R'ye ulaşınca stop girişe çekilir; sonra iz süren stop (15dk ATR × trailK) fiyatı takip eder,
       ASLA girişin altına inmez → kârdayken dönüşte en kötü başa baş.
     • Kâr 1 gelince: (yarı modunda pozisyonun yarısı kapanır) stop Kâr 1'e sabitlenir, iz durur, Kâr 2 beklenir.
     • En fazla 96 saat. Mum içinde önce stop kontrol edilir (temkinli).
   Seçici filtre ("az pozisyon"): 4s ADX(14) ≥ 25 · giriş grafiğinde EMA20/EMA50 yönle uyumlu · Kâr 1'e kadar önünde
     son 20 adet 4s mumun tepesi/dibi engeli yok · stop olan coinde 24 saat yeni giriş yok · coin başına günde en fazla 1 giriş.
   Komisyon: giriş limit (maker %0,02); Kâr 1/Kâr 2 limit (maker %0,02); stop ve süre çıkışı piyasa (taker %0,06).
   Kombinasyonlar: giriş {1s, 4s} × filtre {temel, seçici} × Kâr 1'de {yarısını kapat, hiç kapatma} × iz {3, 5 ATR(15dk)} = 16.
   Çıktı: docs/backtest/a4.json, docs/backtest/islemler-a4.csv */
"use strict";
const fs = require("fs"), path = require("path");
const X = require("./backtest_mtf.js");
const { M15, H1, H4, D1 } = X;

const COINS = (process.env.BT_COINS || "BTC,ETH,BNB,XRP,SOL,TRX,DOGE,ZEC,HYPE,XMR").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
const START = Date.parse((process.env.BT_START || "2024-01-01") + "T00:00:00Z");
const SPLIT = Date.parse((process.env.BT_SPLIT || "2026-01-01") + "T00:00:00Z");
const K1R = 1.5, K2R = 3, BE_TRIG = 0.75, MAX_HOLD = 96 * H1, CAP = 3, COOLDOWN = 24 * H1;
const MAKER = 0.02, TAKER = 0.06;
const OUT = path.join(__dirname, "docs", "backtest");

function adx(c, n = 14) {
  const out = new Array(c.length).fill(0); let tr = 0, pdm = 0, mdm = 0, ad = 0;
  for (let i = 1; i < c.length; i++) {
    const up = c[i][2] - c[i - 1][2], dn = c[i - 1][3] - c[i][3];
    const t = Math.max(c[i][2] - c[i][3], Math.abs(c[i][2] - c[i - 1][4]), Math.abs(c[i][3] - c[i - 1][4]));
    const p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr += t; pdm += p; mdm += m; if (i < n) continue; } else { tr = tr - tr / n + t; pdm = pdm - pdm / n + p; mdm = mdm - mdm / n + m; }
    const pdi = tr ? 100 * pdm / tr : 0, mdi = tr ? 100 * mdm / tr : 0, dx = pdi + mdi ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
    ad = i === n ? dx : (ad * (n - 1) + dx) / n; out[i] = ad;
  }
  return out;
}

/* coin başına: giriş grafiğinde sinyaller (yalnızca kapanmış büyük zaman dilimi mumlarıyla) */
function prepare(c15, tf) {
  const size = tf === "1h" ? H1 : H4;
  const bars = X.agg(c15, size), d = X.agg(c15, D1), h4 = X.agg(c15, H4);
  const dST = X.supertrend(d), dE50 = X.ema(d.map(k => k[4]), 50), h4ST = X.supertrend(h4), h4ADX = adx(h4);
  const e20 = X.ema(bars.map(k => k[4]), 20), e50 = X.ema(bars.map(k => k[4]), 50), a14 = X.atr(bars, 14);
  const sig = new Map(); let pd = -1, p4 = -1;
  for (let i = 0; i < bars.length; i++) {
    const t = bars[i][0];
    while (pd + 1 < d.length && d[pd + 1][0] <= t) pd++;
    while (p4 + 1 < h4.length && h4[p4 + 1][0] <= t) p4++;
    if (pd < 55 || p4 < 30 || i < 55 || t - size < START) continue;
    const dl = dST[pd] === 1 && d[pd][4] > dE50[pd], ds = dST[pd] === -1 && d[pd][4] < dE50[pd];
    const dir = dl && h4ST[p4] === 1 ? 1 : ds && h4ST[p4] === -1 ? -1 : 0;
    if (!dir) continue;
    const k = bars[i], p = bars[i - 1], A = a14[i];
    const touched = [1, 2, 3].some(j => dir === 1 ? bars[i - j][3] <= e20[i - j] : bars[i - j][2] >= e20[i - j]);
    if (!touched || !(dir === 1 ? k[4] > e20[i] && k[4] > p[2] : k[4] < e20[i] && k[4] < p[3])) continue;
    const win = bars.slice(i - 4, i + 1), stop = dir === 1 ? Math.min(...win.map(b => b[3])) - 0.2 * A : Math.max(...win.map(b => b[2])) + 0.2 * A;
    const R = dir * (k[4] - stop); if (!(R >= 0.5 * A && R <= 4 * A)) continue;
    // seçici filtre bileşenleri
    const h20 = h4.slice(p4 - 19, p4 + 1), wall = dir === 1 ? Math.max(...h20.map(b => b[2])) : Math.min(...h20.map(b => b[3]));
    const room = dir === 1 ? (wall <= k[4] || wall - k[4] >= K1R * R) : (wall >= k[4] || k[4] - wall >= K1R * R);
    const strict = h4ADX[p4] >= 25 && (dir === 1 ? e20[i] > e50[i] : e20[i] < e50[i]) && room;
    sig.set(t, { dir, stop, px: k[4], strict });
  }
  return sig;
}

function simulate(D, combo) {
  const { tf, strict, partial, trailK } = combo, expireBars = tf === "1h" ? 4 : 8;
  const k1k2 = combo.k1k2 !== false, beTrig = combo.beTrig || BE_TRIG, longOnly = !!combo.longOnly;
  const syms = Object.keys(D), pos = {}, pend = {}, lastStop = {}, lastDay = {}, trades = [];
  const times = [...new Set(syms.flatMap(s => D[s].t))].sort((a, b) => a - b);
  const ptr = Object.fromEntries(syms.map(s => [s, 0]));
  const busy = d => syms.filter(s => (pos[s] && pos[s].dir === d) || (pend[s] && pend[s].dir === d)).length;
  const finish = (s, px, t, why, exitFee) => {
    const p = pos[s], sg = p.dir, legR = sg * (px - p.entry) / p.R, legPct = sg * (px / p.entry - 1) * 100;
    const half = partial && p.k1;
    p.exitPx = px; p.exitT = t; p.exitWhy = why;
    p.resR = half ? 0.5 * K1R + 0.5 * legR : legR;
    const feePct = MAKER + (half ? 0.5 * MAKER + 0.5 * exitFee : exitFee);
    p.feeR = feePct / 100 * p.entry / p.R; p.netR = p.resR - p.feeR;
    p.netPct = (half ? 0.5 * sg * (p.t1 / p.entry - 1) * 100 + 0.5 * legPct : legPct) - feePct;
    trades.push(p); delete pos[s];
    if (why === "Stop") lastStop[s] = t;
  };
  for (const t of times) for (const s of syms) {
    const C = D[s]; let j = ptr[s];
    while (j < C.t.length && C.t[j] < t) j++;
    ptr[s] = j; if (j >= C.t.length || C.t[j] !== t) continue;
    const o = C.o[j], h = C.h[j], l = C.l[j], c = C.c[j], A = C.atr[j];
    // 1) bekleyen limit emir
    const q = pend[s];
    if (q) {
      if (j > q.expire) delete pend[s];
      else if (q.dir === 1 ? l <= q.px : h >= q.px) {
        const e = q.dir === 1 ? Math.min(o, q.px) : Math.max(o, q.px), R = q.dir * (e - q.stop);
        if (R > 0) {
          pos[s] = { sym: s, dir: q.dir, entry: e, stop: q.stop, stop0: q.stop, R, t1: e + q.dir * K1R * R, t2: e + q.dir * K2R * R,
            k1: false, be: false, ext: e, openT: t - M15, strict: q.strict };
          lastDay[s] = Math.floor(t / D1);
        }
        delete pend[s];
      }
    }
    // 2) açık pozisyon (önce stop, sonra Kâr 1 / iz / Kâr 2)
    const p = pos[s];
    if (p) {
      const sg = p.dir, adv = sg === 1 ? l : h, fav = sg === 1 ? h : l;
      if (sg * (adv - p.stop) <= 0) {
        const px = sg === 1 ? Math.min(p.stop, o) : Math.max(p.stop, o);
        finish(s, px, t, p.k1 ? "Kâr 1 sonrası stop" : p.be ? (sg * (p.stop - p.entry) > 1e-12 ? "İz süren stop" : "Başa baş") : "Stop", TAKER);
      } else {
        if (!p.k1) {
          if (k1k2 && sg * (fav - p.t1) >= 0) { p.k1 = true; p.k1T = t; p.stop = p.t1; }
          else {
            if (sg * (fav - p.ext) > 0) p.ext = fav;
            if (!p.be && sg * (p.ext - p.entry) >= beTrig * p.R) { p.be = true; if (sg * (p.entry - p.stop) > 0) p.stop = p.entry; }
            if (p.be) { const tr = p.ext - sg * trailK * A; if (sg * (tr - p.stop) > 0) p.stop = tr; }
          }
        }
        if (p.k1 && sg * (fav - p.t2) >= 0) finish(s, p.t2, t, "Kâr 2", MAKER);
        else if (pos[s] && t - p.openT >= MAX_HOLD) finish(s, c, t, "Süre doldu (96s)", TAKER);
      }
    }
    // 3) yeni sinyal (giriş grafiğinin mum kapanışında)
    const g = C.sig.get(t);
    if (g && longOnly && g.dir !== 1) continue;
    if (g && !pos[s] && !pend[s] && busy(g.dir) < CAP) {
      if (strict && (!g.strict || (lastStop[s] && t - lastStop[s] < COOLDOWN) || lastDay[s] === Math.floor(t / D1))) continue;
      pend[s] = { dir: g.dir, stop: g.stop, px: g.px, expire: j + expireBars, strict: g.strict };
    }
  }
  return trades;
}

if (require.main !== module) { module.exports = { simulate, prepare, adx }; return; }
(async () => {
  const t0 = Date.now(); fs.mkdirSync(OUT, { recursive: true });
  const raw = {};
  for (const s of COINS) {
    const { src, c } = await X.load(s);
    if (c.length < 5000) { console.log(`${s}: veri yok, atlandı`); continue; }
    raw[s] = { src, c }; console.log(`${s}: ${c.length} adet 15dk mum (${src})`);
  }
  const base = {};
  for (const s in raw) { const c = raw[s].c; base[s] = { t: c.map(k => k[0]), o: c.map(k => k[1]), h: c.map(k => k[2]), l: c.map(k => k[3]), c: c.map(k => k[4]), atr: X.atr(c, 14) }; }
  const sigs = { "1h": {}, "4h": {} };
  for (const s in raw) for (const tf of ["1h", "4h"]) sigs[tf][s] = prepare(raw[s].c, tf);
  console.log(`Sinyaller hazır (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
  const months = (Date.now() - START) / (30.44 * D1);
  const books = [], csv = [];
  const COMBOS = [];
  for (const tf of ["1h", "4h"]) for (const strict of [false, true]) for (const partial of [true, false]) for (const trailK of [3, 5]) COMBOS.push({ tf, strict, partial, trailK });
  // İleri test (canlıda 1 Ocak 2027'den itibaren sabit kurallarla çalışan iki kitap) için geçmişteki beklenen değerler
  COMBOS.push({ tf: "4h", strict: false, partial: true, trailK: 5, longOnly: true, ref: "k1k2" }, { tf: "4h", strict: false, partial: false, trailK: 6, longOnly: true, k1k2: false, beTrig: 1, ref: "iz" });
  for (const combo of COMBOS) {
    const { tf, strict, partial, trailK } = combo;
    const D = Object.fromEntries(Object.keys(base).map(s => [s, { ...base[s], sig: sigs[tf][s] }]));
    const T = simulate(D, combo).filter(p => p.openT >= START);
    const id = combo.ref ? `ileri|${combo.ref}` : `a4|${tf}|${strict ? "secici" : "temel"}|${partial ? "yari" : "tam"}|tr${trailK}`;
    const label = combo.ref === "k1k2" ? "İleri test referansı · sadece long · Kâr 1 / Kâr 2" : combo.ref === "iz" ? "İleri test referansı · sadece long · iz süren stop (hedefsiz)"
      : `A4 · ${tf === "1h" ? "1s" : "4s"} giriş · ${strict ? "seçici" : "temel"} · K1'de ${partial ? "yarısı" : "kapatma yok"} · iz ${trailK} ATR`;
    const monthly = {}; T.forEach(p => { const k = new Date(p.exitT).toISOString().slice(0, 7); monthly[k] = (monthly[k] || 0) + p.netR; });
    const all = X.stats(T); all.perMonth = T.length / months;
    books.push({ id, label, group: combo.ref ? "ileri" : "a4", combo, all, ins: X.stats(T.filter(p => p.openT < SPLIT)), oos: X.stats(T.filter(p => p.openT >= SPLIT)),
      byYear: X.by(T, p => new Date(p.openT).getUTCFullYear()), byDir: X.by(T, p => p.dir === 1 ? "long" : "short"), bySetup: { "Geri çekilme + dönüş": X.stats(T) },
      byCoin: X.by(T, p => p.sym), byExit: X.by(T, p => p.exitWhy), monthly });
    T.forEach(p => csv.push([id, p.sym, p.dir === 1 ? "long" : "short", new Date(p.openT).toISOString().slice(0, 16), +p.entry.toPrecision(6), +p.stop0.toPrecision(6),
      +p.t1.toPrecision(6), +p.t2.toPrecision(6), +p.exitPx.toPrecision(6), new Date(p.exitT).toISOString().slice(0, 16), p.exitWhy, p.resR.toFixed(3), p.netR.toFixed(3)].join(";")));
  }
  const res = { created: Date.now(), start: START, split: SPLIT, rules: { K1R, K2R, BE_TRIG, maxHoldH: MAX_HOLD / H1, cap: CAP, maker: MAKER, taker: TAKER },
    coins: Object.fromEntries(Object.entries(raw).map(([s, d]) => [s, { src: d.src, candles: d.c.length }])), skipped: COINS.filter(s => !raw[s]), books, runtimeSec: Math.round((Date.now() - t0) / 1000) };
  fs.writeFileSync(path.join(OUT, "a4.json"), JSON.stringify(res));
  fs.writeFileSync(path.join(OUT, "islemler-a4.csv"), "\ufeffkitap;coin;yon;acilis;giris;stop;kar1;kar2;cikis;cikis_zamani;cikis_nedeni;brut_R;net_R\n" + csv.join("\n"));
  const f = x => x == null ? "   –  " : (x >= 0 ? "+" : "") + x.toFixed(2);
  console.log(`\n${"Kitap".padEnd(56)} işlem /ay  doğru  ort.R   top.R  maks.düş  PF  | 2026 ort.R`);
  books.forEach(b => console.log(`${b.label.padEnd(56)} ${String(b.all.n).padStart(5)} ${b.all.perMonth.toFixed(0).padStart(3)} ${b.all.wr == null ? "  – " : b.all.wr.toFixed(0).padStart(4) + "%"} ${f(b.all.avgR).padStart(6)} ${f(b.all.totR).padStart(7)} ${f(b.all.maxDD).padStart(8)} ${b.all.pf == null ? "  – " : b.all.pf.toFixed(2)} | ${f(b.oos.avgR)} (${b.oos.n})`));
  console.log(`\nToplam süre ${res.runtimeSec} sn.`);
})().catch(e => { console.error(e); process.exit(1); });
