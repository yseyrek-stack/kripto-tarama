/* Strateji varyantları — aynı sinyal birden fazla kurala göre ayrı ayrı sanal olarak kaydedilir,
   böylece hangi eklemenin sonucu gerçekten iyileştirdiği performans tablosunda karşılaştırılabilir.

   temel   : mevcut kurallar (engine.js), sabit Hedef 1 / Hedef 2
   gunluk  : + günlük trend filtresi — günlük trend aşağıyken long, yukarıyken short açılmaz
   btc     : + BTC filtresi — BTC'nin 4s rejimi aşağıyken altcoin long, yukarıyken altcoin short açılmaz
   iz      : temel girişler, ama Hedef 1'den sonra kalan yarı için sabit Hedef 2 yerine ATR'ye göre iz süren stop
   hepsi   : günlük + BTC filtresi + iz süren stop birlikte */
"use strict";
const M = require("./engine.js");

const TRAIL_ATR = 2.5;            // iz süren stop mesafesi: en uç fiyattan 2,5 ATR

const VARIANTS = [
  { id: "temel",  name: "Temel",          exit: "fixed", daily: false, btc: false },
  { id: "gunluk", name: "Günlük trend",   exit: "fixed", daily: true,  btc: false },
  { id: "btc",    name: "BTC filtresi",   exit: "fixed", daily: false, btc: true  },
  { id: "iz",     name: "İz süren stop",  exit: "trail", daily: false, btc: false },
  { id: "hepsi",  name: "Hepsi birden",   exit: "trail", daily: true,  btc: true  },
];

function emaLast(a, span) { const k = 2 / (span + 1); let e = a[0]; for (let i = 1; i < a.length; i++) e += k * (a[i] - e); return e; }

/* Günlük trend: günlük kapanışlardan 20 ve 50 günlük EMA.
   up   = fiyat 50 EMA üstünde ve 20 EMA > 50 EMA
   down = fiyat 50 EMA altında ve 20 EMA < 50 EMA
   aksi = flat (filtre engellemez) */
function dailyTrend(closes) {
  if (!closes || closes.length < 55) return { key: "unknown", label: "bilinmiyor" };
  const last = closes[closes.length - 1], e20 = emaLast(closes, 20), e50 = emaLast(closes, 50);
  if (last > e50 && e20 > e50) return { key: "up", label: "Yükseliş", e20, e50 };
  if (last < e50 && e20 < e50) return { key: "down", label: "Düşüş", e20, e50 };
  return { key: "flat", label: "Kararsız", e20, e50 };
}

/* Varyantın filtresi bu sinyale izin veriyor mu? Bilinmeyen veri filtreyi geçirir (engellemez). */
function allowed(v, dir, ctx) {
  const against = (trend) => dir === "long" ? trend === "down" : trend === "up";
  if (v.daily && against(ctx.daily)) return { ok: false, why: "günlük trend ters" };
  if (v.btc && !ctx.isBTC && against(ctx.btc)) return { ok: false, why: "BTC trendi ters" };
  return { ok: true };
}

/* İz süren stoplu sanal işlem adımı. Hedef 1'e kadar temel kuralla aynıdır:
   Hedef 1'de yarısı kapanır, stop girişe çekilir. Sonra stop, açılıştan beri görülen en uç fiyattan
   TRAIL_ATR × ATR geride takip eder (sadece lehte yönde hareket eder). Hedef 2 yoktur.
   Her mumda önce mevcut stop kontrol edilir, sonra iz güncellenir (temkinli sıra). */
function paperStepTrail(p, R, price, now, events = []) {
  const sg = p.dir === "long" ? 1 : -1;
  p.hi = Math.max(p.hi, price); p.lo = Math.min(p.lo, price); p.last = price; p.lastT = now;
  p.obs = (p.obs || []).concat([[now, price]]).slice(-400);
  const lastAtr = R.length ? R[R.length - 1].atr : p.atr0;
  const bars = R.filter(r => r.t - M.CANDLE_MS >= p.openT).map(r => ({ h: r.h, l: r.l, t: r.t, atr: r.atr }))
    .concat((p.obs0 || []).concat(p.obs).filter(([t]) => t >= p.openT).map(([t, px]) => ({ h: px, l: px, t, atr: lastAtr }))).sort((a, b) => a.t - b.t);
  let state = "open", stop = p.stop0, exit = null, ext = p.entry, be = false;
  for (const b of bars) {
    const fav = sg > 0 ? b.h : b.l, adv = sg > 0 ? b.l : b.h, atr = b.atr || p.atr0;
    if (sg * (fav - ext) > 0) ext = fav;                           // açılıştan beri en uç lehte fiyat
    // ilk hedefe YAKLAŞINCA (varsayılan %70) stopu başa başa çek
    if (!be && sg * (ext - p.entry) >= M.BE_AT * sg * (p.t1 - p.entry)) { stop = sg > 0 ? Math.max(stop, p.entry) : Math.min(stop, p.entry); be = true; }
    if (state === "open") {
      if (sg * (adv - stop) <= 0) { exit = { px: stop, why: be ? "Başa baş" : "Stop", t: b.t }; break; }
      if (sg * (fav - p.t1) >= 0) { state = "t1"; stop = sg > 0 ? Math.max(stop, p.entry) : Math.min(stop, p.entry); be = true; p.t1T = p.t1T || b.t; }
    }
    if (state === "t1") {
      if (b.t !== p.t1T && sg * (adv - stop) <= 0) { exit = { px: stop, why: stop === p.entry ? "Başa baş" : "İz süren stop", t: b.t }; break; }
      const trail = ext - sg * TRAIL_ATR * atr;
      if (sg * (trail - stop) > 0) stop = trail;
    }
  }
  if (!exit && now - p.openT > M.PAPER_MAX_MS) exit = { px: price, why: "Süre doldu (7g)", t: now };
  p.stop = stop; p.be = be;
  const leg = px => sg * (px - p.entry) / p.R, legPct = px => sg * (px / p.entry - 1) * 100;
  const half = state === "t1", px = exit ? exit.px : price;
  p.resR = half ? 0.5 * leg(p.t1) + 0.5 * leg(px) : leg(px);
  p.pnl = half ? 0.5 * legPct(p.t1) + 0.5 * legPct(px) : legPct(px);
  if (exit) {
    p.state = "closed"; p.exitPx = exit.px; p.exitWhy = exit.why; p.exitT = exit.t;
    if (p.prevState !== "closed") events.push({ type: "close", p });
    p.prevState = "closed";
  } else { p.state = state; p.prevState = state; }
}

function step(p, R, price, now, events) {
  return p.exitMode === "trail" ? paperStepTrail(p, R, price, now, events) : M.paperStep(p, R, price, now, events);
}

module.exports = { VARIANTS, TRAIL_ATR, dailyTrend, allowed, paperStepTrail, step };
