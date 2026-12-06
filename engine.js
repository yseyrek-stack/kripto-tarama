/* Kripto analiz motoru — tarayıcıdaki kripto-analiz.html ile AYNI kod.
   Bu dosya kripto-analiz.html içinden otomatik çıkarıldı; kuralları değiştirirsen iki yerde de değiştir. */
"use strict";
const CANDLE_MS = 4 * 3600e3, PAPER_MAX_MS = 7 * 24 * 3600e3;
const WARMUP = 33;           // MACD sinyalinin oturması için atlanan ilk mumlar
const BE_AT = 0.7;           // fiyat ilk hedefin %70'ine gelince stop başa başa çekilir
const fmt = (x, d) => {
  if (x == null || !isFinite(x)) return "–";
  if (x === 0 && d == null) d = 2;
  if (d == null) d = Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 1 ? 2 : Math.abs(x) >= 0.01 ? 4 : 8;
  return x.toLocaleString("tr-TR", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const usd = x => "$" + fmt(x);
const pct = (x, d = 1) => (x > 0 ? "+" : "") + fmt(x, d) + "%";
function ema(a, span) { const k = 2 / (span + 1); const o = []; a.forEach((v, i) => o.push(i ? o[i-1] + k * (v - o[i-1]) : v)); return o; }
function rma(a, n) { const k = 1 / n; const o = []; let prev = null;
  a.forEach(v => { if (v == null) { o.push(null); return; } prev = prev == null ? v : prev + k * (v - prev); o.push(prev); }); return o; }
function compute(c) {
  const close = c.map(x => x.c), high = c.map(x => x.h), low = c.map(x => x.l), n = c.length;
  const up = [null], dn = [null];
  for (let i = 1; i < n; i++) { const d = close[i] - close[i-1]; up.push(Math.max(d, 0)); dn.push(Math.max(-d, 0)); }
  const ru = rma(up, 14), rd = rma(dn, 14);
  const rsi = ru.map((u, i) => u == null ? null : rd[i] === 0 ? 100 : 100 - 100 / (1 + u / rd[i]));
  const e12 = ema(close, 12), e26 = ema(close, 26), e20 = ema(close, 20), e50 = ema(close, 50);
  const macd = e12.map((v, i) => v - e26[i]);
  const sig = ema(macd, 9);
  const hist = macd.map((v, i) => v - sig[i]);
  const tr = close.map((v, i) => i ? Math.max(high[i] - low[i], Math.abs(high[i] - close[i-1]), Math.abs(low[i] - close[i-1])) : high[i] - low[i]);
  const atr = rma(tr, 14);
  const bl = [], bm = [], bu = [], bw = [], bp = [];
  for (let i = 0; i < n; i++) {
    if (i < 19) { bl.push(null); bm.push(null); bu.push(null); bw.push(null); bp.push(null); continue; }
    const w = close.slice(i - 19, i + 1), m = w.reduce((a, b) => a + b, 0) / 20;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / 19);
    bl.push(m - 2 * sd); bm.push(m); bu.push(m + 2 * sd);
    bw.push((4 * sd) / m * 100); bp.push(sd ? (close[i] - (m - 2 * sd)) / (4 * sd) : 0.5);
  }
  const nz = (a, k) => a.map((v, i) => i < k ? null : v);   // pandas_ta gibi ısınma dönemini boş bırak
  const RSI = nz(rsi, 14), MACD = nz(macd, 25), SIG = nz(sig, 33), HIST = nz(hist, 33), ATR = nz(atr, 13);
  return c.map((x, i) => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, rsi: RSI[i], macd: MACD[i], sig: SIG[i], hist: HIST[i],
    atr: ATR[i], e20: i < 19 ? null : e20[i], e50: i < 49 ? null : e50[i], bl: bl[i], bm: bm[i], bu: bu[i], bw: bw[i], bp: bp[i] }));
}
function ctxOf(rows) {
  const n = rows.length, L = rows[n - 1], P = rows[n - 2], v = rows.slice(WARMUP);
  const last = k => rows.slice(-k);
  const minL = k => Math.min(...last(k).map(r => r.l)), maxH = k => Math.max(...last(k).map(r => r.h));
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const atr = L.atr, atrPct = atr / L.c * 100, atrMean = avg(v.map(r => r.atr / r.c * 100));
  const widths = v.map(r => r.bw), narrower = widths.filter(w => w > L.bw).length / widths.length * 100;
  const C = { rows, n, L, P, atr, atrPct, atrMean, narrower, squeeze: narrower >= 85,
    lo12: minL(12), hi12: maxH(12), lo30: minL(30), hi30: maxH(30),
    rsiMin6: Math.min(...last(6).map(r => r.rsi)), rsiMax6: Math.max(...last(6).map(r => r.rsi)),
    histUp: L.hist > P.hist, macdAbove: L.macd > L.sig,
    loIdx12: last(12).findIndex(r => r.l === minL(12)), hiIdx12: last(12).findIndex(r => r.h === maxH(12)) };
  if (L.e50 != null && L.c < L.e50 && L.e20 < L.e50 && L.macd < 0) C.regime = { key: "down", label: "Düşüş trendi", txt: `Fiyat 50 EMA'nın (${usd(L.e50)}) altında, 20 EMA 50 EMA'nın altında, MACD sıfırın altında.` };
  else if (L.e50 != null && L.c > L.e50 && L.e20 > L.e50 && L.macd > 0) C.regime = { key: "up", label: "Yükseliş trendi", txt: `Fiyat 50 EMA'nın (${usd(L.e50)}) üstünde, 20 EMA 50 EMA'nın üstünde, MACD sıfırın üstünde.` };
  else C.regime = { key: "range", label: "Yatay / geçiş", txt: "Ortalamalar ve MACD aynı yönü göstermiyor; belirgin trend yok." };
  if (C.squeeze) C.regime.txt += ` Volatilite sıkışmış (bant, pencerenin %${fmt(narrower, 0)}'inden dar).`;
  return C;
}
const req = (txt, met, note) => ({ txt, met: !!met, note });

function longSetup(C) {
  const { L, atr } = C;
  if (C.rsiMin6 < 30 || L.bp < 0)
    return { key: "oversold", name: "Aşırı satım dönüşü", entry: Math.max(L.c, L.bl), stop: C.lo12 - 0.5 * atr, t1: L.bm, t2: L.bu,
      why: `RSI son 24 saatte ${fmt(C.rsiMin6, 1)}'e kadar indi${L.bp < 0 ? " ve fiyat alt bandın altına sarktı" : ""}. Trende karşı kısa bir tepki yükselişi hedeflenir.`,
      entryNote: "RSI 30 üstüne kapanış + fiyat banda dönüş",
      need: [ req("RSI 30'un üstünde kapanış", L.rsi > 30, `şimdi ${fmt(L.rsi, 1)}`),
              req("Fiyat alt bandın içine dönmüş", L.c > L.bl, `alt bant ${usd(L.bl)}`),
              req("MACD histogramı yükseliyor", C.histUp, `histogram ${fmt(L.hist, 2)}`),
              req("Son mum yeşil", L.c > L.o, L.c > L.o ? "yeşil" : "kırmızı") ] };
  if (C.squeeze) { const entry = L.bu, stop = Math.min(L.bm, entry - 1.5 * atr) - 0.25 * atr, R = entry - stop;
    return { key: "squeezeUp", name: "Sıkışma kırılımı (yukarı)", entry, stop, t1: entry + 1.5 * R, t2: Math.max(entry + 3 * R, C.hi30),
      why: `Bant dönemin en dar diliminde. Yukarı kırılım teyit edilmeden girilmez.${C.regime.key === "down" ? " Genel trend aşağı: yukarı kırılım daha düşük ihtimalli kabul edilmeli." : ""}`,
      entryNote: "4s mum üst bandın üstünde kapanınca",
      need: [ req("4s kapanış üst bandın üstünde", L.c > L.bu, `üst bant ${usd(L.bu)}, fiyat ${usd(L.c)}`),
              req("RSI 50'nin üstünde", L.rsi > 50, `şimdi ${fmt(L.rsi, 1)}`),
              req("MACD sinyalin üstünde", C.macdAbove, C.macdAbove ? "üstünde" : "altında"),
              req("Kırılım mumu ATR'den büyük", (L.h - L.l) > atr, `mum ${usd(L.h - L.l)} / ATR ${usd(atr)}`) ] }; }
  if (C.regime.key === "up") { const entry = Math.max(L.bm, L.e20), stop = Math.min(entry - 0.75 * atr, Math.max(L.e50 - 0.25 * atr, entry - 2 * atr)), R = entry - stop;
    return { key: "pullbackUp", name: "Trend içi geri çekilme alımı", entry, stop, t1: Math.max(C.hi30, entry + 1.5 * R), t2: entry + 3 * R,
      why: "Yükseliş trendinde en düşük riskli giriş, bant ortası / 20 EMA'ya geri çekilmedir; tepeden kovalanmaz.",
      entryNote: "fiyat bant ortası / 20 EMA'ya çekilip dönünce",
      need: [ req("Fiyat bant ortası / 20 EMA bölgesinde", Math.abs(L.c - entry) <= 0.75 * atr, `bölge ${usd(entry)}, fiyat ${usd(L.c)}`),
              req("RSI 40–60 arası (soğumuş)", L.rsi >= 40 && L.rsi <= 60, `şimdi ${fmt(L.rsi, 1)}`),
              req("MACD histogramı yeniden yükseliyor", C.histUp, `histogram ${fmt(L.hist, 2)}`),
              req("Fiyat 50 EMA'nın üstünde", L.c > L.e50, `50 EMA ${usd(L.e50)}`) ] }; }
  if (C.regime.key === "down") { const lvl = Math.max(L.bm, L.e20);
    return { key: "reclaimUp", name: "Düşüş trendinde dip teyidi", entry: lvl, stop: C.lo12 - 0.5 * atr, t1: Math.max(L.bu, L.e50 || L.bu), t2: C.hi30,
      why: "Trend aşağıyken dipten almak düşen bıçağı tutmaktır. Önce kısa ortalamanın geri alınması ve MACD'nin yukarı kesmesi beklenir.",
      entryNote: "bant ortası ve 20 EMA üstünde 4s kapanış",
      need: [ req("4s kapanış bant ortası ve 20 EMA üstünde", L.c > lvl, `seviye ${usd(lvl)}, fiyat ${usd(L.c)}`),
              req("MACD sinyali yukarı kesmiş", C.macdAbove, C.macdAbove ? "üstünde" : "altında"),
              req("RSI 50'nin üstünde", L.rsi > 50, `şimdi ${fmt(L.rsi, 1)}`),
              req("Son 6 mumda yeni dip yok", C.loIdx12 < 6, `son dip ${usd(C.lo12)}`) ] }; }
  return { key: "rangeLow", name: "Yatayda bant altından alım", entry: L.bl + 0.25 * (L.bu - L.bl), stop: C.lo30 - 0.5 * atr, t1: L.bm, t2: L.bu,
    why: "Belirgin trend yok. Yatayda alım bandın alt çeyreğinde düşünülür.", entryNote: "bandın alt çeyreğinde tutunma",
    need: [ req("Fiyat bandın alt çeyreğinde", L.bp <= 0.3, `bant içi %${fmt(L.bp * 100, 0)}`),
            req("RSI 45'in altında", L.rsi < 45, `şimdi ${fmt(L.rsi, 1)}`),
            req("MACD histogramı yükseliyor", C.histUp, `histogram ${fmt(L.hist, 2)}`),
            req("30 mumluk dip korunuyor", L.l > C.lo30, `dip ${usd(C.lo30)}`) ] };
}

function shortSetup(C) {
  const { L, atr } = C;
  if (C.rsiMax6 > 70 || L.bp > 1)
    return { key: "overbought", name: "Aşırı alım dönüşü", entry: Math.min(L.c, L.bu), stop: C.hi12 + 0.5 * atr, t1: L.bm, t2: L.bl,
      why: `RSI son 24 saatte ${fmt(C.rsiMax6, 1)}'e kadar çıktı${L.bp > 1 ? " ve fiyat üst bandın üstüne taştı" : ""}. Trende karşı kısa bir geri çekilme hedeflenir.`,
      entryNote: "RSI 70 altına kapanış + fiyat banda dönüş",
      need: [ req("RSI 70'in altında kapanış", L.rsi < 70, `şimdi ${fmt(L.rsi, 1)}`),
              req("Fiyat üst bandın içine dönmüş", L.c < L.bu, `üst bant ${usd(L.bu)}`),
              req("MACD histogramı düşüyor", !C.histUp, `histogram ${fmt(L.hist, 2)}`),
              req("Son mum kırmızı", L.c < L.o, L.c < L.o ? "kırmızı" : "yeşil") ] };
  if (C.squeeze) { const entry = L.bl, stop = Math.max(L.bm, entry + 1.5 * atr) + 0.25 * atr, R = stop - entry;
    return { key: "squeezeDn", name: "Sıkışma kırılımı (aşağı)", entry, stop, t1: entry - 1.5 * R, t2: Math.min(entry - 3 * R, C.lo30),
      why: `Bant dönemin en dar diliminde. Aşağı kırılım teyit edilmeden girilmez.${C.regime.key === "up" ? " Genel trend yukarı: aşağı kırılım daha düşük ihtimalli kabul edilmeli." : ""}`,
      entryNote: "4s mum alt bandın altında kapanınca",
      need: [ req("4s kapanış alt bandın altında", L.c < L.bl, `alt bant ${usd(L.bl)}, fiyat ${usd(L.c)}`),
              req("RSI 50'nin altında", L.rsi < 50, `şimdi ${fmt(L.rsi, 1)}`),
              req("MACD sinyalin altında", !C.macdAbove, C.macdAbove ? "üstünde" : "altında"),
              req("Kırılım mumu ATR'den büyük", (L.h - L.l) > atr, `mum ${usd(L.h - L.l)} / ATR ${usd(atr)}`) ] }; }
  if (C.regime.key === "down") { const entry = Math.min(L.bm, L.e20), stop = Math.max(entry + 0.75 * atr, Math.min(L.e50 + 0.25 * atr, entry + 2 * atr)), R = stop - entry;
    return { key: "pullbackDn", name: "Trend içi tepki satışı", entry, stop, t1: Math.min(C.lo30, entry - 1.5 * R), t2: entry - 3 * R,
      why: "Düşüş trendinde en düşük riskli short, bant ortası / 20 EMA'ya tepki yükselişidir; dipten short kovalanmaz.",
      entryNote: "fiyat bant ortası / 20 EMA'ya yükselip dönünce",
      need: [ req("Fiyat bant ortası / 20 EMA bölgesinde", Math.abs(L.c - entry) <= 0.75 * atr, `bölge ${usd(entry)}, fiyat ${usd(L.c)}`),
              req("RSI 40–60 arası", L.rsi >= 40 && L.rsi <= 60, `şimdi ${fmt(L.rsi, 1)}`),
              req("MACD histogramı yeniden düşüyor", !C.histUp, `histogram ${fmt(L.hist, 2)}`),
              req("Fiyat 50 EMA'nın altında", L.c < L.e50, `50 EMA ${usd(L.e50)}`) ] }; }
  if (C.regime.key === "up") { const lvl = Math.min(L.bm, L.e20);
    return { key: "topDn", name: "Yükseliş trendinde tepe teyidi", entry: lvl, stop: C.hi12 + 0.5 * atr, t1: Math.min(L.bl, L.e50 || L.bl), t2: C.lo30,
      why: "Trend yukarıyken tepeden short açmak trene karşı koşmaktır. Önce kısa ortalamanın kaybedilmesi ve MACD'nin aşağı kesmesi beklenir.",
      entryNote: "bant ortası ve 20 EMA altında 4s kapanış",
      need: [ req("4s kapanış bant ortası ve 20 EMA altında", L.c < lvl, `seviye ${usd(lvl)}, fiyat ${usd(L.c)}`),
              req("MACD sinyali aşağı kesmiş", !C.macdAbove, C.macdAbove ? "üstünde" : "altında"),
              req("RSI 50'nin altında", L.rsi < 50, `şimdi ${fmt(L.rsi, 1)}`),
              req("Son 6 mumda yeni tepe yok", C.hiIdx12 < 6, `son tepe ${usd(C.hi12)}`) ] }; }
  return { key: "rangeHigh", name: "Yatayda bant üstünden satış", entry: L.bu - 0.25 * (L.bu - L.bl), stop: C.hi30 + 0.5 * atr, t1: L.bm, t2: L.bl,
    why: "Belirgin trend yok. Yatayda short bandın üst çeyreğinde düşünülür.", entryNote: "bandın üst çeyreğinde reddedilme",
    need: [ req("Fiyat bandın üst çeyreğinde", L.bp >= 0.7, `bant içi %${fmt(L.bp * 100, 0)}`),
            req("RSI 55'in üstünde", L.rsi > 55, `şimdi ${fmt(L.rsi, 1)}`),
            req("MACD histogramı düşüyor", !C.histUp, `histogram ${fmt(L.hist, 2)}`),
            req("30 mumluk tepe korunuyor", L.h < C.hi30, `tepe ${usd(C.hi30)}`) ] };
}

function finalize(C, S, dir) {
  const { L, P, atr } = C, sg = dir === "long" ? 1 : -1;
  if (!(sg * (S.entry - S.stop) > 0)) S.stop = S.entry - sg * 1.5 * atr;
  const R = sg * (S.entry - S.stop);
  if (!(sg * (S.t1 - S.entry) > 0.5 * R)) S.t1 = S.entry + sg * 1.5 * R;
  if (!(sg * (S.t2 - S.t1) >= 0.5 * R)) S.t2 = S.t1 + sg * 1.5 * R;
  Object.assign(S, { dir, R, rr1: sg * (S.t1 - S.entry) / R, rr2: sg * (S.t2 - S.entry) / R, stopPct: R / S.entry * 100 });
  const L_ = dir === "long";
  const trig = L_ ? ["squeezeUp", "reclaimUp", "oversold", "trendUp"] : ["squeezeDn", "topDn", "overbought", "trendDn"];
  const ran = sg * (L.c - S.entry);
  S.avoid = [
    { txt: "Risk / getiri 1,5'in altında", hit: S.rr1 < 1.45, note: `ilk hedefe R:R ${fmt(S.rr1, 2)}` },
    { txt: "Stop mesafesi 3 ATR'den geniş", hit: R > 3 * atr, note: `${fmt(R / atr, 1)} ATR (%${fmt(S.stopPct, 1)})` },
    { txt: "Volatilite patlaması (ATR ortalamanın 1,5 katı+)", hit: C.atrPct > 1.5 * C.atrMean, note: `ATR %${fmt(C.atrPct, 2)}, ort. %${fmt(C.atrMean, 2)}` },
    L_ ? { txt: "Kovalamak: üst bandın üstünde ve RSI 70+", hit: L.c > L.bu && L.rsi > 70, note: `RSI ${fmt(L.rsi, 1)}` }
       : { txt: "Kovalamak: alt bandın altında ve RSI 30-", hit: L.c < L.bl && L.rsi < 30, note: `RSI ${fmt(L.rsi, 1)}` },
    L_ ? { txt: "Düşen bıçak: trend aşağı, MACD sinyal altında, ivme artıyor", hit: C.regime.key === "down" && !C.macdAbove && !C.histUp && S.key !== "oversold", note: C.regime.key !== "down" ? "trend aşağı değil" : C.macdAbove ? "MACD sinyalin üstünde" : C.histUp ? "satış ivmesi azalıyor" : "satış ivmesi sürüyor" }
       : { txt: "Yükselen roket: trend yukarı, MACD sinyal üstünde, ivme artıyor", hit: C.regime.key === "up" && C.macdAbove && C.histUp && S.key !== "overbought", note: C.regime.key !== "up" ? "trend yukarı değil" : !C.macdAbove ? "MACD sinyalin altında" : !C.histUp ? "alış ivmesi azalıyor" : "alış ivmesi sürüyor" },
    L_ ? { txt: "Aşağı kırılım: alt bant altında kapanış, RSI düşüyor", hit: L.c < L.bl && L.rsi < P.rsi && L.rsi > 30, note: `alt bant ${usd(L.bl)}` }
       : { txt: "Yukarı kırılım: üst bant üstünde kapanış, RSI yükseliyor", hit: L.c > L.bu && L.rsi > P.rsi && L.rsi < 70, note: `üst bant ${usd(L.bu)}` },
    { txt: "Tetik çoktan geçti (girişten 1 ATR+ uzak)", hit: trig.includes(S.key) && ran > atr, note: ran > 0 ? `fiyat girişten ${usd(Math.abs(L.c - S.entry))} ${L_ ? "yukarıda" : "aşağıda"}` : "tetik henüz gelmedi" },
    { txt: "Takvim: FED / CPI veya coin'e özel büyük haber", hit: false, manual: true, note: "otomatik kontrol edilemez, kendin bak" } ];
  S.metCount = S.need.filter(x => x.met).length;
  S.ratio = S.metCount / S.need.length;
  S.status = S.avoid.some(a => a.hit) ? "avoid" : S.metCount === S.need.length ? "ready" : "wait";
  const brk = L_ ? Math.min(L.bl, C.lo12) : Math.max(L.bu, C.hi12);
  S.invalid = L_
    ? `Fiyat ${usd(S.stop)} altında 4s kapanış yaparsa long planı geçersizdir. ${usd(brk)} altı aşağı kırılım demektir; ilk referans ≈ ${usd(brk - 2 * atr)} (2 ATR).`
    : `Fiyat ${usd(S.stop)} üstünde 4s kapanış yaparsa short planı geçersizdir. ${usd(brk)} üstü yukarı kırılım demektir; ilk referans ≈ ${usd(brk + 2 * atr)} (2 ATR).`;
  S.lines = [ { v: S.entry, label: (L_ ? "Long" : "Short") + " giriş", color: "var(--series-1)" },
              { v: S.stop, label: "Stop", color: "var(--neg)" },
              { v: S.t1, label: "Hedef 1", color: "var(--good)" }, { v: S.t2, label: "Hedef 2", color: "var(--good)" } ];
  // izleme listesi için sıralama puanı
  const align = (L_ && C.regime.key === "up") || (!L_ && C.regime.key === "down") ? 1 : (L_ && C.regime.key === "down") || (!L_ && C.regime.key === "up") ? -1 : 0;
  S.rank = ({ ready: 3, wait: 2, avoid: 1 })[S.status] * 10 + S.ratio * 5 + align;
  S.label = S.status === "ready" ? "HAZIR" : S.status === "avoid" ? "ENGEL" : S.ratio >= 0.75 ? "YAKIN" : "BEKLE";
  return S;
}

function engine(rows, method) { return (method === "m2" ? engineTrend : engineRegime)(rows); }
function engineRegime(rows) {
  const C = ctxOf(rows);
  const long = finalize(C, longSetup(C), "long"), short = finalize(C, shortSetup(C), "short");
  return { C, regime: C.regime, long, short, primary: long.rank >= short.rank ? "long" : "short" };
}

/* ===== ANALİZ 2 — SUPERTREND + EMA TREND TAKİBİ (kripto-analiz.html ile AYNI) ===== */
function supertrend(R, period, mult) {
  const n = R.length, tr = new Array(n), atr = new Array(n).fill(null);
  for (let i = 0; i < n; i++) tr[i] = i ? Math.max(R[i].h - R[i].l, Math.abs(R[i].h - R[i-1].c), Math.abs(R[i].l - R[i-1].c)) : R[i].h - R[i].l;
  let prev = null; const k = 1 / period;
  for (let i = 0; i < n; i++) { prev = prev == null ? tr[i] : prev + k * (tr[i] - prev); if (i >= period - 1) atr[i] = prev; }
  const st = new Array(n).fill(null), dir = new Array(n).fill(1);
  let fu = 0, fl = 0, prevSt = 0, started = false;
  for (let i = 0; i < n; i++) {
    const a = atr[i]; if (a == null) continue;
    const hl2 = (R[i].h + R[i].l) / 2, bu = hl2 + mult * a, bl = hl2 - mult * a;
    if (!started) { fu = bu; fl = bl; prevSt = fu; st[i] = fu; dir[i] = -1; started = true; continue; }
    const cPrev = R[i-1].c, onUpper = prevSt === fu;
    const nfu = (bu < fu || cPrev > fu) ? bu : fu, nfl = (bl > fl || cPrev < fl) ? bl : fl;
    let curSt, d;
    if (onUpper) { if (R[i].c <= nfu) { curSt = nfu; d = -1; } else { curSt = nfl; d = 1; } }
    else { if (R[i].c >= nfl) { curSt = nfl; d = 1; } else { curSt = nfu; d = -1; } }
    fu = nfu; fl = nfl; prevSt = curSt; st[i] = curSt; dir[i] = d;
  }
  return { st, dir };
}
const ST_PERIOD = 10, ST_MULT = 3;
function trendSetup(C, dir) {
  const { L, atr } = C, sg = dir === "long" ? 1 : -1, L_ = dir === "long", sd = C.stDir, sl = C.stLine, n = C.n;
  const aligned = sd[n-1] === sg, flipped = aligned && sd[n-2] !== sg;
  const line = sl[n-1] != null ? sl[n-1] : (L_ ? L.c - 2 * atr : L.c + 2 * atr);
  const emaOk = L.e50 == null ? true : (L_ ? L.c > L.e50 : L.c < L.e50);
  const rsiOk = L_ ? L.rsi > 45 : L.rsi < 55;
  const entry = L.c;
  let stop = line;
  const cap = entry - sg * 2.5 * atr;                 // stopu 2.5 ATR'den uzağa koyma (3 ATR "engel" kuralını tetiklemesin)
  stop = sg > 0 ? Math.max(stop, cap) : Math.min(stop, cap);
  if (!(sg * (entry - stop) > 0)) stop = entry - sg * 1.5 * atr;
  const R0 = sg * (entry - stop), t1 = entry + sg * 1.5 * R0, t2 = L_ ? Math.max(entry + 3 * R0, C.hi30) : Math.min(entry - 3 * R0, C.lo30);
  return { key: L_ ? "trendUp" : "trendDn", name: "Supertrend trend takibi", entry, stop, t1, t2,
    why: `Supertrend (${ST_PERIOD}, ${ST_MULT}) yönü ${aligned ? (L_ ? "YUKARI" : "AŞAĞI") : (L_ ? "henüz AŞAĞI" : "henüz YUKARI")}${flipped ? " — bu 4s mumda döndü (taze sinyal)." : "."} ${L_ ? "Yükseliş" : "Düşüş"} trendinde bandı (${usd(line)}) stop alarak işlem; kâr ATR takibiyle koşturulur.`,
    entryNote: flipped ? "flip mumunun kapanışında / hemen sonrasında" : "trend yönünde devam girişi",
    need: [ req(`Supertrend yönü ${L_ ? "yukarı" : "aşağı"}`, aligned, aligned ? (flipped ? "bu mumda döndü" : "yön sürüyor") : "henüz dönmedi"),
            req(`Fiyat 50 EMA'nın ${L_ ? "üstünde" : "altında"}`, emaOk, L.e50 == null ? "50 EMA yok" : `50 EMA ${usd(L.e50)}`),
            req(`MACD ${L_ ? "sinyalin üstünde" : "sinyalin altında"}`, L_ ? C.macdAbove : !C.macdAbove, C.macdAbove ? "üstünde" : "altında"),
            req(`RSI ${L_ ? "45 üstünde" : "55 altında"}`, rsiOk, `şimdi ${fmt(L.rsi, 1)}`) ] };
}
function engineTrend(rows) {
  const C = ctxOf(rows);
  const { st, dir } = supertrend(rows, ST_PERIOD, ST_MULT);
  rows.forEach((r, i) => { r.st = st[i]; r.sd = dir[i]; });
  C.stLine = st; C.stDir = dir;
  const d = dir[C.n - 1];
  C.regime = d === 1 ? { key: "up", label: "Supertrend yukarı", txt: `Supertrend (${ST_PERIOD}, ${ST_MULT}) ${usd(st[C.n-1])} seviyesinde; yön YUKARI.` }
           : d === -1 ? { key: "down", label: "Supertrend aşağı", txt: `Supertrend (${ST_PERIOD}, ${ST_MULT}) ${usd(st[C.n-1])} seviyesinde; yön AŞAĞI.` }
           : { key: "range", label: "Supertrend belirsiz", txt: "Supertrend henüz oturmadı." };
  const long = finalize(C, trendSetup(C, "long"), "long"), short = finalize(C, trendSetup(C, "short"), "short");
  return { C, regime: C.regime, long, short, primary: long.rank >= short.rank ? "long" : "short" };
}

function perfStats(list) {
  const closed = list.filter(p => p.state === "closed"), win = closed.filter(p => p.resR > 0.01), loss = closed.filter(p => p.resR < -0.01);
  const sum = a => a.reduce((x, p) => x + p.resR, 0);
  return { n: list.length, open: list.length - closed.length, closed: closed.length, win: win.length, loss: loss.length,
    be: closed.length - win.length - loss.length, wr: closed.length ? win.length / closed.length * 100 : null,
    totR: sum(closed), avgR: closed.length ? sum(closed) / closed.length : null, openR: sum(list.filter(p => p.state !== "closed")),
    pf: loss.length ? sum(win) / Math.abs(sum(loss)) : null };
}
function renderPerfMini() {
  const s = perfStats(PAPER);
  $("perfMini").innerHTML = `<div><b>${s.n}</b><span>işlem · ${s.open} açık</span></div>
    <div><b>${s.wr == null ? "–" : "%" + fmt(s.wr, 0)}</b><span>doğru (kapanan)</span></div>
    <div><b class="${s.totR >= 0 ? "up" : "dn"}">${s.closed ? (s.totR >= 0 ? "+" : "") + fmt(s.totR, 1) + "R" : "–"}</b><span>toplam sonuç</span></div>`;
}

const EXCLUDE = new Set(["USDT","USDC","USDE","DAI","FDUSD","TUSD","USDD","PYUSD","USDS","BUSD","USD1","USDTB","BFUSD","FRAX","USDF","RLUSD","USDG","USDX","USD0",
  "WBTC","WETH","STETH","WSTETH","WEETH","WBETH","CBBTC","RETH","EZETH","LBTC","SOLVBTC","JITOSOL","MSOL","BNSOL","CBETH","METH","RSETH","SUSDE","SUSDS","XAUT","PAXG","BSC-USD","BTCB","WBNB","LEO","FIGR_HELOC"]);
function paperStep(p, R, price, now, events = []) {
  const sg = p.dir === "long" ? 1 : -1;
  p.hi = Math.max(p.hi, price); p.lo = Math.min(p.lo, price); p.last = price; p.lastT = now;
  p.obs = (p.obs || []).concat([[now, price]]).slice(-400);       // her kontroldeki anlık fiyat (zaman sıralı)
  // başlangıç durumundan, açılıştan SONRA başlayan mumlar + gözlenen uç fiyatlarla yeniden hesapla
  let state = "open", stop = p.stop0, be = false, favExt = p.entry, exit = null;
  // açılıştan SONRA başlayan 4s mumlar + açılış mumunun içi için 5 dk'lık fiyatlar (obs0) + her kontroldeki anlık fiyat
  const bars = R.filter(r => r.t - CANDLE_MS >= p.openT).map(r => ({ h: r.h, l: r.l, t: r.t }))
    .concat((p.obs0 || []).concat(p.obs).filter(([t]) => t >= p.openT).map(([t, px]) => ({ h: px, l: px, t }))).sort((a, b) => a.t - b.t);
  for (const b of bars) {
    const fav = sg > 0 ? b.h : b.l, adv = sg > 0 ? b.l : b.h;
    favExt = sg > 0 ? Math.max(favExt, fav) : Math.min(favExt, fav);
    // ilk hedefe YAKLAŞINCA (varsayılan %70) stopu başa başa çek
    if (!be && sg * (favExt - p.entry) >= BE_AT * sg * (p.t1 - p.entry)) { stop = sg > 0 ? Math.max(stop, p.entry) : Math.min(stop, p.entry); be = true; }
    if (state === "open") {
      if (sg * (adv - stop) <= 0) { exit = { px: stop, why: be ? "Başa baş" : "Stop", t: b.t }; break; }
      if (sg * (fav - p.t1) >= 0) { state = "t1"; stop = sg > 0 ? Math.max(stop, p.entry) : Math.min(stop, p.entry); be = true; p.t1T = p.t1T || b.t; }
    }
    if (state === "t1") {
      if (sg * (fav - p.t2) >= 0) { exit = { px: p.t2, why: "Hedef 2", t: b.t }; break; }
      if (sg * (adv - stop) <= 0 && b.t !== p.t1T) { exit = { px: stop, why: "Başa baş", t: b.t }; break; }
    }
  }
  if (!exit && now - p.openT > PAPER_MAX_MS) exit = { px: price, why: "Süre doldu (7g)", t: now };
  p.stop = stop; p.be = be;
  const leg = px => sg * (px - p.entry) / p.R;                 // R cinsinden
  const legPct = px => sg * (px / p.entry - 1) * 100;
  if (exit) {
    p.state = "closed"; p.exitPx = exit.px; p.exitWhy = exit.why; p.exitT = exit.t;
    const half = state === "t1";
    p.resR = half ? 0.5 * leg(p.t1) + 0.5 * leg(exit.px) : leg(exit.px);
    p.pnl = half ? 0.5 * legPct(p.t1) + 0.5 * legPct(exit.px) : legPct(exit.px);
    const prevState = p.prevState; p.prevState = "closed";
    if (prevState !== "closed") events.push({ type: "close", p });
  } else {
    p.state = state;
    const half = state === "t1";
    p.resR = half ? 0.5 * leg(p.t1) + 0.5 * leg(price) : leg(price);
    p.pnl = half ? 0.5 * legPct(p.t1) + 0.5 * legPct(price) : legPct(price);
    p.prevState = state;
  }
}


module.exports = { WARMUP, BE_AT, fmt, usd, pct, compute, engine, engineRegime, engineTrend, supertrend, paperStep, perfStats, EXCLUDE, CANDLE_MS, PAPER_MAX_MS };
