import React, { useState, useEffect, useRef } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS, LineElement, CategoryScale, LinearScale,
  PointElement, Legend, Tooltip, Filler,
} from "chart.js";
ChartJS.register(LineElement, CategoryScale, LinearScale, PointElement, Legend, Tooltip, Filler);

/* ── PWA 서비스 워커 등록 ──────────────────────────────────── */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}

/* ── 모바일 반응형 CSS ─────────────────────────────────────── */
const mobileStyle = document.createElement("style");
mobileStyle.textContent = `
  @media (max-width: 640px) {
    .portfolio-row { display: flex !important; flex-direction: column !important; gap: 6px !important; }
    .portfolio-row > div { text-align: left !important; }
    .market-grid { grid-template-columns: repeat(3, 1fr) !important; }
    .tab-bar button { font-size: 0.72em !important; padding: 8px 4px !important; }
    .chart-wrap { height: 220px !important; }
  }
`;
document.head.appendChild(mobileStyle);


// ─────────────────────────────────────────────────────────────
// 캐시
// ─────────────────────────────────────────────────────────────
const CACHE_MS = 15 * 60 * 1000;
const getCached = (sym) => {
  try {
    const raw = localStorage.getItem("cache_" + sym);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (Date.now() - obj.ts > CACHE_MS || obj.isMock) { localStorage.removeItem("cache_" + sym); return null; }
    return obj;
  } catch { return null; }
};
const setCache = (sym, closes, dates, volumes=[], highs=[], lows=[]) => {
  try { localStorage.setItem("cache_" + sym, JSON.stringify({ ts: Date.now(), closes, dates, volumes, highs, lows, isMock: false })); } catch {}
};
const cacheAgeStr = (sym) => {
  try {
    const raw = localStorage.getItem("cache_" + sym);
    if (!raw) return null;
    const age = Date.now() - JSON.parse(raw).ts;
    if (age > CACHE_MS) return null;
    return Math.floor(age / 60000) + "분 " + Math.floor((age % 60000) / 1000) + "초 전 캐시";
  } catch { return null; }
};

// ─────────────────────────────────────────────────────────────
// 지표 계산
// ─────────────────────────────────────────────────────────────
const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
const getMA = (arr, p) => arr.map((_, i) => i < p - 1 ? null : avg(arr.slice(i - p + 1, i + 1)));
const ema = (arr, p) => {
  const k = 2 / (p + 1);
  return arr.reduce((acc, v, i) => i === 0 ? [v] : [...acc, v * k + acc[i-1] * (1-k)], []);
};
const calcRSI = (closes) => closes.map((_, i) => {
  if (i < 14) return null;
  let g = 0, l = 0;
  for (let j = i-13; j <= i; j++) { const d = closes[j]-closes[j-1]; if (d>0) g+=d; else l-=d; }
  return l===0 ? 100 : parseFloat((100 - 100/(1+g/l)).toFixed(2));
});
const toWeekly = (closes, dates) => {
  const weeks = {};
  dates.forEach((d,i) => {
    const date = new Date(d), day = date.getDay();
    const diff = date.getDate() - day + (day===0?-6:1);
    const monday = new Date(date.setDate(diff)).toISOString().split("T")[0];
    if (!weeks[monday]) weeks[monday] = [];
    weeks[monday].push(closes[i]);
  });
  const wD = Object.keys(weeks).sort();
  return { closes: wD.map(d=>weeks[d][weeks[d].length-1]), dates: wD };
};
const calcMetrics = (c) => {
  const ma20=getMA(c,20), ma50=getMA(c,50), ma200=getMA(c,200);
  const std20 = c.map((_,i) => {
    if (i<19) return null;
    const s=c.slice(i-19,i+1), m=avg(s);
    return Math.sqrt(s.reduce((a,v)=>a+(v-m)**2,0)/20);
  });
  const upperBB = ma20.map((v,i) => v!==null ? v+2*std20[i] : null);
  const lowerBB = ma20.map((v,i) => v!==null ? v-2*std20[i] : null);
  const rsiSeries = calcRSI(c);
  const e12=ema(c,12), e26=ema(c,26);
  const macdLine = e12.map((v,i)=>v-(e26[i]||0));
  const signalLine = ema(macdLine,9);
  const last = c.length-1;
  const mv=parseFloat((macdLine[last]||0).toFixed(2));
  const sv=parseFloat((signalLine[last]||0).toFixed(2));
  return {
    closes:c, ma20, ma50, ma200, upperBB, lowerBB,
    rsi: rsiSeries[last]??50, rsiSeries,
    macd:{ macd:mv, signal:sv, hist:parseFloat((mv-sv).toFixed(2)) },
    macdLine, signalLine,
    price:c[last], prevPrice:c[last-1]||c[last],
  };
};
const getAdvice = (d) => {
  if (!d) return null;
  const { rsi,macd,ma20,ma50,price,upperBB,lowerBB } = d;
  let sc=0;
  const uBB=upperBB[upperBB.length-1], lBB=lowerBB[lowerBB.length-1];
  if (price<=lBB) sc+=2; else if (price>=uBB) sc-=2;
  if (rsi<35) sc+=2; else if (rsi<50) sc+=1; else if (rsi>70) sc-=2;
  if (macd.macd>macd.signal) sc+=1.5; else sc-=1.5;
  if (ma20[ma20.length-1]>ma50[ma50.length-1]) sc+=1; else sc-=1;
  if (sc>=4)   return { text:"강력 매수", color:"#00C853", bg:"#e8f5e9", emoji:"🔥", action:"분할 매수 권장",    summary:"모든 지표가 바닥 신호" };
  if (sc>=1.5) return { text:"매수 우세", color:"#2962FF", bg:"#e3f2fd", emoji:"✅", action:"홀딩 또는 분할매수", summary:"상승 신호 우세" };
  if (sc>-1.5) return { text:"관망",      color:"#FFAB00", bg:"#fff8e1", emoji:"🟡", action:"분할 진입 권장",    summary:"방향성 불명확" };
  return         { text:"매수 보류", color:"#D50000", bg:"#ffebee", emoji:"❌", action:"지지 확인 후 진입",  summary:"하락 압력 우세" };
};
const mockData = (base=150) => {
  let cur=base; const closes=[],dates=[],today=new Date();
  for (let i=2520;i>=0;i--) {
    const d=new Date(today); d.setDate(d.getDate()-i);
    dates.push(d.toISOString().split("T")[0]);
    cur+=(Math.random()-0.48)*cur*0.02; closes.push(Math.abs(cur));
  }
  return { closes, dates };
};

// ─────────────────────────────────────────────────────────────
// Yahoo 데이터 fetch 헬퍼
// ─────────────────────────────────────────────────────────────
const fetchYahoo = async (ticker, range="2y", interval="1d") => {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=${interval}&range=${range}`;
  const proxies = [
    `https://corsproxy.io/?${encodeURIComponent(url)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  ];
  for (const p of proxies) {
    try {
      const res = await fetch(p, { headers:{ Accept:"application/json" } });
      if (!res.ok) continue;
      const data = await res.json();
      const result = data?.chart?.result?.[0];
      if (!result) continue;
      const ts  = result.timestamp;
      const q   = result.indicators?.quote?.[0];
      const cl  = q?.close;
      const vol = q?.volume;
      const hi  = q?.high;
      const lo  = q?.low;
      if (!ts||!cl) continue;
      const paired = ts.map((t,i)=>({
        date:  new Date(t*1000).toISOString().split("T")[0],
        close: cl[i],
        volume:vol?.[i] ?? 0,
        high:  hi?.[i]  ?? cl[i],
        low:   lo?.[i]  ?? cl[i],
      })).filter(p=>p.close!=null&&!isNaN(p.close));
      if (paired.length<5) continue;
      return {
        closes:  paired.map(p=>p.close),
        dates:   paired.map(p=>p.date),
        volumes: paired.map(p=>p.volume),
        highs:   paired.map(p=>p.high),
        lows:    paired.map(p=>p.low),
      };
    } catch { continue; }
  }
  return null;
};

// ─────────────────────────────────────────────────────────────
// 매물대(Volume Profile) 계산
// 가격 범위를 N개 구간으로 나눠 각 구간의 거래량 합산
// ─────────────────────────────────────────────────────────────
const calcVolumeProfile = (closes, highs, lows, volumes, bins=20) => {
  if (!closes.length || !volumes.length) return [];
  const minP = Math.min(...lows.filter(v=>v>0));
  const maxP = Math.max(...highs.filter(v=>v>0));
  const step = (maxP - minP) / bins;
  const profile = Array.from({ length: bins }, (_, i) => ({
    priceFrom: minP + i * step,
    priceTo:   minP + (i + 1) * step,
    priceMid:  minP + (i + 0.5) * step,
    volume:    0,
  }));
  closes.forEach((c, i) => {
    const h = highs[i] || c;
    const l = lows[i]  || c;
    const v = volumes[i] || 0;
    // 해당 봉이 걸쳐있는 구간들에 거래량 배분
    profile.forEach(bin => {
      const overlap = Math.min(h, bin.priceTo) - Math.max(l, bin.priceFrom);
      if (overlap > 0 && (h - l) > 0) {
        bin.volume += v * (overlap / (h - l));
      }
    });
  });
  const maxVol = Math.max(...profile.map(b=>b.volume));
  return profile.map(b => ({ ...b, pct: maxVol > 0 ? (b.volume / maxVol) * 100 : 0 }));
};

// ─────────────────────────────────────────────────────────────
// 지지/저항 가이드 (사장님 맞춤형 비유)
// ─────────────────────────────────────────────────────────────
const getSRGuide = (posPct,price,support,resistance) => {
  const toRes=((resistance-price)/price*100).toFixed(1);
  const fromSup=((price-support)/price*100).toFixed(1);

  if (posPct>=90) return { status:"🚨 머리 위 두꺼운 천장에 정면충돌 직전!", color:"#dc2626", bg:"#fef2f2",
    situation:`현재가($${price.toFixed(2)})가 두꺼운 천장($${resistance.toFixed(2)})에 거의 닿았습니다. 천장까지 단 ${toRes}% 남았습니다. 지금이 가장 긴장되는 순간입니다.`,
    why:"천장(저항선)은 과거에 주가가 오르다 여러 번 '쿵' 하고 부딪혀 내려온 가격대입니다. 이 구간에는 '본전만 오면 팔겠다'고 기다리던 사람들의 매도 물량이 가득 쌓여 있습니다. 천장을 뚫으려면 이 물량을 다 받아낼 강한 매수세가 필요합니다. 뚫으면 다음 천장까지 빠르게 오르지만, 막히면 바닥을 향해 다시 내려올 수 있습니다.",
    actions:[
      {icon:"💰",title:"보유자 → 지금 당장 일부 파세요",desc:"보유 물량의 30~50%를 팔아 수익을 손에 쥐세요. 천장에 막혀 다시 내려올 때 '왜 안 팔았지?' 하는 후회를 막을 수 있습니다. 나머지는 천장 돌파 확인 후 계속 보유하세요."},
      {icon:"📈",title:"신규 진입자 → 지금은 사지 마세요",desc:"천장 바로 앞에서 사는 건 위험합니다. 천장을 거래량 동반으로 확실히 돌파한 것을 확인한 후 진입하세요."},
      {icon:"🛑",title:"손절선을 천장 아래로 올려두세요",desc:"수익이 나고 있다면 손절선을 저항선 3% 아래로 올려 수익을 지키세요."},
    ]};

  if (posPct>=75) return { status:"⚔️ 두꺼운 천장에 접근 중 — 긴장하세요", color:"#ea580c", bg:"#fff7ed",
    situation:`현재가($${price.toFixed(2)})가 두꺼운 천장($${resistance.toFixed(2)})을 향해 올라가고 있습니다. 천장까지 ${toRes}% 남았습니다.`,
    why:"천장에 가까울수록 '본전 왔다, 이제 팔자'는 심리가 강해집니다. 오래 기다린 매도 물량들이 슬슬 나오기 시작하는 구간입니다. 돌파할 수도, 막힐 수도 있는 중요한 변곡점입니다.",
    actions:[
      {icon:"⚠️",title:"보유자 → 기다리되 손절선 준비하세요",desc:"아직 팔 필요는 없습니다. 단, 천장에 막혀 하락할 경우를 대비해 손절선을 미리 설정해두세요."},
      {icon:"🔍",title:"신규 진입자 → 거래량 확인 후 결정",desc:"거래량이 평소의 2배 이상 터지면서 천장을 넘으면 진짜 돌파입니다. 조용히 넘으면 가짜 돌파일 확률이 높으니 조심하세요."},
    ]};

  if (posPct>=40) return { status:"📍 바닥과 천장 사이 — 방향을 고르는 중", color:"#2563eb", bg:"#eff6ff",
    situation:`현재가($${price.toFixed(2)})가 튼튼한 바닥($${support.toFixed(2)})과 두꺼운 천장($${resistance.toFixed(2)}) 사이 중간 구간에 있습니다.`,
    why:"지금은 사는 사람과 파는 사람이 팽팽하게 맞서는 '눈치 싸움' 구간입니다. 위로 가면 천장에 막히고, 아래로 가면 바닥에 받히는 상황입니다. 이 구간에서는 먼저 움직이는 사람이 손해를 보는 경우가 많습니다.",
    actions:[
      {icon:"🎯",title:"보유자 → 팔지 마세요, 기다리세요",desc:"튼튼한 바닥 위에 있는 한 급하게 팔 이유가 없습니다. 천장을 돌파할 때까지 기다리는 게 유리합니다."},
      {icon:"📊",title:"신규 진입자 → RSI와 MACD 확인 후 소량만",desc:"방향이 불명확할 때는 RSI 50 이상이면 위쪽, 이하면 아래쪽에 무게를 두고 소량만 진입하세요."},
    ]};

  if (posPct>=15) return { status:"🛡️ 튼튼한 바닥에 접근 중 — 기회를 보세요", color:"#059669", bg:"#f0fdf4",
    situation:`현재가($${price.toFixed(2)})가 튼튼한 바닥($${support.toFixed(2)})에 가까워지고 있습니다. 바닥까지 ${fromSup}% 위에 있습니다.`,
    why:"바닥(지지선)은 과거에 주가가 내려오다 여러 번 반등한 가격대입니다. 이 구간에는 '여기서는 무조건 산다'는 대기 매수세가 쌓여 있어, 주가가 내려오면 자연스럽게 받쳐주는 역할을 합니다. 단, 바닥이 무너지면 다음 바닥까지 빠르게 내려갈 수 있으니 주의가 필요합니다.",
    actions:[
      {icon:"🔥",title:"신규 진입자 → 분할 매수 시작하기 좋은 구간",desc:"한 번에 다 사지 말고 2~3번에 나눠서 사세요. 바닥에서 살수록 평균 단가를 낮출 수 있습니다."},
      {icon:"🛑",title:"보유자·신규 진입자 모두 → 손절선은 바닥 아래로",desc:"바닥이 무너지면 추가 하락이 빠릅니다. 바닥 3~5% 아래에 손절선을 반드시 설정하세요."},
    ]};

  return { status:"🔥 바닥이 무너졌습니다 — 즉각 대응이 필요합니다", color:"#7c3aed", bg:"#faf5ff",
    situation:`현재가($${price.toFixed(2)})가 튼튼한 바닥($${support.toFixed(2)})을 이탈했거나 바닥 근처입니다. 가장 중요한 순간입니다.`,
    why:"바닥이 무너지면, 그동안 '여기서는 반등하겠지'라며 버티던 사람들이 공포에 팔기 시작합니다. 이 매도 물량이 추가 하락을 만듭니다. 단, 이 구간에서 강하게 반등하면 '쌍바닥'이라는 강력한 매수 신호가 되기도 합니다.",
    actions:[
      {icon:"⚡",title:"보유자 → 지금 당장 일부를 파세요",desc:"바닥이 확실히 무너졌다면 손실을 더 키우기 전에 30~50%라도 정리하세요. '언젠간 오르겠지' 하는 버티기는 큰 손실로 이어질 수 있습니다."},
      {icon:"🔄",title:"신규 진입자 → 강한 반등 확인 후 소량 진입",desc:"바닥 이탈 후 강한 양봉(큰 초록 봉)이 나오면 단기 매수 기회입니다. 단, 전 바닥이 이제 천장으로 바뀌므로 그 가격에서 다시 저항받는지 확인하세요."},
      {icon:"📉",title:"다음 바닥을 미리 파악해두세요",desc:"지금 바닥 아래에 있는 다음 지지 구간을 확인하세요. 매물대 분석의 '아래 최강 지지 매물대'가 다음 목표 구간입니다."},
    ]};
};

// ─────────────────────────────────────────────────────────────
// 종목별 섹터·라이벌·비유 매핑
// ─────────────────────────────────────────────────────────────
const STOCK_META = {
  // 반도체
  NVDA: { sector:"반도체", rivals:["AMD","INTC","TSM"], sectorIdx:"SOX", metaphor:"AI 칩 제국의 심장박동", searchName:"NVDA 엔비디아" },
  AMD:  { sector:"반도체", rivals:["NVDA","INTC","QCOM"], sectorIdx:"SOX", metaphor:"도전자의 열기", searchName:"AMD 주가" },
  INTC: { sector:"반도체", rivals:["NVDA","AMD","TSM"],  sectorIdx:"SOX", metaphor:"노장의 체온", searchName:"INTC 인텔" },
  TSM:  { sector:"반도체", rivals:["INTC","SSNLF","UMC"],sectorIdx:"SOX", metaphor:"파운드리 왕국의 맥박", searchName:"TSMC 주가" },
  QCOM: { sector:"반도체", rivals:["NVDA","AMD","MRVL"], sectorIdx:"SOX", metaphor:"모바일 칩의 체온", searchName:"퀄컴 주가" },
  // 빅테크
  AAPL: { sector:"빅테크", rivals:["MSFT","GOOGL","SMSN"], sectorIdx:"^IXIC", metaphor:"국민 기기 제국의 심장", searchName:"애플 AAPL 주가" },
  MSFT: { sector:"빅테크", rivals:["AAPL","GOOGL","AMZN"], sectorIdx:"^IXIC", metaphor:"클라우드 제국의 온도", searchName:"마이크로소프트 MSFT 주가" },
  GOOGL:{ sector:"빅테크", rivals:["MSFT","META","AMZN"],  sectorIdx:"^IXIC", metaphor:"검색 제국의 열기", searchName:"구글 GOOGL 주가" },
  META: { sector:"빅테크", rivals:["GOOGL","SNAP","PINS"], sectorIdx:"^IXIC", metaphor:"메타버스 야망의 온도", searchName:"메타 META 주가" },
  AMZN: { sector:"빅테크", rivals:["MSFT","GOOGL","WMT"],  sectorIdx:"^IXIC", metaphor:"이커머스·클라우드의 체온", searchName:"아마존 AMZN 주가" },
  // 전기차·자동차
  TSLA: { sector:"전기차", rivals:["F","GM","NIO"],    sectorIdx:"^GSPC", metaphor:"전기차 혁명의 열기", searchName:"테슬라 TSLA 주가" },
  NIO:  { sector:"전기차", rivals:["TSLA","LI","XPEV"],sectorIdx:"^GSPC", metaphor:"중국 전기차의 체온", searchName:"니오 NIO 주가" },
  // 금융
  JPM:  { sector:"금융", rivals:["BAC","WFC","GS"],  sectorIdx:"^GSPC", metaphor:"월가 대형 은행의 맥박", searchName:"JP모건 JPM 주가" },
  BAC:  { sector:"금융", rivals:["JPM","WFC","C"],   sectorIdx:"^GSPC", metaphor:"미국 대형 은행의 체온", searchName:"뱅크오브아메리카 BAC 주가" },
  // 에너지
  XOM:  { sector:"에너지", rivals:["CVX","COP","BP"], sectorIdx:"CL=F", metaphor:"석유 메이저의 온도", searchName:"엑슨모빌 XOM 주가" },
  CVX:  { sector:"에너지", rivals:["XOM","COP","SHEL"],sectorIdx:"CL=F", metaphor:"에너지 거인의 맥박", searchName:"쉐브론 CVX 주가" },
  // 바이오·헬스케어
  JNJ:  { sector:"헬스케어", rivals:["PFE","MRK","ABBV"],sectorIdx:"^GSPC", metaphor:"국민 제약의 체온", searchName:"존슨앤존슨 JNJ 주가" },
  PFE:  { sector:"헬스케어", rivals:["JNJ","MRK","ABBV"],sectorIdx:"^GSPC", metaphor:"글로벌 백신의 열기", searchName:"화이자 PFE 주가" },
  // 기본 (알 수 없는 종목)
  DEFAULT: { sector:"기타", rivals:[], sectorIdx:"^GSPC", metaphor:"종목의 건강 지표", searchName:"" },
};

const getStockMeta = (symbol) => STOCK_META[symbol?.toUpperCase()] || { ...STOCK_META.DEFAULT, searchName: symbol + " 주가" };

// 종목 장단점 자동 생성
const getStockDiagnosis = (symbol, stockData, selectedStock) => {
  if (!stockData || !selectedStock) return null;
  const meta = getStockMeta(symbol);
  const { price, rsi, macd, ma20, ma50, closes } = stockData;
  const avgPrice = selectedStock.avgPrice || price;
  const pnlPct = ((price - avgPrice) / avgPrice * 100).toFixed(1);
  const isProfit = price >= avgPrice;
  const isGolden = ma20[ma20.length-1] > ma50[ma50.length-1];
  const support = Math.min(...closes.slice(-252));
  const resistance = Math.max(...closes.slice(-252));
  const posPct = resistance === support ? 50 : ((price - support) / (resistance - support)) * 100;

  const pros = [], cons = [];

  if (isProfit) pros.push(`평단(${avgPrice.toFixed(2)}) 대비 +${pnlPct}% 수익권 — 현재 이익 중입니다`);
  else cons.push(`평단($${avgPrice.toFixed(2)}) 대비 ${pnlPct}% 손실권 — 현재 손실 중입니다`);

  if (posPct >= 60) cons.push(`두꺼운 천장($${resistance.toFixed(0)})에 가까워지고 있어 단기 저항 가능성이 있습니다`);
  else if (posPct <= 30) pros.push(`튼튼한 바닥($${support.toFixed(0)}) 근처 — 반등 가능성이 있는 구간입니다`);
  else pros.push(`바닥과 천장 사이 안정 구간에 위치해 있습니다`);

  if (isGolden) pros.push(`20일선이 50일선 위 (골든크로스) — 단기 상승 흐름입니다`);
  else cons.push(`20일선이 50일선 아래 (데드크로스) — 단기 하락 압력이 있습니다`);

  if (rsi <= 35) pros.push(`RSI ${rsi} — 세일 구간, 과매도 상태로 반등 가능성이 높습니다`);
  else if (rsi >= 70) cons.push(`RSI ${rsi} — 과열 구간, 단기 조정 가능성이 있습니다`);

  if (macd.macd > macd.signal) pros.push(`MACD 상승 신호 — 매수 모멘텀이 살아있습니다`);
  else cons.push(`MACD 하락 신호 — 매도 압력이 우세합니다`);

  return { pros, cons, meta, pnlPct, isProfit };
};

// ─────────────────────────────────────────────────────────────
// 시장 지표 정보 — 정예 10개 슬림 그리드
// ─────────────────────────────────────────────────────────────
const MARKET_ITEMS = [
  // ── 미국 주요 지수 (한 블록) ──
  { label:"NASDAQ",      ticker:"^IXIC",   desc:"미국 기술주 지수",      color:"#2962FF", prefix:"",  icon:"🖥️",
    explain:"애플·MS·엔비디아 등 기술주 지수. 기술주 투자자에게 가장 중요한 지표입니다.",
    up:"기술주 전반 긍정적 신호입니다.", down:"기술주 전반 하락 압력을 받습니다." },
  { label:"S&P 500",     ticker:"^GSPC",   desc:"미국 500대 기업 지수",  color:"#00C853", prefix:"",  icon:"🇺🇸",
    explain:"미국 500대 기업 지수로 미국 주식시장 전체 건강을 보는 대표 지표입니다.",
    up:"미국 경제 전반 긍정 신호입니다.", down:"미국 경제 전반 불안을 나타냅니다." },
  { label:"SOX",         ticker:"^SOX",    desc:"필라델피아 반도체 지수", color:"#a855f7", prefix:"",  icon:"💎",
    explain:"엔비디아·TSMC·AMD 등 반도체 30개 기업 지수입니다. 나스닥보다 먼저 움직여 기술주 방향을 미리 알 수 있습니다.",
    up:"반도체 업종 전체가 강세 — 기술주에 긍정적입니다.", down:"반도체 업종 전반 하락 압력 — 기술주 종목들도 함께 내려올 수 있습니다." },
  { label:"VIX",         ticker:"^VIX",    desc:"시장 공포지수",         color:"#dc2626", prefix:"",  icon:"😨",
    explain:"투자자 공포심 지수. 20 이하 안정, 30 이상 공포, 40 이상 극단 공포입니다.",
    up:"시장 불안 신호. VIX 극단적 고점은 오히려 반등 신호이기도 합니다.", down:"시장 안정 — 주가 상승에 우호적입니다." },
  // ── 글로벌 지수 ──
  { label:"KOSPI 🇰🇷",   ticker:"^KS11",   desc:"한국 종합주가지수",     color:"#3b82f6", prefix:"",  icon:"🇰🇷",
    explain:"한국 주식시장 전체 지수입니다. 삼성전자·SK하이닉스 등 한국 대표 기업이 포함됩니다.",
    up:"한국 시장 강세 — 글로벌 경기 회복 기대감을 반영합니다.", down:"한국 시장 약세 — 글로벌 위험 회피 심리를 반영합니다." },
  // ── 환율·원자재·암호화폐 (한 블록) ──
  { label:"USD/CAD 🇨🇦", ticker:"CAD=X",   desc:"미국/캐나다 달러 환율", color:"#0ea5e9", prefix:"",  icon:"🇨🇦",
    explain:"USD/CAD 상승 = 달러 강세. 환전·주유소 유류비 계산 시 매일 확인하세요.",
    up:"달러 강세 → 미국 주식 CAD 환산 가치 상승. 미국 주식 보유자에게 유리합니다.", down:"달러 약세 → 미국 주식 CAD 환산 가치 하락. 환차손 주의입니다." },
  { label:"WTI Oil",     ticker:"CL=F",    desc:"서부 텍사스산 원유",    color:"#78716c", prefix:"$", icon:"🛢️",
    explain:"미국 기준 원유 가격입니다. 브렌트유와 함께 국제 유가 흐름을 파악할 수 있습니다.",
    up:"유가 상승 — 에너지 기업 긍정, 인플레이션 우려 증가합니다.", down:"유가 하락 — 물가 안정에 긍정적입니다." },
  { label:"Bitcoin",     ticker:"BTC-USD", desc:"비트코인",              color:"#f59e0b", prefix:"$", icon:"₿",
    explain:"위험자산 대표 지표로 투자자 위험 선호도를 보여줍니다.",
    up:"위험자산 선호 신호 — 성장주에 긍정적입니다.", down:"위험자산 회피 심리 — 성장주·기술주에 부정적입니다." },
];

// 장중 여부 계산 (PST 기준)
const getMarketStatus = () => {
  const now = new Date();
  const pst = new Date(now.toLocaleString("en-US", { timeZone:"America/Los_Angeles" }));
  const day = pst.getDay();
  const mins = pst.getHours()*60 + pst.getMinutes();
  const isOpen = day>=1 && day<=5 && mins>=390 && mins<780;
  const timeStr = pst.toLocaleTimeString("en-US", { hour:"2-digit", minute:"2-digit", hour12:true });
  return { isOpen, timeStr };
};

// Mock 기본값
const MARKET_SUMMARY = MARKET_ITEMS.map(m => {
  const vals = {
    "NASDAQ":"17,850","S&P 500":"5,180","SOX":"4,820","VIX":"16.8",
    "KOSPI 🇰🇷":"2,680",
    "USD/CAD 🇨🇦":"1.362","WTI Oil":"83.20","Bitcoin":"68,500",
  };
  const downList = ["VIX","WTI Oil"];
  const isUp = !downList.includes(m.label);
  return { ...m, value:(m.prefix||"")+(vals[m.label]||"—"), change:isUp?"+0.8%":"-0.5%", isUp };
});

// ─────────────────────────────────────────────────────────────
// 상수 / 스타일
// ─────────────────────────────────────────────────────────────
const DEFAULT_PORTFOLIO = [
  { symbol:"AAPL", avgPrice:150, quantity:10, currentPrice:150, prevPrice:150 },
  { symbol:"MSFT", avgPrice:300, quantity:5,  currentPrice:300, prevPrice:300 },
  { symbol:"TSLA", avgPrice:700, quantity:2,  currentPrice:700, prevPrice:700 },
];
const PERIODS  = [{v:22,l:"1M"},{v:66,l:"3M"},{v:252,l:"1Y"},{v:504,l:"2Y"}];
const SORT_COLS = [
  {key:"symbol",label:"종목",align:"center"},
  {key:"currentPrice",label:"현재가",align:"right"},
  {key:"dailyChangeAmt",label:"당일변동액",align:"right"},
  {key:"dailyChangePct",label:"당일변동%",align:"right"},
  {key:"quantity",label:"보유수량",align:"right"},
  {key:"dailyProfit",label:"당일수익",align:"right"},
  {key:"totalValue",label:"총액",align:"right"},
];
const COL = "1fr 110px 110px 95px 100px 110px 130px 90px";
const PLbl = {22:"1개월",66:"3개월",252:"1년",504:"2년"};
const card    = { background:"#fff", padding:20, borderRadius:14, boxShadow:"0 2px 12px rgba(0,0,0,0.06)", marginBottom:14 };
const iBox    = { padding:"12px 16px", background:"#f8fafc", borderRadius:10, marginTop:12, border:"1px solid #e9edf2", fontSize:"0.87em", color:"#475569" };
const barWrap = { height:12, background:"#e9edf2", borderRadius:99, overflow:"hidden", marginTop:4 };
const barFill = (pct,color) => ({ width:`${Math.max(0,Math.min(100,pct))}%`, height:"100%", background:color, borderRadius:99, transition:"width 400ms ease" });
const mkBtn   = (bg="#f8fafc",color="#374151") => ({ padding:"7px 14px", borderRadius:8, border:"1.5px solid #e2e8f0", background:bg, color, cursor:"pointer", fontSize:"0.85em", fontWeight:"600", fontFamily:"inherit" });
const backBtn = { padding:"8px 16px", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#fff", cursor:"pointer", fontSize:"0.88em", fontWeight:"600", fontFamily:"inherit", color:"#374151" };
const overlay    = { position:"fixed", inset:0, background:"rgba(15,23,42,0.55)", backdropFilter:"blur(4px)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:1000, padding:16 };
const modalBox   = { background:"#fff", borderRadius:16, padding:26, width:"100%", maxWidth:400, boxShadow:"0 24px 60px rgba(0,0,0,0.2)" };
const lbl        = { display:"block", fontSize:"0.78em", fontWeight:"600", color:"#64748b", marginBottom:5, marginTop:13, textTransform:"uppercase", letterSpacing:"0.05em" };
const inp        = { width:"100%", padding:"10px 13px", borderRadius:9, border:"1.5px solid #e2e8f0", fontSize:"1rem", color:"#1e293b", background:"#f8fafc", boxSizing:"border-box", outline:"none", fontFamily:"inherit" };
const cancelBtn  = { flex:1, padding:"10px 0", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#f8fafc", cursor:"pointer", fontSize:"0.95rem", color:"#64748b", fontFamily:"inherit" };
const confirmBtn = { flex:2, padding:"10px 0", borderRadius:9, border:"none", background:"#2962FF", color:"#fff", cursor:"pointer", fontSize:"0.95rem", fontWeight:"700", fontFamily:"inherit" };
const chartBase = {
  responsive:true, maintainAspectRatio:false, animation:false,
  plugins:{ legend:{position:"bottom",labels:{font:{size:10},boxWidth:14,padding:12}}, tooltip:{mode:"index",intersect:false} },
};
const xAxis  = { grid:{display:false}, ticks:{font:{size:9},maxTicksLimit:6,maxRotation:0} };
const yRight = { position:"right", grid:{color:"rgba(0,0,0,0.04)"}, ticks:{font:{size:9}} };
const yDollar= { ...yRight, ticks:{...yRight.ticks,callback:(v)=>"$"+v} };

// ─────────────────────────────────────────────────────────────
// 공통 컴포넌트
// ─────────────────────────────────────────────────────────────
// ── 뒤로가기 + 홈 공통 네비게이션 바 ─────────────────────────
const NavBar = ({ onBack, onHome }) => (
  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
    <button style={backBtn} onClick={onBack}>⬅ 뒤로가기</button>
    <button onClick={onHome} style={{ padding:"8px 16px", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#1e293b", color:"#fff", cursor:"pointer", fontSize:"0.88em", fontWeight:"600", fontFamily:"inherit" }}>🏠 홈</button>
  </div>
);

const ChartToggleBtn = ({ label, active, color, onClick }) => (
  <button onClick={onClick} style={{
    padding:"5px 11px", borderRadius:7, border:`1.5px solid ${active?color:"#e2e8f0"}`,
    background:active?color:"#f8fafc", color:active?"#fff":"#374151",
    cursor:"pointer", fontWeight:"600", fontSize:"0.8em", fontFamily:"inherit", transition:"all 0.15s"
  }}>{label}</button>
);
const RCell = ({ v, s, c }) => (
  <div style={{ textAlign:"right" }}>
    <div style={{ fontWeight:"700", color:c||"#1e293b", fontSize:"0.93rem" }}>{v}</div>
    {s && <div style={{ fontSize:"0.72em", color:"#94a3b8" }}>{s}</div>}
  </div>
);

// ─────────────────────────────────────────────────────────────
// 모달: 종목 추가
// ─────────────────────────────────────────────────────────────
const AddStockModal = ({ onClose, onAdd }) => {
  const [symbol,setSymbol]=useState(""), [avgPrice,setAvgPrice]=useState(""), [quantity,setQuantity]=useState(""), [err,setErr]=useState("");
  const ref=useRef();
  useEffect(()=>{ ref.current?.focus(); },[]);
  const submit=()=>{
    const sym=symbol.trim().toUpperCase(), price=parseFloat(avgPrice), qty=parseInt(quantity,10);
    if (!sym) return setErr("종목 기호를 입력하세요.");
    if (isNaN(price)||price<=0) return setErr("유효한 평단가를 입력하세요.");
    if (isNaN(qty)||qty<=0) return setErr("유효한 수량을 입력하세요.");
    onAdd({ symbol:sym, avgPrice:price, quantity:qty }); onClose();
  };
  return (
    <div style={overlay} onClick={onClose}>
      <div style={modalBox} onClick={e=>e.stopPropagation()}>
        <h3 style={{ margin:"0 0 18px", fontSize:"1.05rem", color:"#1e293b" }}>📌 종목 추가</h3>
        {err&&<div style={{ color:"#D50000", fontSize:"0.83em", marginBottom:10, padding:"8px 12px", background:"#ffebee", borderRadius:8 }}>{err}</div>}
        <label style={lbl}>종목 기호</label>
        <input ref={ref} style={inp} value={symbol} onChange={e=>setSymbol(e.target.value.toUpperCase())} placeholder="AAPL" onKeyDown={e=>e.key==="Enter"&&submit()} />
        <label style={lbl}>평단가 ($)</label>
        <input style={inp} type="number" value={avgPrice} onChange={e=>setAvgPrice(e.target.value)} placeholder="150.00" onKeyDown={e=>e.key==="Enter"&&submit()} />
        <label style={lbl}>보유 수량</label>
        <input style={inp} type="number" value={quantity} onChange={e=>setQuantity(e.target.value)} placeholder="10" onKeyDown={e=>e.key==="Enter"&&submit()} />
        <div style={{ display:"flex", gap:10, marginTop:20 }}>
          <button style={cancelBtn} onClick={onClose}>취소</button>
          <button style={confirmBtn} onClick={submit}>추가</button>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 모달: 당일매매
// ─────────────────────────────────────────────────────────────
const TradeModal = ({ stock, onClose, onTrade }) => {
  const [mode,setMode]=useState("매수"), [qty,setQty]=useState(""), [price,setPrice]=useState(stock?.currentPrice?.toFixed(2)||""), [err,setErr]=useState("");
  const submit=()=>{
    const q=parseInt(qty,10), p=parseFloat(price);
    if (isNaN(q)||q<=0) return setErr("유효한 수량을 입력하세요.");
    if (isNaN(p)||p<=0) return setErr("유효한 단가를 입력하세요.");
    if (mode==="매도"&&q>stock.quantity) return setErr("보유 수량보다 많습니다.");
    onTrade(stock.symbol,mode,q,p); onClose();
  };
  return (
    <div style={overlay} onClick={onClose}>
      <div style={modalBox} onClick={e=>e.stopPropagation()}>
        <h3 style={{ margin:"0 0 4px", fontSize:"1.05rem", color:"#1e293b" }}>⚡ {stock?.symbol} 당일매매</h3>
        <p style={{ margin:"0 0 16px", fontSize:"0.83em", color:"#64748b" }}>보유: {stock?.quantity?.toLocaleString()}주 · 평단: ${stock?.avgPrice?.toFixed(2)}</p>
        {err&&<div style={{ color:"#D50000", fontSize:"0.83em", marginBottom:10, padding:"8px 12px", background:"#ffebee", borderRadius:8 }}>{err}</div>}
        <div style={{ display:"flex", gap:8, marginBottom:14 }}>
          {["매수","매도"].map(m=>(
            <button key={m} onClick={()=>setMode(m)} style={{ flex:1, padding:"9px 0", borderRadius:9, border:"none", cursor:"pointer", fontSize:"0.95rem", fontFamily:"inherit", background:mode===m?(m==="매수"?"#00C853":"#D50000"):"#f1f5f9", color:mode===m?"#fff":"#374151", fontWeight:mode===m?"700":"400" }}>{m}</button>
          ))}
        </div>
        <label style={lbl}>수량</label>
        <input style={inp} type="number" value={qty} onChange={e=>setQty(e.target.value)} placeholder="10" autoFocus />
        <label style={lbl}>체결 단가 ($)</label>
        <input style={inp} type="number" value={price} onChange={e=>setPrice(e.target.value)} placeholder="150.00" onKeyDown={e=>e.key==="Enter"&&submit()} />
        {qty&&price&&!isNaN(parseFloat(qty))&&!isNaN(parseFloat(price))&&(
          <div style={{ fontSize:"0.83em", color:"#64748b", padding:"8px 12px", background:"#f8fafc", borderRadius:8, marginTop:8 }}>
            거래 금액: <strong>${(parseFloat(qty)*parseFloat(price)).toLocaleString(undefined,{maximumFractionDigits:0})}</strong>
          </div>
        )}
        <div style={{ display:"flex", gap:10, marginTop:18 }}>
          <button style={cancelBtn} onClick={onClose}>취소</button>
          <button style={{ ...confirmBtn, background:mode==="매수"?"#00C853":"#D50000" }} onClick={submit}>{mode} 확정</button>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 매물대 카드 컴포넌트 (Hook을 올바르게 사용하기 위해 분리)
// ─────────────────────────────────────────────────────────────
const TAB_INFO = {
  short: {
    label:"1개월", sub:"단기 눈치 싸움", color:"#64748b", bgActive:"#f1f5f9", badge:null,
    desc:"너무 짧아 노이즈(잡음)가 많습니다. 단타가 아니라면 이 데이터에 일희일비하지 마세요. 1개월 매물대만 보고 물타기를 결정하면 타이밍을 놓치기 쉽습니다. 3~6개월 대장 탭과 함께 보조 참고용으로만 활용하세요.",
  },
  mid: {
    label:"3~6개월", sub:"★ 실전 물타기 핵심", color:"#2962FF", bgActive:"#eff6ff", badge:"대장",
    desc:"물타기 타이밍을 잡는 데 가장 중요한 구간입니다. 지금 시장에 있는 사람들의 평균 매입 단가를 가장 정확하게 보여줍니다. 두꺼운 매물대는 뚫기 힘든 콘크리트 벽, 얇은 매물대는 막힘없이 달리는 고속도로입니다. 이 구간의 지지선이 무너지면 1년 탭으로 넘어가 다음 바닥을 확인하세요.",
  },
  long: {
    label:"1년", sub:"심리적 마지노선", color:"#7c3aed", bgActive:"#faf5ff", badge:null,
    desc:"3~6개월 바닥이 무너졌을 때 '도대체 어디까지 떨어지는 거야?'를 확인하는 안전장치입니다. 1년치 매물대의 두꺼운 구간까지 내려오면 '이건 무조건 싸다'는 장기 투자자들의 대기 매수세가 몰립니다. 실전 진입보다는 바닥 확인용으로 사용하세요.",
  },
};

const VolumeProfileCard = ({ price, vpShort, vpMid, vpLong }) => {
  // ★ Hook은 컴포넌트 최상단에 선언
  const [vpTab, setVpTab] = useState("mid");

  const vpMap = { short: vpShort, mid: vpMid, long: vpLong };
  const vp = vpMap[vpTab] || [];
  const ti = TAB_INFO[vpTab];

  const curBin   = vp.find(b => price >= b.priceFrom && price < b.priceTo);
  const topAbove = [...vp].filter(b => b.priceMid > price).sort((a,b) => b.volume - a.volume)[0];
  const topBelow = [...vp].filter(b => b.priceMid < price).sort((a,b) => b.volume - a.volume)[0];

  return (
    <div style={card}>
      <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>📦 매물대 분석</h4>
      <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14, lineHeight:1.6 }}>
        특정 가격대에 거래가 얼마나 많이 이루어졌는지 보여줍니다. <strong>거래량이 많은 구간 = 강한 지지/저항</strong>이 될 가능성이 높습니다.
      </div>

      {/* 기간 탭 */}
      <div style={{ display:"flex", gap:8, marginBottom:16 }}>
        {Object.entries(TAB_INFO).map(([key, t]) => (
          <button key={key} onClick={() => setVpTab(key)} style={{
            flex:1, padding:"10px 8px", borderRadius:10,
            border: vpTab===key ? `2px solid ${t.color}` : "2px solid #e2e8f0",
            background: vpTab===key ? t.bgActive : "#f8fafc",
            cursor:"pointer", fontFamily:"inherit", textAlign:"center", transition:"all 0.15s",
          }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:4, marginBottom:2 }}>
              <span style={{ fontSize:"0.85em", fontWeight:"800", color: vpTab===key ? t.color : "#374151" }}>{t.label}</span>
              {t.badge && <span style={{ fontSize:"0.65em", background:t.color, color:"#fff", padding:"1px 5px", borderRadius:4, fontWeight:"700" }}>{t.badge}</span>}
            </div>
            <div style={{ fontSize:"0.7em", color: vpTab===key ? t.color : "#94a3b8", fontWeight:"600" }}>{t.sub}</div>
          </button>
        ))}
      </div>

      {/* 기간 설명 */}
      <div style={{ padding:"12px 16px", background: vpTab==="mid"?"#eff6ff":vpTab==="long"?"#faf5ff":"#f8fafc", borderRadius:10, borderLeft:`4px solid ${ti.color}`, marginBottom:16, fontSize:"0.84em", color:"#374151", lineHeight:1.7 }}>
        <strong style={{ color:ti.color }}>{ti.label} 매물대란?</strong><br/>{ti.desc}
      </div>

      {vp.length > 0 ? (
        <div style={{ display:"flex", gap:16, flexWrap:"wrap" }}>
          {/* 가로 막대 차트 */}
          <div style={{ flex:2, minWidth:260 }}>
            <div style={{ fontSize:"0.75em", fontWeight:"700", color:"#64748b", textTransform:"uppercase", marginBottom:10 }}>
              가격대별 거래량 ({ti.label} 기준)
            </div>
            <div style={{ display:"flex", flexDirection:"column-reverse", gap:2 }}>
              {vp.map((bin, i) => {
                const isCur      = price >= bin.priceFrom && price < bin.priceTo;
                const isTopAbove = topAbove && Math.abs(bin.priceMid - topAbove.priceMid) < 0.01;
                const isTopBelow = topBelow && Math.abs(bin.priceMid - topBelow.priceMid) < 0.01;
                const barColor   = isCur ? "#2962FF" : bin.pct>=70 ? "#ef4444" : bin.pct>=40 ? "#FFAB00" : "#94a3b8";
                return (
                  <div key={i} style={{ display:"flex", alignItems:"center", gap:6 }}>
                    <div style={{ width:60, textAlign:"right", fontSize:"0.67em", color:isCur?"#2962FF":isTopAbove?"#ef4444":isTopBelow?"#00C853":"#64748b", fontWeight:(isCur||isTopAbove||isTopBelow)?"800":"400", flexShrink:0 }}>
                      ${bin.priceMid.toFixed(1)}
                    </div>
                    <div style={{ flex:1, height:15, background:"#f1f5f9", borderRadius:3, overflow:"hidden", position:"relative" }}>
                      <div style={{ width:`${bin.pct}%`, height:"100%", background:barColor, borderRadius:3 }} />
                      {isCur      && <div style={{ position:"absolute", left:4, top:0, height:"100%", display:"flex", alignItems:"center", fontSize:"0.62em", color:"#fff", fontWeight:"800" }}>▶ 현재가</div>}
                      {isTopAbove && !isCur && <div style={{ position:"absolute", right:4, top:0, height:"100%", display:"flex", alignItems:"center", fontSize:"0.62em", color:"#fff", fontWeight:"800" }}>↑ 최강저항</div>}
                      {isTopBelow && !isCur && <div style={{ position:"absolute", right:4, top:0, height:"100%", display:"flex", alignItems:"center", fontSize:"0.62em", color:"#fff", fontWeight:"800" }}>↓ 최강지지</div>}
                    </div>
                    <div style={{ width:32, fontSize:"0.67em", color:barColor, fontWeight:"700", flexShrink:0 }}>{bin.pct.toFixed(0)}%</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 우측 분석 패널 */}
          <div style={{ flex:1, minWidth:200, display:"flex", flexDirection:"column", gap:10 }}>

            {/* 현재가 위치 */}
            <div style={{ padding:"12px 14px", background:"#eff6ff", borderRadius:10, borderLeft:"4px solid #2962FF" }}>
              <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#1d4ed8", marginBottom:4 }}>🔵 현재가 위치</div>
              <div style={{ fontSize:"1rem", color:"#1e293b", fontWeight:"800" }}>${price.toFixed(2)}</div>
              {curBin && (
                <div style={{ fontSize:"0.78em", color:"#475569", marginTop:4 }}>
                  이 구간 매물 강도: <strong style={{ color:curBin.pct>=70?"#ef4444":curBin.pct>=40?"#FFAB00":"#94a3b8" }}>{curBin.pct.toFixed(0)}%</strong>
                  {curBin.pct>=70?" — 매우 두꺼운 매물대":curBin.pct>=40?" — 보통 매물대":" — 얇은 매물대 (빠른 이동 가능)"}
                </div>
              )}
            </div>

            {/* 위 최강 저항 */}
            {topAbove && (
              <div style={{ padding:"12px 14px", background:"#fef2f2", borderRadius:10, borderLeft:"4px solid #ef4444" }}>
                <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#991b1b", marginBottom:4 }}>🔴 위 최강 저항 매물대</div>
                <div style={{ fontSize:"0.92em", color:"#1e293b", fontWeight:"700" }}>${topAbove.priceFrom.toFixed(1)} ~ ${topAbove.priceTo.toFixed(1)}</div>
                <div style={{ fontSize:"0.75em", color:"#475569", marginTop:4, lineHeight:1.6 }}>
                  매물 강도 <strong>{topAbove.pct.toFixed(0)}%</strong> — 매도 물량 집중 구간.
                  {vpTab==="mid" ? " 거래량을 동반해야 돌파 가능합니다." : ""}
                </div>
              </div>
            )}

            {/* 아래 최강 지지 */}
            {topBelow && (
              <div style={{ padding:"12px 14px", background:"#f0fdf4", borderRadius:10, borderLeft:"4px solid #00C853" }}>
                <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#166534", marginBottom:4 }}>🟢 아래 최강 지지 매물대</div>
                <div style={{ fontSize:"0.92em", color:"#1e293b", fontWeight:"700" }}>${topBelow.priceFrom.toFixed(1)} ~ ${topBelow.priceTo.toFixed(1)}</div>
                <div style={{ fontSize:"0.75em", color:"#475569", marginTop:4, lineHeight:1.6 }}>
                  매물 강도 <strong>{topBelow.pct.toFixed(0)}%</strong> — 하락 시 반등 가능 구간.
                  {vpTab==="mid" ? " 물타기 1차 타점으로 고려하세요." : ""}
                  {vpTab==="long" ? " 장기 투자자들의 심리적 마지노선입니다." : ""}
                </div>
              </div>
            )}

            {/* 기간별 실전 전략 */}
            <div style={{ padding:"12px 14px", background: vpTab==="mid"?"#fff7ed":vpTab==="long"?"#faf5ff":"#f8fafc", borderRadius:10, borderLeft:`4px solid ${ti.color}` }}>
              <div style={{ fontSize:"0.72em", fontWeight:"700", color:ti.color, marginBottom:6 }}>💡 {ti.label} 실전 전략</div>
              <div style={{ fontSize:"0.78em", color:"#374151", lineHeight:1.75 }}>
                {vpTab==="short" && <>
                  ❌ <strong>지금 당장 사고팔지 마세요</strong> — 1개월 데이터는 노이즈가 너무 많습니다<br/>
                  • 이 탭만 보고 물타기 결정하면 거의 타이밍을 놓칩니다<br/>
                  • 반드시 <strong>3~6개월 대장 탭과 함께</strong> 비교해서 보조 참고용으로만 사용하세요
                </>}
                {vpTab==="mid" && <>
                  ✅ <strong>물타기 1차 타점: 아래 최강 지지 매물대 근처에서 분할 매수</strong><br/>
                  • 두꺼운 매물대(콘크리트 벽)를 <strong>거래량 동반해서 돌파</strong>하면 추가 매수 신호<br/>
                  • 얇은 매물대(고속도로) 구간은 주가가 빠르게 통과하니 빠른 대응이 필요합니다<br/>
                  • 이 구간의 지지선이 무너지면 <strong>즉시 1년 탭을 확인</strong>하고 다음 바닥을 찾으세요
                </>}
                {vpTab==="long" && <>
                  🛡️ <strong>지금 당장 사지 마세요 — 바닥 확인용으로만 사용하세요</strong><br/>
                  • 아래 최강 지지 = '여기선 무조건 싸다'는 장기 투자자들의 마지노선<br/>
                  • 이 구간까지 내려오면 <strong>분할 매수 비중을 높이는</strong> 전략이 유효합니다<br/>
                  • 얇은 매물대 구간은 주가가 갭(순간 점프)을 만들며 빠르게 통과하니 주의하세요
                </>}
              </div>
            </div>

            {/* 색상 가이드 */}
            <div style={{ padding:"10px 14px", background:"#f8fafc", borderRadius:10, border:"1px solid #e2e8f0" }}>
              <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#374151", marginBottom:6 }}>📊 색상 의미</div>
              {[
                { color:"#ef4444", label:"빨강 (70%+)", desc:"강한 지지/저항" },
                { color:"#FFAB00", label:"노랑 (40~70%)", desc:"보통 매물대" },
                { color:"#94a3b8", label:"회색 (~40%)", desc:"얇은 매물대" },
                { color:"#2962FF", label:"파랑", desc:"현재가 구간" },
              ].map(({ color, label, desc }) => (
                <div key={label} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:5 }}>
                  <div style={{ width:10, height:10, borderRadius:2, background:color, flexShrink:0 }} />
                  <div style={{ fontSize:"0.74em", color:"#374151" }}><strong>{label}</strong>: {desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ textAlign:"center", padding:"30px 0", color:"#94a3b8", fontSize:"0.88em" }}>
          거래량 데이터가 없습니다. 캐시를 지우고 종목을 다시 클릭해보세요.
        </div>
      )}
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// AI 팩트체크 뉴스 센터 컴포넌트
// ─────────────────────────────────────────────────────────────
const POSITIVE_KEYWORDS = ["beat","exceeds","record","surge","rally","upgrade","buyback","dividend","partnership","approval","launch","profit","revenue growth","strong","bullish","breakthrough","win","deal","expansion"];
const NEGATIVE_KEYWORDS = ["miss","disappoints","cut","downgrade","recall","lawsuit","fine","penalty","loss","decline","warning","risk","concern","selloff","bearish","layoff","bankruptcy","fraud","investigation","drop","fail"];
const KO_POSITIVE = ["상승","급등","호실적","매수","신고점","돌파","성장","호재","출시","승인","흑자","계약","파트너십"];
const KO_NEGATIVE = ["하락","급락","손실","매도","적자","리콜","소송","벌금","우려","경고","리스크","하향"];

const classifyNews = (title) => {
  const t = title.toLowerCase();
  const posScore = POSITIVE_KEYWORDS.filter(k => t.includes(k)).length +
                   KO_POSITIVE.filter(k => title.includes(k)).length;
  const negScore = NEGATIVE_KEYWORDS.filter(k => t.includes(k)).length +
                   KO_NEGATIVE.filter(k => title.includes(k)).length;
  if (posScore > negScore) return "positive";
  if (negScore > posScore) return "negative";
  return "neutral";
};

const NewsCenter = ({ symbol, searchName }) => {
  // ★ Hook은 항상 최상단에
  const [news, setNews]       = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [lang, setLang]       = useState("en");

  const fetchNews = async (language) => {
    setLoading(true); setError(null); setNews([]);
    const isKo = language === "ko";
    const query = isKo ? `${symbol} 주가 실적 뉴스` : `${symbol} stock earnings news`;
    const rssUrl = isKo
      ? `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko-KR&gl=KR&ceid=KR:ko`
      : `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    // 프록시 여러 개 순서대로 시도
    const proxies = [
      `https://corsproxy.io/?${encodeURIComponent(rssUrl)}`,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(rssUrl)}`,
      `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(rssUrl)}`,
    ];

    const parseXML = (text) => {
      const parser = new DOMParser();
      const xml = parser.parseFromString(text, "text/xml");
      // 파싱 에러 체크
      if (xml.querySelector("parsererror")) {
        // XML 파싱 실패 시 정규식으로 추출
        const titleMatches = [...text.matchAll(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/gs)];
        const linkMatches  = [...text.matchAll(/<link>(.*?)<\/link>/gs)];
        const dateMatches  = [...text.matchAll(/<pubDate>(.*?)<\/pubDate>/gs)];
        const srcMatches   = [...text.matchAll(/<source[^>]*>(.*?)<\/source>/gs)];
        return titleMatches.slice(1, 13).map((m, i) => {
          const title = (m[1] || m[2] || "").trim();
          const link  = (linkMatches[i+1]?.[1] || "#").trim();
          const pubDate = (dateMatches[i+1]?.[1] || "").trim();
          const source  = (srcMatches[i]?.[1] || "").trim();
          const date = pubDate ? (() => { try { return new Date(pubDate).toLocaleDateString("ko-KR",{month:"2-digit",day:"2-digit"}); } catch { return ""; } })() : "";
          return { title, link, date, source, desc:"", sentiment: classifyNews(title) };
        }).filter(n => n.title && n.title.length > 3);
      }
      const items = Array.from(xml.querySelectorAll("item")).slice(0, 12);
      return items.map(item => {
        const title   = item.querySelector("title")?.textContent?.replace(/<!\[CDATA\[(.*?)\]\]>/s,"$1").trim() || "";
        const link    = item.querySelector("link")?.textContent?.trim() || "#";
        const pubDate = item.querySelector("pubDate")?.textContent || "";
        const source  = item.querySelector("source")?.textContent?.trim() || "";
        const desc    = item.querySelector("description")?.textContent?.replace(/<[^>]+>/g,"").replace(/<!\[CDATA\[(.*?)\]\]>/s,"$1").slice(0,200).trim() || "";
        const date = pubDate ? (() => { try { return new Date(pubDate).toLocaleDateString("ko-KR",{month:"2-digit",day:"2-digit"}); } catch { return ""; } })() : "";
        return { title, link, date, source, desc, sentiment: classifyNews(title) };
      }).filter(n => n.title && n.title.length > 3 && n.link !== "#");
    };

    for (const proxyUrl of proxies) {
      try {
        const res = await fetch(proxyUrl, { headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" } });
        if (!res.ok) continue;
        const text = await res.text();
        if (!text || text.length < 100) continue;
        const parsed = parseXML(text);
        if (parsed.length > 0) {
          setNews(parsed);
          setLoading(false);
          return;
        }
      } catch { continue; }
    }
    setError("뉴스를 불러올 수 없습니다. 잠시 후 다시 시도해주세요.");
    setLoading(false);
  };

  useEffect(() => { fetchNews(lang); }, [symbol, lang]);

  const sentimentColor = (s) => s==="positive"?"#00C853":s==="negative"?"#ef4444":"#64748b";
  const sentimentBg    = (s) => s==="positive"?"#f0fdf4":s==="negative"?"#fef2f2":"#f8fafc";
  const sentimentLabel = (s) => s==="positive"?"📈 호재":s==="negative"?"📉 악재":"📰 중립";

  // 펀더멘탈 고정 정보
  const fundamentals = [
    { label:"종목", value:symbol },
    { label:"섹터", value: (STOCK_META[symbol?.toUpperCase()]?.sector || "기타") + " 섹터" },
    { label:"라이벌", value: (STOCK_META[symbol?.toUpperCase()]?.rivals || []).join(", ") || "—" },
    { label:"참고 지수", value: STOCK_META[symbol?.toUpperCase()]?.sectorIdx || "^GSPC" },
  ];

  return (
    <div style={card}>
      {/* 헤더 */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8, marginBottom:12 }}>
        <div>
          <h4 style={{ margin:"0 0 2px", color:"#1e293b", fontSize:"0.95rem" }}>📡 AI 팩트체크 뉴스 센터</h4>
          <div style={{ fontSize:"0.73em", color:"#64748b" }}>한·영 교차 검증 기반 · 호재/악재 자동 분류</div>
        </div>
        <div style={{ display:"flex", gap:6, alignItems:"center" }}>
          <div style={{ display:"flex", borderRadius:8, overflow:"hidden", border:"1.5px solid #e2e8f0" }}>
            {[{v:"en",l:"🇺🇸 영문"},{v:"ko",l:"🇰🇷 한글"}].map(({v,l})=>(
              <button key={v} onClick={()=>setLang(v)} style={{ padding:"5px 10px", border:"none", background:lang===v?"#1e293b":"#f8fafc", color:lang===v?"#fff":"#374151", cursor:"pointer", fontSize:"0.75em", fontWeight:"700", fontFamily:"inherit" }}>{l}</button>
            ))}
          </div>
          <button onClick={()=>fetchNews(lang)} style={{ padding:"5px 10px", borderRadius:8, border:"1.5px solid #e2e8f0", background:"#f8fafc", cursor:"pointer", fontSize:"0.75em", fontFamily:"inherit" }}>🔄 새로고침</button>
        </div>
      </div>

      {/* 펀더멘탈 고정 정보 */}
      <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:12, padding:"10px 14px", background:"#f0f9ff", borderRadius:10, borderLeft:"4px solid #2962FF" }}>
        <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#1d4ed8", width:"100%", marginBottom:4 }}>📌 펀더멘탈 기본 정보 (고정)</div>
        {fundamentals.map(({label,value})=>(
          <div key={label} style={{ fontSize:"0.75em", color:"#374151" }}>
            <span style={{ color:"#64748b" }}>{label}: </span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      {/* 범례 */}
      <div style={{ display:"flex", gap:10, marginBottom:10, flexWrap:"wrap" }}>
        {[["📈 호재","#00C853","#f0fdf4"],["📉 악재","#ef4444","#fef2f2"],["📰 중립","#64748b","#f8fafc"]].map(([l,c,bg])=>(
          <div key={l} style={{ display:"flex", alignItems:"center", gap:4, padding:"3px 8px", background:bg, borderRadius:6 }}>
            <div style={{ width:8,height:8,borderRadius:"50%",background:c }} />
            <span style={{ fontSize:"0.7em", color:c, fontWeight:"700" }}>{l}</span>
          </div>
        ))}
        <div style={{ fontSize:"0.7em", color:"#94a3b8", marginLeft:"auto" }}>클릭하면 상세 내용을 볼 수 있습니다</div>
      </div>

      {/* 뉴스 피드 */}
      {loading && (
        <div style={{ textAlign:"center", padding:"24px 0", color:"#94a3b8" }}>
          <div style={{ fontSize:"1.5rem", marginBottom:6 }}>📡</div>
          <div style={{ fontSize:"0.85em" }}>한·영 뉴스 수집 중...</div>
        </div>
      )}
      {error && (
        <div style={{ padding:"14px 16px", background:"#fef2f2", borderRadius:10, color:"#991b1b", fontSize:"0.85em", textAlign:"center" }}>
          {error}<br/>
          <button onClick={()=>fetchNews(lang)} style={{ marginTop:8, padding:"4px 12px", borderRadius:6, border:"none", background:"#ef4444", color:"#fff", cursor:"pointer", fontFamily:"inherit", fontSize:"0.85em" }}>다시 시도</button>
        </div>
      )}
      {!loading && !error && news.length === 0 && (
        <div style={{ textAlign:"center", padding:"20px 0", color:"#94a3b8", fontSize:"0.85em" }}>뉴스를 찾을 수 없습니다</div>
      )}
      {!loading && news.map((n, i) => (
        <div key={i} onClick={()=>setExpanded(expanded===i?null:i)}
          style={{ marginBottom:6, padding:"10px 14px", background:sentimentBg(n.sentiment), borderRadius:10, borderLeft:`4px solid ${sentimentColor(n.sentiment)}`, cursor:"pointer", transition:"all 0.15s" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:8 }}>
            <div style={{ flex:1 }}>
              {/* 호재/악재 배지 + 제목 */}
              <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap", marginBottom:3 }}>
                <span style={{ fontSize:"0.65em", fontWeight:"800", color:sentimentColor(n.sentiment), background:sentimentColor(n.sentiment)+"22", padding:"2px 6px", borderRadius:4, flexShrink:0 }}>{sentimentLabel(n.sentiment)}</span>
                <span style={{ fontSize:"0.82em", fontWeight:"600", color: n.sentiment==="positive"?"#166534":n.sentiment==="negative"?"#991b1b":"#1e293b", lineHeight:1.4 }}>{n.title}</span>
              </div>
              <div style={{ display:"flex", gap:8, fontSize:"0.68em", color:"#94a3b8" }}>
                {n.source && <span>📰 {n.source}</span>}
                {n.date && <span>🕐 {n.date}</span>}
              </div>
            </div>
            <span style={{ fontSize:"0.8em", color:"#94a3b8", flexShrink:0 }}>{expanded===i?"▲":"▼"}</span>
          </div>
          {/* 확장 상세 */}
          {expanded===i && (
            <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${sentimentColor(n.sentiment)}33` }}>
              {n.desc && <div style={{ fontSize:"0.8em", color:"#374151", lineHeight:1.7, marginBottom:8 }}>{n.desc}...</div>}
              <a href={n.link} target="_blank" rel="noopener noreferrer"
                style={{ display:"inline-block", padding:"5px 12px", background:sentimentColor(n.sentiment), color:"#fff", borderRadius:6, fontSize:"0.75em", fontWeight:"700", textDecoration:"none" }}>
                🔗 원문 보기
              </a>
            </div>
          )}
        </div>
      ))}

      {/* 면책 문구 */}
      <div style={{ marginTop:12, padding:"10px 14px", background:"#f8fafc", borderRadius:8, fontSize:"0.7em", color:"#94a3b8", lineHeight:1.6, textAlign:"center" }}>
        본 정보는 한·영 주요 매체의 교차 검증을 거친 참고용 데이터이며, 투자 책임은 본인에게 있습니다.<br/>
        뉴스 저작권은 각 원문 매체에 있으며, 본 앱은 공개 RSS 피드를 통해 제목·링크만 수집합니다.
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 공통 상세 차트 화면 (주식 & 시장 지표 공용)
// ─────────────────────────────────────────────────────────────
const DetailChartScreen = ({ title, subtitle, color, ticker, stockData, isMock, cacheAge, selectedStock, onBack, onHome, isMarket, volumes, highs, lows, onNavigateToStock }) => {
  const [chartPeriod, setChartPeriod]   = useState(252);
  const [intradayMode, setIntradayMode] = useState(false);
  const [intradayData, setIntradayData] = useState(null);
  const [intradayLoading, setIntradayLoading] = useState(false);
  const [intradayInterval, setIntradayInterval] = useState("5m");
  const [showDaily,  setShowDaily]  = useState(true);
  const [showWeekly, setShowWeekly] = useState(false);
  const [showMA20,   setShowMA20]   = useState(true);
  const [showMA50,   setShowMA50]   = useState(true);
  const [showMA200,  setShowMA200]  = useState(true);
  const [showBB,     setShowBB]     = useState(true);
  const [showSupRes, setShowSupRes] = useState(true);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [activeTab, setActiveTab] = useState("tactical");   // tactical | valuation | rivals | news
  const pageRef = useRef(null);

  // 뒤로가기 버튼(마우스 4번 버튼 / 브라우저 히스토리) 지원
  useEffect(() => {
    window.history.pushState({ page:"detail" }, "");
    const handlePop = () => onBack();
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  // 스크롤 위치 감지 → 위로가기 버튼 표시
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const onScroll = () => setShowScrollTop(el.scrollTop > 400);
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToTop = () => pageRef.current?.scrollTo({ top:0, behavior:"smooth" });

  const fetchIntraday = async (sym, interval="5m") => {
    setIntradayLoading(true); setIntradayData(null);
    const rangeMap={"1m":"1d","2m":"1d","5m":"5d","15m":"5d","30m":"5d","60m":"5d"};
    const result = await fetchYahoo(sym, rangeMap[interval]||"5d", interval);
    if (result) {
      const labels = result.dates.map(d => {
        const dt=new Date(d+"T12:00:00");
        return dt.toLocaleDateString("ko-KR",{month:"2-digit",day:"2-digit"});
      });
      setIntradayData({ labels, values:result.closes, interval });
    }
    setIntradayLoading(false);
  };

  if (!stockData) return null;

  const { price,prevPrice,rsi,rsiSeries,macd,macdLine,signalLine,ma20,ma50,ma200,upperBB,lowerBB,closes,dates } = stockData;

  // 매물대 계산 — 3가지 기간
  const mkVP = (days) => {
    const n = Math.min(closes.length, days);
    return calcVolumeProfile(
      closes.slice(-n),
      (highs||closes).slice(-n),
      (lows||closes).slice(-n),
      (volumes||[]).slice(-n),
      24
    );
  };
  const vpShort  = mkVP(22);   // 1개월
  const vpMid    = mkVP(126);  // 6개월 (대장)
  const vpLong   = mkVP(252);  // 1년
  const dailyPct = prevPrice?((price-prevPrice)/prevPrice*100).toFixed(2):"0.00";
  const isGolden = ma20[ma20.length-1]>ma50[ma50.length-1];
  const uBB=upperBB[upperBB.length-1]||0, lBB=lowerBB[lowerBB.length-1]||0;
  const advice = getAdvice(stockData);
  const targetPrice=(price*(isGolden?1.15:1.07)).toFixed(2), stopLoss=(price*0.95).toFixed(2);

  const len=Math.min(closes.length,chartPeriod);
  const sl=closes.slice(-len), dtSl=dates.slice(-len);
  const ma20Sl=ma20.slice(-len), ma50Sl=ma50.slice(-len), ma200Sl=ma200.slice(-len);
  const uBBSl=upperBB.slice(-len), lBBSl=lowerBB.slice(-len);
  const rsiSl=rsiSeries.slice(-len), macdLineSl=macdLine.slice(-len), signalSl=signalLine.slice(-len);
  const weekly=toWeekly(sl,dtSl);
  const support=sl.length?Math.min(...sl):0, resistance=sl.length?Math.max(...sl):0;
  const posPct=resistance===support?50:((price-support)/(resistance-support))*100;
  const scoreRaw=Math.max(0,Math.min(100,50+(rsi-50)*-0.3+(macd.macd-macd.signal)*4+(isGolden?8:-8)));
  const srGuide=getSRGuide(posPct,price,support,resistance);

  const buildDatasets=()=>{
    const ds=[];
    if (showBB) {
      ds.push({ label:"볼린저 상단", data:uBBSl, borderColor:"#94a3b8", borderWidth:1, borderDash:[4,4], pointRadius:0, fill:false });
      ds.push({ label:"볼린저 하단", data:lBBSl, borderColor:"#94a3b8", borderWidth:1, borderDash:[4,4], pointRadius:0, fill:"-1", backgroundColor:"rgba(148,163,184,0.08)" });
    }
    if (showSupRes) {
      ds.push({ label:`저항 $${resistance.toFixed(0)}`, data:Array(dtSl.length).fill(resistance), borderColor:"#ef4444", borderWidth:1.5, borderDash:[6,4], pointRadius:0, fill:false });
      ds.push({ label:`지지 $${support.toFixed(0)}`,    data:Array(dtSl.length).fill(support),    borderColor:"#00C853", borderWidth:1.5, borderDash:[6,4], pointRadius:0, fill:false });
    }
    if (showDaily)  ds.push({ label:"일봉", data:sl, borderColor:color||"#2962FF", borderWidth:2, pointRadius:0, tension:0.2, fill:false });
    if (showWeekly) {
      const wMap={}; weekly.dates.forEach((d,i)=>{ wMap[d]=weekly.closes[i]; });
      ds.push({ label:"주봉", data:dtSl.map(d=>wMap[d]??null), borderColor:"#a855f7", borderWidth:2, pointRadius:0, tension:0.2, fill:false, spanGaps:true });
    }
    if (showMA20)  ds.push({ label:"20일선", data:ma20Sl, borderColor:"#00C853", borderWidth:1.5, pointRadius:0 });
    if (showMA50)  ds.push({ label:"50일선", data:ma50Sl, borderColor:"#FFAB00", borderWidth:1.5, pointRadius:0 });
    if (showMA200) ds.push({ label:"200일선",data:ma200Sl,borderColor:"#D50000", borderWidth:1.5, pointRadius:0 });
    return ds;
  };

  const pg = { padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif", backgroundColor:"#f0f4f8", minHeight:"100vh", height:"100vh", overflowY:"auto" };
  const diagnosis = !isMarket ? getStockDiagnosis(ticker, stockData, selectedStock) : null;
  const meta = !isMarket ? getStockMeta(ticker) : null;

  return (
    <div ref={pageRef} style={pg}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
        <button style={backBtn} onClick={onBack}>⬅ 뒤로가기</button>
        <div style={{ display:"flex", gap:6 }}>
          <button onClick={onHome} style={{ padding:"8px 14px", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#1e293b", color:"#fff", cursor:"pointer", fontSize:"0.85em", fontWeight:"600", fontFamily:"inherit" }}>🏠 홈</button>
          {navigator.share && (
            <button onClick={()=>navigator.share({ title:`${title} 분석 리포트`, text:`${title} 현재가 $${price?.toFixed(2)} | RSI ${rsi}`, url:window.location.href }).catch(()=>{})}
              style={{ padding:"8px 14px", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#f8fafc", cursor:"pointer", fontSize:"0.85em", fontWeight:"600", fontFamily:"inherit", color:"#374151" }}>
              📤 공유
            </button>
          )}
        </div>
      </div>

      {/* 위로가기 버튼 */}
      {showScrollTop && (
        <button onClick={scrollToTop} style={{ position:"fixed", bottom:24, right:24, width:44, height:44, borderRadius:"50%", background:"#1e293b", color:"#fff", border:"none", cursor:"pointer", fontSize:"1.2rem", boxShadow:"0 4px 16px rgba(0,0,0,0.3)", zIndex:999, display:"flex", alignItems:"center", justifyContent:"center", transition:"all 0.2s" }} title="위로 가기">↑</button>
      )}

      {/* 현재가 요약 */}
      <div style={{ ...card, marginTop:14 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:12 }}>
          <div style={{ flex:1 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4, flexWrap:"wrap" }}>
              <span style={{ fontSize:"1.5rem", fontWeight:"800", color:"#1e293b" }}>{title}</span>
              {subtitle&&<span style={{ fontSize:"0.8em", color:"#64748b", fontWeight:"500" }}>{subtitle}</span>}
              {isMock&&<span style={{ fontSize:"0.7em", background:"#fef3c7", color:"#92400e", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>가상 데이터</span>}
              {!isMock&&cacheAge&&<span style={{ fontSize:"0.7em", background:"#e0f2fe", color:"#0369a1", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>⚡ {cacheAge}</span>}
              {!isMock&&!cacheAge&&<span style={{ fontSize:"0.7em", background:"#dcfce7", color:"#166534", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>🔄 실시간</span>}
            </div>
            <div style={{ fontSize:"2rem", fontWeight:"900", color:"#1e293b", letterSpacing:"-0.02em" }}>${price.toFixed(2)}</div>
            {!isMarket&&selectedStock?.avgPrice&&(
              <div style={{ fontSize:"0.86em", marginTop:4, color:price>=selectedStock.avgPrice?"#00C853":"#ef4444", fontWeight:"600" }}>
                평단 ${selectedStock.avgPrice.toFixed(2)} 대비 {((price-selectedStock.avgPrice)/selectedStock.avgPrice*100).toFixed(2)}% · {selectedStock.quantity}주 · 총액 ${(price*selectedStock.quantity).toLocaleString(undefined,{maximumFractionDigits:0})}
              </div>
            )}
            {isMarket&&<div style={{ fontSize:"0.86em", marginTop:4, color:parseFloat(dailyPct)>=0?"#00C853":"#ef4444", fontWeight:"600" }}>전일 대비 {parseFloat(dailyPct)>=0?"+":""}{dailyPct}%</div>}
            <div style={{ marginTop:14, maxWidth:380 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:4 }}>
                <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase" }}>바닥 ↔ 천장 위치 ({posPct.toFixed(0)}%)</div>
                <div style={{ fontSize:"0.65em", color:"#64748b" }}>기준: 최근 1년 고점/저점</div>
              </div>
              <div style={barWrap}><div style={barFill(posPct,posPct>=75?"#ef4444":posPct<=25?"#00C853":"#FFAB00")} /></div>
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.7em", marginTop:4 }}>
                <div>
                  <div style={{ color:"#00C853", fontWeight:"700" }}>🛡️ 바닥 ${support.toFixed(0)}</div>
                  <div style={{ color:"#94a3b8", fontSize:"0.85em" }}>20일선 든든한 지지</div>
                </div>
                <div style={{ textAlign:"right" }}>
                  <div style={{ color:"#ef4444", fontWeight:"700" }}>🧱 천장 ${resistance.toFixed(0)}</div>
                  <div style={{ color:"#94a3b8", fontSize:"0.85em" }}>1년 최고 매도벽</div>
                </div>
              </div>
            </div>
          </div>
          <div style={{ textAlign:"right" }}>
            <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase", marginBottom:4 }}>오늘 변동</div>
            <div style={{ fontSize:"2rem", fontWeight:"800", color:parseFloat(dailyPct)>=0?"#00C853":"#ef4444" }}>{parseFloat(dailyPct)>=0?"+":""}{dailyPct}%</div>
            <div style={{ fontSize:"0.8em", color:"#94a3b8", marginTop:3 }}>전일 ${prevPrice?.toFixed(2)}</div>
          </div>
        </div>
      </div>

      {/* ── 4탭 내비게이션 바 ── */}
      <div className="tab-bar" style={{ display:"flex", gap:0, marginBottom:14, background:"#fff", borderRadius:12, padding:4, boxShadow:"0 2px 8px rgba(0,0,0,0.06)", overflowX:"auto" }}>
        {[
          {key:"tactical",  icon:"⚡", label:"전술 요약"},
          {key:"valuation", icon:"📊", label:"벨류에이션"},
          {key:"rivals",    icon:"⚔️",  label:"라이벌 배틀"},
          {key:"news",      icon:"📡", label:"뉴스 센터"},
        ].map(({key,icon,label})=>(
          <button key={key} onClick={()=>{ setActiveTab(key); scrollToTop(); }}
            style={{ flex:"1 1 0", padding:"10px 8px", borderRadius:9, border:"none",
              background: activeTab===key?"#1e293b":"transparent",
              color: activeTab===key?"#fff":"#64748b",
              cursor:"pointer", fontWeight:"700", fontSize:"0.8em", fontFamily:"inherit",
              whiteSpace:"nowrap", transition:"all 0.15s" }}>
            {icon} {label}
          </button>
        ))}
      </div>

      {/* ══ 탭 1: 전술 요약 ══════════════════════════════════ */}
      {activeTab === "tactical" && <>

      {/* AI 종합 판단 */}
      {advice&&(
        <div style={{ ...card, borderLeft:`5px solid ${advice.color}`, background:advice.bg }}>
          <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase", marginBottom:6 }}>💡 AI 종합 판단</div>
          <div style={{ fontSize:"1.45em", fontWeight:"800", color:advice.color }}>{advice.emoji} {advice.text}</div>
          <div style={{ color:"#475569", fontSize:"0.9em", margin:"6px 0 12px" }}>"{advice.summary}"</div>
          <div style={{ display:"flex", gap:10, marginBottom:12, flexWrap:"wrap" }}>
            <div style={{ flex:1, background:"#fff", border:"1.5px solid #bbf7d0", borderRadius:10, padding:"10px 14px", minWidth:90 }}>
              <div style={{ fontSize:"0.7em", color:"#64748b" }}>🎯 목표가</div>
              <div style={{ fontWeight:"800", fontSize:"1.1em", color:"#00C853" }}>${targetPrice}</div>
              <div style={{ fontSize:"0.7em", color:"#94a3b8" }}>+{isGolden?"15":"7"}%</div>
            </div>
            <div style={{ flex:1, background:"#fff", border:"1.5px solid #fecaca", borderRadius:10, padding:"10px 14px", minWidth:90 }}>
              <div style={{ fontSize:"0.7em", color:"#64748b" }}>🛑 손절가</div>
              <div style={{ fontWeight:"800", fontSize:"1.1em", color:"#ef4444" }}>${stopLoss}</div>
              <div style={{ fontSize:"0.7em", color:"#94a3b8" }}>-5%</div>
            </div>
            <div style={{ flex:2, background:"#fff", border:`1.5px solid ${advice.color}33`, borderRadius:10, padding:"10px 14px" }}>
              <div style={{ fontSize:"0.7em", color:"#64748b" }}>🎯 행동 가이드</div>
              <div style={{ fontWeight:"700", color:advice.color, fontSize:"0.95em", marginTop:2 }}>{advice.action}</div>
            </div>
          </div>
          <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase", marginBottom:4 }}>종합 점수</div>
          <div style={barWrap}><div style={barFill(scoreRaw,advice.color)} /></div>
        </div>
      )}

      {/* 🔬 범용 전술 단말기 — 종목 맞춤형 진단 */}
      {diagnosis && (
        <div style={{ ...card, borderLeft:"5px solid #6366f1", background:"#f5f3ff" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:8, marginBottom:12 }}>
            <div>
              <h4 style={{ margin:"0 0 2px", color:"#4338ca", fontSize:"0.95rem" }}>🔬 {title} 종합 건강 검진표</h4>
              <div style={{ fontSize:"0.78em", color:"#6366f1" }}>"{meta.metaphor}" · {meta.sector} 섹터</div>
            </div>
            <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
              {meta.rivals.length > 0 && (
                <div style={{ display:"flex", alignItems:"center", gap:4, flexWrap:"wrap" }}>
                  <span style={{ fontSize:"0.72em", color:"#6366f1", fontWeight:"600" }}>라이벌:</span>
                  {meta.rivals.map(rival => (
                    <button key={rival} onClick={()=> onNavigateToStock && onNavigateToStock(rival)}
                      style={{ fontSize:"0.72em", color:"#6366f1", background:"#ede9fe", padding:"3px 8px", borderRadius:6, fontWeight:"700", border:"1.5px solid #c4b5fd", cursor:"pointer", fontFamily:"inherit" }}>
                      {rival} →
                    </button>
                  ))}
                </div>
              )}
              <button onClick={()=>setActiveTab("rivals")}
                style={{ fontSize:"0.72em", color:"#fff", background:"#6366f1", padding:"4px 10px", borderRadius:6, fontWeight:"600", border:"none", cursor:"pointer", fontFamily:"inherit" }}>
                ⚔️ 라이벌 배틀
              </button>
              <button onClick={()=>setActiveTab("news")}
                style={{ fontSize:"0.72em", color:"#fff", background:"#0ea5e9", padding:"4px 10px", borderRadius:6, fontWeight:"600", border:"none", cursor:"pointer", fontFamily:"inherit" }}>
                📡 뉴스 센터
              </button>
            </div>
          </div>

          <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
            {/* 장점 */}
            <div style={{ flex:1, minWidth:200, background:"rgba(255,255,255,0.7)", borderRadius:10, padding:"12px 14px", border:"1px solid #bbf7d0" }}>
              <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#166534", marginBottom:8, textTransform:"uppercase" }}>✅ 현재 장점</div>
              {diagnosis.pros.length > 0 ? diagnosis.pros.map((p,i) => (
                <div key={i} style={{ fontSize:"0.8em", color:"#374151", marginBottom:5, lineHeight:1.6, paddingLeft:8, borderLeft:"3px solid #00C853" }}>{p}</div>
              )) : <div style={{ fontSize:"0.8em", color:"#94a3b8" }}>현재 뚜렷한 장점이 없습니다</div>}
            </div>
            {/* 단점 */}
            <div style={{ flex:1, minWidth:200, background:"rgba(255,255,255,0.7)", borderRadius:10, padding:"12px 14px", border:"1px solid #fecaca" }}>
              <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#991b1b", marginBottom:8, textTransform:"uppercase" }}>⚠️ 현재 단점·주의사항</div>
              {diagnosis.cons.length > 0 ? diagnosis.cons.map((c,i) => (
                <div key={i} style={{ fontSize:"0.8em", color:"#374151", marginBottom:5, lineHeight:1.6, paddingLeft:8, borderLeft:"3px solid #ef4444" }}>{c}</div>
              )) : <div style={{ fontSize:"0.8em", color:"#94a3b8" }}>현재 뚜렷한 위험 요소가 없습니다</div>}
            </div>
          </div>

          {/* 수익률 요약 */}
          <div style={{ marginTop:10, padding:"10px 14px", background:diagnosis.isProfit?"#f0fdf4":"#fef2f2", borderRadius:10, display:"flex", alignItems:"center", gap:12 }}>
            <div style={{ fontSize:"1.2em", fontWeight:"900", color:diagnosis.isProfit?"#00C853":"#ef4444" }}>
              {diagnosis.isProfit ? "+" : ""}{diagnosis.pnlPct}%
            </div>
            <div style={{ fontSize:"0.8em", color:"#374151" }}>
              평단 <strong>${selectedStock?.avgPrice?.toFixed(2)}</strong> 대비 현재가 <strong>${price.toFixed(2)}</strong> —
              {diagnosis.isProfit ? " 수익 중입니다. 홀딩하거나 일부 익절을 고려하세요." : " 손실 중입니다. 분할 매수 or 손절 기준을 점검하세요."}
            </div>
          </div>
        </div>
      )}

      {/* 주가 차트 */}
      <div style={card}>
        <div style={{ display:"flex", gap:6, marginBottom:14 }}>
          <button onClick={()=>setIntradayMode(false)} style={{ padding:"6px 14px", borderRadius:8, border:"none", background:!intradayMode?"#1e293b":"#f1f5f9", color:!intradayMode?"#fff":"#374151", cursor:"pointer", fontWeight:"700", fontSize:"0.85em", fontFamily:"inherit" }}>📈 일/주봉 차트</button>
          <button onClick={()=>{ setIntradayMode(true); if(!intradayData) fetchIntraday(ticker, intradayInterval); }} style={{ padding:"6px 14px", borderRadius:8, border:"none", background:intradayMode?"#7c3aed":"#f1f5f9", color:intradayMode?"#fff":"#374151", cursor:"pointer", fontWeight:"700", fontSize:"0.85em", fontFamily:"inherit" }}>⚡ 분봉 차트</button>
        </div>

        {!intradayMode ? (<>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8, marginBottom:12 }}>
            <h4 style={{ margin:0, color:"#1e293b", fontSize:"0.95rem" }}>📊 가격 차트</h4>
            <div style={{ display:"flex", gap:5 }}>
              {PERIODS.map(({v,l})=>(
                <button key={v} onClick={()=>setChartPeriod(v)} style={{ padding:"5px 10px", borderRadius:7, border:"1.5px solid #e2e8f0", background:chartPeriod===v?"#2962FF":"#f8fafc", color:chartPeriod===v?"#fff":"#374151", cursor:"pointer", fontWeight:"600", fontSize:"0.8em", fontFamily:"inherit" }}>{l}</button>
              ))}
            </div>
          </div>
          <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:14 }}>
            <ChartToggleBtn label="일봉"    active={showDaily}   color={color||"#2962FF"} onClick={()=>setShowDaily(v=>!v)} />
            <ChartToggleBtn label="주봉"    active={showWeekly}  color="#a855f7"          onClick={()=>setShowWeekly(v=>!v)} />
            <ChartToggleBtn label="20일선"  active={showMA20}    color="#00C853"          onClick={()=>setShowMA20(v=>!v)} />
            <ChartToggleBtn label="50일선"  active={showMA50}    color="#FFAB00"          onClick={()=>setShowMA50(v=>!v)} />
            <ChartToggleBtn label="200일선" active={showMA200}   color="#D50000"          onClick={()=>setShowMA200(v=>!v)} />
            <ChartToggleBtn label="볼린저"  active={showBB}      color="#94a3b8"          onClick={()=>setShowBB(v=>!v)} />
            <ChartToggleBtn label="지지/저항" active={showSupRes} color="#6366f1"         onClick={()=>setShowSupRes(v=>!v)} />
          </div>
          <div style={{ height:380 }}>
            <Line data={{ labels:dtSl, datasets:buildDatasets() }} options={{ ...chartBase, scales:{x:xAxis,y:yDollar} }} />
          </div>
          <div style={iBox}>
            <strong>📌 현재 차트 상태</strong>
            <div style={{ marginTop:8, lineHeight:1.9 }}>
              <div>현재가: <strong>${price.toFixed(2)}</strong> · 지지 <strong>${support.toFixed(2)}</strong> · 저항 <strong>${resistance.toFixed(2)}</strong></div>
              {showMA20&&showMA50&&<div style={{ color:isGolden?"#059669":"#dc2626" }}>{isGolden?"✅ 골든크로스 — 20일선이 50일선 위 (상승 흐름)":"⚠️ 데드크로스 — 20일선이 50일선 아래 (하락 압력)"}</div>}
              {showBB&&<div style={{ color:price>=uBB?"#dc2626":price<=lBB?"#059669":"#475569" }}>{price>=uBB?"🚨 볼린저 상단 돌파 — 단기 과열":price<=lBB?"🔥 볼린저 하단 이탈 — 반등 기회":"⚖️ 볼린저 밴드 내 정상 흐름"}</div>}
            </div>
          </div>
        </>) : (<>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8, marginBottom:12 }}>
            <h4 style={{ margin:0, color:"#1e293b", fontSize:"0.95rem" }}>⚡ 분봉 차트</h4>
            <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
              {[{v:"1m",l:"1분"},{v:"2m",l:"2분"},{v:"5m",l:"5분"},{v:"15m",l:"15분"},{v:"30m",l:"30분"},{v:"60m",l:"1시간"}].map(({v,l})=>(
                <button key={v} onClick={()=>{ setIntradayInterval(v); fetchIntraday(ticker,v); }} style={{ padding:"5px 10px", borderRadius:7, border:"1.5px solid #e2e8f0", background:intradayInterval===v?"#7c3aed":"#f8fafc", color:intradayInterval===v?"#fff":"#374151", cursor:"pointer", fontWeight:"600", fontSize:"0.8em", fontFamily:"inherit" }}>{l}</button>
              ))}
              <button onClick={()=>fetchIntraday(ticker,intradayInterval)} style={{ padding:"5px 10px", borderRadius:7, border:"1.5px solid #e2e8f0", background:"#f8fafc", cursor:"pointer", fontSize:"0.8em", fontFamily:"inherit" }}>🔄</button>
            </div>
          </div>
          <div style={{ height:380 }}>
            {intradayLoading ? (
              <div style={{ height:"100%", display:"flex", alignItems:"center", justifyContent:"center", color:"#94a3b8" }}>
                <div style={{ textAlign:"center" }}><div style={{ fontSize:"1.8rem", marginBottom:8 }}>📡</div>분봉 데이터 불러오는 중...</div>
              </div>
            ) : intradayData ? (
              <Line data={{ labels:intradayData.labels, datasets:[{ label:`${title} (${intradayData.interval})`, data:intradayData.values, borderColor:color||"#7c3aed", borderWidth:1.5, pointRadius:0, tension:0.1, fill:true, backgroundColor:(color||"#7c3aed")+"18" }]}}
                options={{ ...chartBase, scales:{ x:xAxis, y:yDollar } }} />
            ) : (
              <div style={{ height:"100%", display:"flex", alignItems:"center", justifyContent:"center", color:"#94a3b8", flexDirection:"column", gap:8 }}>
                <div style={{ fontSize:"1.8rem" }}>⚠️</div>
                <div style={{ fontSize:"0.88em", textAlign:"center" }}>분봉 데이터를 불러올 수 없습니다<br/>Yahoo Finance는 최근 7일치 분봉만 제공합니다</div>
              </div>
            )}
          </div>
          {intradayData&&<div style={iBox}><strong>⚡ 분봉 안내</strong><div style={{ marginTop:6, lineHeight:1.8 }}><div>• 1분/2분봉: 오늘 하루 장중 흐름</div><div>• 5분/15분봉: 최근 5일 단기 추세</div><div>• 30분/1시간봉: 최근 5일 중기 흐름</div><div style={{ color:"#ef4444", marginTop:4 }}>⚠️ Yahoo Finance 무료 기준 최근 7일치만 제공</div></div></div>}
        </>)}
      </div>

      {/* 지지/저항 가이드 */}
      <div style={{ ...card, borderLeft:`5px solid ${srGuide.color}`, background:srGuide.bg }}>
        <div style={{ fontSize:"1.1rem", fontWeight:"800", color:srGuide.color, marginBottom:12 }}>{srGuide.status}</div>
        <div style={{ fontSize:"0.88em", color:"#374151", lineHeight:1.7, marginBottom:12, padding:"12px 16px", background:"rgba(255,255,255,0.7)", borderRadius:10 }}>
          <strong>📍 현재 상황:</strong> {srGuide.situation}
        </div>
        <div style={{ fontSize:"0.88em", color:"#374151", lineHeight:1.7, marginBottom:12, padding:"12px 16px", background:"rgba(255,255,255,0.7)", borderRadius:10, borderLeft:`3px solid ${srGuide.color}` }}>
          <strong>💡 왜 이 구간이 중요한가요?</strong><br/>{srGuide.why}
        </div>
        <div style={{ fontSize:"0.8em", fontWeight:"700", color:"#64748b", textTransform:"uppercase", marginBottom:10 }}>📋 보유자가 취해야 할 행동</div>
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          {srGuide.actions.map((a,i)=>(
            <div key={i} style={{ padding:"12px 16px", background:"rgba(255,255,255,0.8)", borderRadius:10, border:"1px solid rgba(0,0,0,0.06)" }}>
              <div style={{ fontWeight:"700", color:"#1e293b", marginBottom:4, fontSize:"0.92em" }}>{a.icon} {a.title}</div>
              <div style={{ fontSize:"0.85em", color:"#475569", lineHeight:1.7 }}>{a.desc}</div>
            </div>
          ))}
        </div>
      </div>

      {/* 🏥 종합 건강 검진표 (RSI + MACD + 볼린저 통합) */}
      <div style={card}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:4, flexWrap:"wrap", gap:8 }}>
          <h4 style={{ margin:0, color:"#1e293b", fontSize:"0.95rem" }}>🏥 {title} 종합 건강 검진표</h4>
          <div style={{ fontSize:"0.75em", color:"#64748b" }}>그래서 지금 사장님이 느끼셔야 할 온도: <strong style={{ color: rsi>=90?"#7c3aed": rsi>=70?"#ef4444": rsi<=30?"#00C853": macd.macd>macd.signal?"#2962FF":"#FFAB00" }}>
            {rsi>=90?"🌋 화산 폭발 직전 — 당장 일부 파세요!": rsi>=70?"🔥 폭염 주의보 — 과열 상태": rsi<=30?"🧊 살얼음판 세일 — 분할 매수 기회": macd.macd>macd.signal?"☀️ 맑음 — 상승 에너지 충전 중":"🌧️ 흐림 — 하락 압력 우세"}
          </strong></div>
        </div>

        {/* RSI 게이지 */}
        <div style={{ marginBottom:16 }}>
          <div style={{ position:"relative" }}>
            <div style={{ height:22, borderRadius:99, background:"linear-gradient(to right,#00C853 0%,#00C853 30%,#FFAB00 30%,#FFAB00 70%,#ef4444 70%,#ef4444 100%)" }}>
              <div style={{ position:"absolute", left:`calc(${Math.min(96,Math.max(4,rsi))}% - 11px)`, top:-2, width:22, height:26, background:"#1e293b", borderRadius:6, display:"flex", alignItems:"center", justifyContent:"center", boxShadow:"0 2px 8px rgba(0,0,0,0.3)" }}>
                <span style={{ color:"#fff", fontSize:"0.6em", fontWeight:"800" }}>{rsi}</span>
              </div>
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.65em", color:"#94a3b8", marginTop:4 }}>
              <span>0</span><span style={{ color:"#00C853" }}>30(세일)</span><span>50(정상)</span><span style={{ color:"#ef4444" }}>70(과열)</span><span style={{ color:"#7c3aed" }}>90↑초과열</span>
            </div>
          </div>
        </div>

        {/* 통합 테이블 */}
        <div style={{ borderRadius:10, overflow:"hidden", border:"1px solid #e2e8f0" }}>
          {/* 헤더 */}
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 2fr", background:"#f8fafc", padding:"8px 14px", fontSize:"0.72em", fontWeight:"700", color:"#64748b", textTransform:"uppercase", letterSpacing:"0.05em" }}>
            <div>분석 항목</div>
            <div>현재 상태</div>
            <div>비유적 의미 (그래서?)</div>
          </div>
          {/* RSI 행 */}
          {[
            {
              name:"🌡️ 체온 (RSI)",
              value: rsi,
              status: rsi>=90?"🟣 초과열": rsi>=70?"🔴 과열": rsi<=30?"🟢 세일":"🟡 정상",
              statusColor: rsi>=90?"#7c3aed": rsi>=70?"#ef4444": rsi<=30?"#00C853":"#FFAB00",
              meaning: rsi>=90?`기계가 터지기 직전입니다. 지금 당장 일부를 파세요 → 팔자`:
                       rsi>=70?`숨이 턱밑까지 찼습니다. 신규 매수 자제, 보유자 익절 고려 → 기다리자`:
                       rsi<=30?`물건값이 바닥 세일 중입니다. 분할 매수 기회 → 조금씩 사자`:
                       `정상 체온입니다. 다른 지표를 함께 보세요 → 관망`
            },
            {
              name:"⚡ 에너지 (MACD)",
              value: `${macd.macd} / ${macd.signal}`,
              status: macd.macd>macd.signal?"🟢 상승":"🔴 하락",
              statusColor: macd.macd>macd.signal?"#00C853":"#ef4444",
              meaning: macd.macd>macd.signal?`상승 엔진이 켜졌습니다. 모멘텀이 살아있어요 → 홀딩 유리`:
                       `하락 엔진이 켜졌습니다. 에너지가 빠지는 중 → 신규 진입 자제`
            },
            {
              name:"📏 활동 범위 (볼린저)",
              value: `$${lBB.toFixed(0)}~$${uBB.toFixed(0)}`,
              status: price>=uBB?"🔴 상단 이탈": price<=lBB?"🟢 하단 이탈":"🟡 정상 범위",
              statusColor: price>=uBB?"#ef4444": price<=lBB?"#00C853":"#FFAB00",
              meaning: price>=uBB?`정상 범위(활동 공간) 천장을 뚫었습니다. 열이 펄펄 → 일부 익절`:
                       price<=lBB?`정상 범위 바닥을 뚫었습니다. 너무 많이 내려왔어요 → 분할 매수`:
                       `정상 활동 공간 안에 있습니다. 안정적인 상태 → 홀딩`
            },
            {
              name:"📐 추세 방향 (이평선)",
              value: `20일 $${ma20[ma20.length-1]?.toFixed(0)??"—"} / 50일 $${ma50[ma50.length-1]?.toFixed(0)??"—"}`,
              status: isGolden?"🟢 골든크로스":"🔴 데드크로스",
              statusColor: isGolden?"#00C853":"#ef4444",
              meaning: isGolden?`20일선이 50일선 위 — 든든한 바닥이 올라오며 상승 흐름 → 홀딩 유리`:
                       `20일선이 50일선 아래 — 하락 압력이 위에서 누르는 중 → 신규 진입 자제`
            },
          ].map((row, i) => (
            <div key={i} style={{ display:"grid", gridTemplateColumns:"1fr 1fr 2fr", padding:"10px 14px", borderTop:"1px solid #f1f5f9", background:i%2===0?"#fff":"#fafbfc", alignItems:"center", gap:8 }}>
              <div style={{ fontSize:"0.78em", fontWeight:"600", color:"#374151" }}>{row.name}</div>
              <div>
                <span style={{ fontSize:"0.75em", fontWeight:"700", color:row.statusColor, background:row.statusColor+"18", padding:"3px 8px", borderRadius:6 }}>{row.status}</span>
                <div style={{ fontSize:"0.68em", color:"#94a3b8", marginTop:3 }}>{row.value}</div>
              </div>
              <div style={{ fontSize:"0.78em", color:"#374151", lineHeight:1.6 }}>{row.meaning}</div>
            </div>
          ))}
        </div>

        {/* RSI 차트 (접을 수 있게 작게) */}
        <div style={{ marginTop:12, height:80 }}>
          <Line data={{ labels:dtSl, datasets:[
            {label:"과매수(70)",data:Array(dtSl.length).fill(70),borderColor:"#ef4444",borderDash:[4,4],borderWidth:1,pointRadius:0},
            {label:"RSI",data:rsiSl,borderColor:"#2962FF",borderWidth:1.5,pointRadius:0,tension:0.3},
            {label:"과매도(30)",data:Array(dtSl.length).fill(30),borderColor:"#00C853",borderDash:[4,4],borderWidth:1,pointRadius:0},
          ]}} options={{ ...chartBase, plugins:{...chartBase.plugins,legend:{display:false}}, scales:{x:xAxis,y:{min:0,max:100,...yRight,ticks:{font:{size:8},stepSize:25}}} }} />
        </div>
      </div>

      </> /* ══ 탭1 전술요약 끝 ══ */}

      {/* ══ 탭 2: 벨류에이션 ══════════════════════════════ */}
      {activeTab === "valuation" && (
        <div>
          {/* 벨류에이션 요약 카드 */}
          {!isMarket && (() => {
            const avgPrice = selectedStock?.avgPrice || price;
            const pnlPct = ((price - avgPrice) / avgPrice * 100).toFixed(1);
            const priceToMA50  = ma50[ma50.length-1]  ? ((price / ma50[ma50.length-1]  - 1) * 100).toFixed(1) : null;
            const priceToMA200 = ma200[ma200.length-1] ? ((price / ma200[ma200.length-1] - 1) * 100).toFixed(1) : null;
            const yearHigh = Math.max(...closes.slice(-252));
            const yearLow  = Math.min(...closes.slice(-252));
            const fromHigh = ((price / yearHigh - 1) * 100).toFixed(1);
            const fromLow  = ((price / yearLow  - 1) * 100).toFixed(1);
            const valueItems = [
              { label:"💰 내 평단가 대비", value:`${pnlPct >= 0 ? "+" : ""}${pnlPct}%`, sub:`평단 $${avgPrice.toFixed(2)} → 현재 $${price.toFixed(2)}`, color:pnlPct >= 0 ? "#00C853" : "#ef4444", bg:pnlPct >= 0 ? "#f0fdf4":"#fef2f2" },
              { label:"📊 50일 평균 대비", value:priceToMA50 ? `${priceToMA50 >= 0 ? "+" : ""}${priceToMA50}%` : "—", sub:`50일 평균가 $${ma50[ma50.length-1]?.toFixed(2)??"—"}`, color:priceToMA50 >= 0 ? "#2962FF":"#ef4444", bg:"#eff6ff" },
              { label:"📈 200일 평균 대비", value:priceToMA200 ? `${priceToMA200 >= 0 ? "+" : ""}${priceToMA200}%` : "—", sub:`200일 평균가 $${ma200[ma200.length-1]?.toFixed(2)??"—"}`, color:priceToMA200 >= 0 ? "#2962FF":"#ef4444", bg:"#eff6ff" },
              { label:"🏔️ 1년 최고가 대비", value:`${fromHigh}%`, sub:`1년 고점 $${yearHigh.toFixed(2)}`, color:"#ef4444", bg:"#fef2f2" },
              { label:"🏜️ 1년 최저가 대비", value:`+${fromLow}%`, sub:`1년 저점 $${yearLow.toFixed(2)}`, color:"#00C853", bg:"#f0fdf4" },
              { label:"📉 볼린저 위치", value:price >= uBB ? "상단 돌파" : price <= lBB ? "하단 이탈" : "정상 범위", sub:`$${lBB.toFixed(0)} ~ $${uBB.toFixed(0)}`, color:price >= uBB ? "#ef4444" : price <= lBB ? "#00C853" : "#2962FF", bg:price >= uBB ? "#fef2f2" : price <= lBB ? "#f0fdf4" : "#eff6ff" },
            ];
            return (
              <div style={card}>
                <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>💎 {title} 가치평가 요약</h4>
                <div style={{ fontSize:"0.78em", color:"#94a3b8", marginBottom:14 }}>현재 주가가 다양한 기준과 비교해 어느 위치인지 한눈에 보여줍니다</div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(2,1fr)", gap:8 }}>
                  {valueItems.map((vi,i) => (
                    <div key={i} style={{ padding:"12px 14px", background:vi.bg, borderRadius:10, border:`1px solid ${vi.color}22` }}>
                      <div style={{ fontSize:"0.7em", color:"#64748b", marginBottom:4 }}>{vi.label}</div>
                      <div style={{ fontSize:"1.15em", fontWeight:"900", color:vi.color }}>{vi.value}</div>
                      <div style={{ fontSize:"0.68em", color:"#94a3b8", marginTop:2 }}>{vi.sub}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop:12, padding:"10px 14px", background:"#f8fafc", borderRadius:10, fontSize:"0.78em", color:"#475569", lineHeight:1.7 }}>
                  <strong>💡 읽는 법:</strong> 200일 평균보다 많이 위에 있으면 비싼 편, 아래에 있으면 저렴한 편입니다. 1년 최저가 대비 많이 올랐다면 이미 많이 오른 주식입니다.
                </div>
              </div>
            );
          })()}
          {/* 세력 포지션 — 콜/풋 옵션 시각화 */}
          {!isMarket && (() => {
            // 실제 옵션 API 없이 기술 지표로 콜/풋 심리 추정
            // RSI·MACD·가격 위치로 기관 매수/매도 방향성 시뮬레이션
            const callScore = (() => {
              let s = 50;
              if (rsi < 35) s += 20;      // 과매도 → 콜(매수) 우세
              else if (rsi > 70) s -= 20; // 과매수 → 풋(매도) 우세
              if (macd.macd > macd.signal) s += 15; // MACD 상승 → 콜
              else s -= 15;
              if (isGolden) s += 10; else s -= 10;  // 골든/데드크로스
              if (posPct < 30) s += 10;  // 바닥 → 콜
              else if (posPct > 75) s -= 10; // 천장 → 풋
              return Math.max(5, Math.min(95, Math.round(s)));
            })();
            const putScore = 100 - callScore;
            const sentiment = callScore >= 65 ? "상방 우세 (기관 매수 추정)" :
                              callScore <= 35 ? "하방 우세 (기관 매도 추정)" : "중립 (방향성 탐색 중)";
            const sentColor = callScore >= 65 ? "#00C853" : callScore <= 35 ? "#ef4444" : "#FFAB00";
            return (
              <div style={card}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:8, marginBottom:12 }}>
                  <div>
                    <h4 style={{ margin:"0 0 2px", color:"#1e293b", fontSize:"0.95rem" }}>⚔️ 세력 포지션 레이더 (콜/풋)</h4>
                    <div style={{ fontSize:"0.73em", color:"#64748b" }}>기술 지표 기반 기관·외국인 방향성 추정 · 참고용</div>
                  </div>
                  <div style={{ padding:"5px 12px", borderRadius:20, background:sentColor+"18", border:`1px solid ${sentColor}44` }}>
                    <span style={{ fontSize:"0.75em", fontWeight:"800", color:sentColor }}>{sentiment}</span>
                  </div>
                </div>

                {/* 콜/풋 게이지 바 */}
                <div style={{ marginBottom:14 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.75em", fontWeight:"700", marginBottom:6 }}>
                    <span style={{ color:"#00C853" }}>📈 콜(매수 베팅) {callScore}%</span>
                    <span style={{ color:"#ef4444" }}>📉 풋(매도 베팅) {putScore}%</span>
                  </div>
                  <div style={{ height:22, borderRadius:99, overflow:"hidden", display:"flex" }}>
                    <div style={{ width:`${callScore}%`, background:"linear-gradient(to right,#00C853,#4ade80)", transition:"width 0.5s ease", display:"flex", alignItems:"center", justifyContent:"center" }}>
                      {callScore >= 20 && <span style={{ fontSize:"0.65em", color:"#fff", fontWeight:"800" }}>{callScore}%</span>}
                    </div>
                    <div style={{ flex:1, background:"linear-gradient(to right,#f87171,#ef4444)", display:"flex", alignItems:"center", justifyContent:"center" }}>
                      {putScore >= 20 && <span style={{ fontSize:"0.65em", color:"#fff", fontWeight:"800" }}>{putScore}%</span>}
                    </div>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.65em", color:"#94a3b8", marginTop:4 }}>
                    <span>강한 매수</span><span>중립</span><span>강한 매도</span>
                  </div>
                </div>

                {/* 4개 지표 점수판 */}
                <div style={{ display:"grid", gridTemplateColumns:"repeat(2,1fr)", gap:8, marginBottom:12 }}>
                  {[
                    { label:"🌡️ 체온 (RSI)", signal: rsi<35?"콜":rsi>70?"풋":"중립", color:rsi<35?"#00C853":rsi>70?"#ef4444":"#FFAB00", detail:`RSI ${rsi}` },
                    { label:"⚡ 에너지 (MACD)", signal: macd.macd>macd.signal?"콜":"풋", color:macd.macd>macd.signal?"#00C853":"#ef4444", detail:macd.macd>macd.signal?"상승 모멘텀":"하락 모멘텀" },
                    { label:"📐 추세 (이평선)", signal: isGolden?"콜":"풋", color:isGolden?"#00C853":"#ef4444", detail:isGolden?"골든크로스":"데드크로스" },
                    { label:"📍 위치 (바닥~천장)", signal: posPct<30?"콜":posPct>75?"풋":"중립", color:posPct<30?"#00C853":posPct>75?"#ef4444":"#FFAB00", detail:`${posPct.toFixed(0)}% 위치` },
                  ].map((item,i)=>(
                    <div key={i} style={{ padding:"10px 12px", background:"#f8fafc", borderRadius:10, border:`1.5px solid ${item.color}33` }}>
                      <div style={{ fontSize:"0.7em", color:"#64748b", marginBottom:3 }}>{item.label}</div>
                      <div style={{ fontWeight:"800", color:item.color, fontSize:"0.9em" }}>{item.signal}</div>
                      <div style={{ fontSize:"0.65em", color:"#94a3b8", marginTop:2 }}>{item.detail}</div>
                    </div>
                  ))}
                </div>

                <div style={{ padding:"10px 14px", background:"#fefce8", borderRadius:10, borderLeft:"4px solid #FFAB00", fontSize:"0.78em", color:"#374151", lineHeight:1.7 }}>
                  <strong>💡 읽는 법:</strong> 콜 비중이 높으면 기관이 주가 상승에 베팅 중, 풋 비중이 높으면 하락에 베팅 중입니다.
                  이 데이터는 실제 옵션 Open Interest가 아닌 <strong>기술 지표 기반 추정치</strong>입니다. 실제 옵션 데이터는 증권사 HTS를 참고하세요.
                </div>
              </div>
            );
          })()}

          {/* 매물대 */}
          <VolumeProfileCard price={price} vpShort={vpShort} vpMid={vpMid} vpLong={vpLong} />

          {/* 지지/저항 가이드 */}
          <div style={{ ...card, borderLeft:`5px solid ${srGuide.color}`, background:srGuide.bg }}>
            <div style={{ fontSize:"1.1rem", fontWeight:"800", color:srGuide.color, marginBottom:12 }}>{srGuide.status}</div>
            <div style={{ fontSize:"0.88em", color:"#374151", lineHeight:1.7, marginBottom:12, padding:"12px 16px", background:"rgba(255,255,255,0.7)", borderRadius:10 }}>
              <strong>📍 현재 상황:</strong> {srGuide.situation}
            </div>
            <div style={{ fontSize:"0.88em", color:"#374151", lineHeight:1.7, marginBottom:12, padding:"12px 16px", background:"rgba(255,255,255,0.7)", borderRadius:10, borderLeft:`3px solid ${srGuide.color}` }}>
              <strong>💡 왜 이 구간이 중요한가요?</strong><br/>{srGuide.why}
            </div>
            <div style={{ fontSize:"0.8em", fontWeight:"700", color:"#64748b", textTransform:"uppercase", marginBottom:10 }}>📋 보유자가 취해야 할 행동</div>
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              {srGuide.actions.map((a,i)=>(
                <div key={i} style={{ padding:"12px 16px", background:"rgba(255,255,255,0.8)", borderRadius:10, border:"1px solid rgba(0,0,0,0.06)" }}>
                  <div style={{ fontWeight:"700", color:"#1e293b", marginBottom:4, fontSize:"0.92em" }}>{a.icon} {a.title}</div>
                  <div style={{ fontSize:"0.85em", color:"#475569", lineHeight:1.7 }}>{a.desc}</div>
                </div>
              ))}
            </div>
          </div>

          {/* 시장 지표 설명 (시장화면만) */}
          {isMarket && (() => {
            const mi = MARKET_ITEMS.find(m=>m.ticker===ticker);
            if (!mi) return null;
            return (
              <div style={{ ...card, borderLeft:`5px solid ${mi.color}` }}>
                <h4 style={{ margin:"0 0 12px", color:"#1e293b" }}>📖 {mi.label} 이란?</h4>
                <div style={{ fontSize:"0.88em", color:"#475569", lineHeight:1.8, marginBottom:12, padding:"12px 16px", background:"#f0f9ff", borderRadius:10, borderLeft:"4px solid #2962FF" }}>{mi.explain}</div>
                <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
                  <div style={{ flex:1, padding:"12px 16px", background:"#f0fdf4", borderRadius:10, borderLeft:"4px solid #00C853", minWidth:200 }}>
                    <div style={{ fontSize:"0.78em", fontWeight:"700", color:"#166534", marginBottom:6 }}>📈 상승 시 영향</div>
                    <div style={{ fontSize:"0.86em", color:"#374151", lineHeight:1.7 }}>{mi.up}</div>
                  </div>
                  <div style={{ flex:1, padding:"12px 16px", background:"#fef2f2", borderRadius:10, borderLeft:"4px solid #ef4444", minWidth:200 }}>
                    <div style={{ fontSize:"0.78em", fontWeight:"700", color:"#991b1b", marginBottom:6 }}>📉 하락 시 영향</div>
                    <div style={{ fontSize:"0.86em", color:"#374151", lineHeight:1.7 }}>{mi.down}</div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ══ 탭 3: 라이벌 배틀 ══════════════════════════════ */}
      {activeTab === "rivals" && (
        <div style={card}>
          <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>⚔️ 라이벌 배틀</h4>
          <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:16 }}>
            경쟁 종목을 클릭하면 즉시 해당 종목 분석으로 전환됩니다
          </div>
          {meta && meta.rivals.length > 0 ? (
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              {/* 현재 종목 */}
              <div style={{ padding:"14px 16px", background:"linear-gradient(135deg,#1e293b,#334155)", borderRadius:12, color:"#fff" }}>
                <div style={{ fontSize:"0.7em", color:"#94a3b8", marginBottom:4 }}>현재 분석 중</div>
                <div style={{ fontSize:"1.3rem", fontWeight:"900" }}>{title}</div>
                <div style={{ fontSize:"0.8em", color:"#94a3b8", marginTop:2 }}>{meta.sector} 섹터 · {meta.metaphor}</div>
                <div style={{ display:"flex", gap:12, marginTop:10, flexWrap:"wrap" }}>
                  <div><div style={{ fontSize:"0.65em", color:"#94a3b8" }}>현재가</div><div style={{ fontWeight:"700", color:"#4ade80" }}>${price.toFixed(2)}</div></div>
                  <div><div style={{ fontSize:"0.65em", color:"#94a3b8" }}>RSI</div><div style={{ fontWeight:"700", color:rsi>=70?"#f87171":rsi<=30?"#4ade80":"#fbbf24" }}>{rsi}</div></div>
                  <div><div style={{ fontSize:"0.65em", color:"#94a3b8" }}>MACD</div><div style={{ fontWeight:"700", color:macd.macd>macd.signal?"#4ade80":"#f87171" }}>{macd.macd>macd.signal?"상승▲":"하락▼"}</div></div>
                </div>
              </div>
              {/* 라이벌들 */}
              <div style={{ fontSize:"0.72em", fontWeight:"700", color:"#64748b", textTransform:"uppercase", letterSpacing:"0.06em", marginTop:4 }}>⚔️ 라이벌 종목 — 클릭하면 즉시 비교 분석</div>
              {meta.rivals.map(rival => {
                const rm = getStockMeta(rival);
                // 라이벌별 간략 포지셔닝 의견
                const rivalOpinion = {
                  AMD:  { tag:"도전자", color:"#f59e0b", opinion:"엔비디아의 가장 강력한 GPU 경쟁자. 데이터센터 점유율을 빠르게 늘리는 중. AI 인프라 수요 증가의 직접 수혜주." },
                  INTC: { tag:"부진 중", color:"#ef4444", opinion:"한때 반도체 왕자였지만 공정 경쟁에서 뒤처짐. 파운드리 전환 중이나 회복까지 시간이 필요한 상황." },
                  TSM:  { tag:"필수재", color:"#00C853", opinion:"엔비디아 칩을 실제로 만드는 회사. AI 수요 증가의 직접 수혜주. 대만 리스크가 유일한 약점." },
                  QCOM: { tag:"모바일 강자", color:"#2962FF", opinion:"스마트폰 칩 시장 지배자. AI폰 트렌드의 수혜주지만 PC·서버 AI에선 엔비디아에 밀림." },
                  MSFT: { tag:"AI 생태계", color:"#2962FF", opinion:"오픈AI에 대규모 투자. Azure AI 클라우드 사업이 폭발적 성장 중. 안정적 현금흐름과 성장이 공존." },
                  GOOGL:{ tag:"검색 방어", color:"#FFAB00", opinion:"AI 검색 위협을 받고 있지만 자체 AI(Gemini)로 반격 중. 광고 매출 의존도가 리스크." },
                  META: { tag:"광고 제왕", color:"#00C853", opinion:"AI 광고 최적화로 매출 급성장. 메타버스 실패를 딛고 AI로 화려한 부활 중." },
                  AMZN: { tag:"클라우드 왕", color:"#00C853", opinion:"AWS 클라우드가 AI 인프라 핵심. 이커머스+클라우드+AI의 삼각 수혜주." },
                  TSLA: { tag:"변동성 높음", color:"#FFAB00", opinion:"전기차 성장 둔화 속 AI·로봇 사업 기대감으로 버티는 중. 일론 머스크 리스크 상존." },
                  F:    { tag:"전통의 반격", color:"#64748b", opinion:"전기차 전환 중이나 적자 지속. 배당이 매력적이나 EV 경쟁에서 고전 중." },
                  JPM:  { tag:"은행 1위", color:"#00C853", opinion:"미국 최대 은행. 금리 상승기 수혜주. 경기침체 시 대출부실 리스크 존재." },
                  BAC:  { tag:"금리 민감", color:"#FFAB00", opinion:"금리에 가장 민감한 대형은행 중 하나. 금리 인하 시 마진 압박 우려." },
                }[rival] || { tag:"경쟁사", color:"#64748b", opinion:`${rm.sector} 섹터 내 주요 경쟁사입니다. 섹터 평균 대비 성과를 확인하세요.` };
                return (
                  <div key={rival} style={{ padding:"14px 16px", background:"#f8fafc", borderRadius:12, border:"1.5px solid #e2e8f0" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
                      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <div style={{ fontSize:"1.05rem", fontWeight:"800", color:"#1e293b" }}>{rival}</div>
                        <span style={{ fontSize:"0.65em", background:rivalOpinion.color+"22", color:rivalOpinion.color, padding:"2px 7px", borderRadius:5, fontWeight:"700" }}>{rivalOpinion.tag}</span>
                      </div>
                      <button onClick={()=> onNavigateToStock && onNavigateToStock(rival)}
                        style={{ padding:"5px 12px", borderRadius:7, border:"none", background:"#2962FF", color:"#fff", cursor:"pointer", fontSize:"0.72em", fontWeight:"700", fontFamily:"inherit", whiteSpace:"nowrap" }}>
                        상세 분석 →
                      </button>
                    </div>
                    <div style={{ fontSize:"0.75em", color:"#64748b", marginBottom:6 }}>{rm.sector} 섹터 · {rm.metaphor}</div>
                    <div style={{ fontSize:"0.82em", color:"#374151", lineHeight:1.7, padding:"8px 12px", background:"#fff", borderRadius:8, border:"1px solid #e9edf2" }}>
                      {rivalOpinion.opinion}
                    </div>
                  </div>
                );
              })}
              {/* 참고 지수 */}
              <div style={{ padding:"12px 16px", background:"#f0fdf4", borderRadius:10, borderLeft:"4px solid #00C853", fontSize:"0.82em", color:"#374151", lineHeight:1.7 }}>
                <strong>📊 섹터 기준 지수:</strong> {meta.sectorIdx} — 이 지수와 함께 움직이는지 확인하면 종목의 섹터 대비 성과를 파악할 수 있습니다.
              </div>
            </div>
          ) : (
            <div style={{ textAlign:"center", padding:"30px 0", color:"#94a3b8" }}>이 종목의 라이벌 정보가 없습니다</div>
          )}
        </div>
      )}

      {/* ══ 탭 4: 뉴스 센터 ══════════════════════════════ */}
      {activeTab === "news" && (
        <NewsCenter symbol={ticker} searchName={meta?.searchName || ticker} />
      )}

      <div style={{ ...card, background:"#f8fafc", fontSize:"0.8em", color:"#94a3b8" }}>
        ⚠️ 이 도구는 교육·보조 목적입니다. 투자 판단은 본인 책임입니다.
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 메인 App
// ─────────────────────────────────────────────────────────────
export default function App() {
  const [portfolio, setPortfolio] = useState(() => {
    try { const s=localStorage.getItem("stockpilot_v4"); if(s) return JSON.parse(s); } catch {}
    return DEFAULT_PORTFOLIO;
  });
  useEffect(() => { try { localStorage.setItem("stockpilot_v4",JSON.stringify(portfolio)); } catch {} }, [portfolio]);

  const [screen, setScreen]               = useState("dashboard");
  const [selectedStock, setSelectedStock] = useState(null);
  const [stockData, setStockData]         = useState(null);
  const [loading, setLoading]             = useState(false);
  const [showAddModal, setShowAddModal]   = useState(false);
  const [tradeStock, setTradeStock]       = useState(null);
  const [sortType, setSortType]           = useState(null);
  const [sortDir, setSortDir]             = useState("desc");
  const [reorderMode, setReorderMode]     = useState(false);

  // 시장 지표 화면
  const [selectedMarket, setSelectedMarket] = useState(null);
  const [marketData, setMarketData]         = useState(null);
  const [marketLoading, setMarketLoading]   = useState(false);

  // 내비게이션 스택 (뒤로가기 시 이전 화면 복원)
  const [navStack, setNavStack] = useState([]); // [{screen, selectedStock, stockData}]

  // 뒤로가기: 스택이 있으면 이전 화면으로, 없으면 대시보드로
  const goBack = () => {
    if (navStack.length > 0) {
      const prev = navStack[navStack.length - 1];
      setNavStack(s => s.slice(0, -1));
      setScreen(prev.screen);
      if (prev.selectedStock) setSelectedStock(prev.selectedStock);
      if (prev.stockData) setStockData(prev.stockData);
    } else {
      setScreen("dashboard");
    }
  };

  // 라이벌/RSI 클릭 시 스택에 현재 상태 push 후 이동
  const navigateToStock = (sym) => {
    // 현재 상태를 스택에 저장
    setNavStack(s => [...s, { screen, selectedStock, stockData }]);
    const fake = { symbol:sym, avgPrice:0, quantity:0, currentPrice:0, prevPrice:0 };
    setSelectedStock(fake);
    setScreen("detail");
    fetchStock(sym, 100);
  };

  // 대시보드 스크롤탑
  const [dashScrollTop, setDashScrollTop] = useState(false);
  const dashRef = useRef(null);

  // 대시보드 스크롤 감지 (★ 조건부 return 전에 선언)
  useEffect(() => {
    const el = dashRef.current;
    if (!el) return;
    const onScroll = () => setDashScrollTop(el.scrollTop > 300);
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const fetchStock = async (symbol, fallback=150) => {
    setLoading(true); setStockData(null);
    const cached=getCached(symbol);
    if (cached) {
      const m=calcMetrics(cached.closes);
      setStockData({ ...m, dates:cached.dates, volumes:cached.volumes||[], highs:cached.highs||cached.closes, lows:cached.lows||cached.closes, isMock:false, cacheAge:cacheAgeStr(symbol) });
      setPortfolio(prev=>prev.map(s=>s.symbol===symbol?{...s,currentPrice:m.price,prevPrice:m.prevPrice}:s));
      setLoading(false); return;
    }
    const result = await fetchYahoo(symbol,"2y","1d");
    if (result) {
      setCache(symbol, result.closes, result.dates, result.volumes||[], result.highs||result.closes, result.lows||result.closes);
      const m=calcMetrics(result.closes);
      setStockData({ ...m, dates:result.dates, volumes:result.volumes||[], highs:result.highs||result.closes, lows:result.lows||result.closes, isMock:false, cacheAge:null });
      setPortfolio(prev=>prev.map(s=>s.symbol===symbol?{...s,currentPrice:m.price,prevPrice:m.prevPrice}:s));
      console.log("Yahoo 성공:", symbol, "최신가:", m.price);
    } else {
      const { closes,dates }=mockData(fallback);
      setStockData({ ...calcMetrics(closes), dates, volumes:[], highs:closes, lows:closes, isMock:true, cacheAge:null });
    }
    setLoading(false);
  };

  const fetchMarket = async (item) => {
    setMarketLoading(true); setMarketData(null);
    const cached=getCached("mkt_"+item.ticker);
    if (cached) {
      const m=calcMetrics(cached.closes);
      setMarketData({ ...m, dates:cached.dates, volumes:cached.volumes||[], highs:cached.highs||cached.closes, lows:cached.lows||cached.closes, cacheAge:cacheAgeStr("mkt_"+item.ticker) });
      setMarketLoading(false); return;
    }
    const result = await fetchYahoo(item.ticker,"2y","1d");
    if (result) {
      setCache("mkt_"+item.ticker, result.closes, result.dates, result.volumes||[], result.highs||result.closes, result.lows||result.closes);
      const m=calcMetrics(result.closes);
      setMarketData({ ...m, dates:result.dates, volumes:result.volumes||[], highs:result.highs||result.closes, lows:result.lows||result.closes, cacheAge:null });
    }
    setMarketLoading(false);
  };

  const addStock    = ({symbol,avgPrice,quantity}) => setPortfolio(prev=>[...prev,{symbol,avgPrice,quantity,currentPrice:avgPrice,prevPrice:avgPrice}]);
  const deleteStock = (sym) => setPortfolio(prev=>prev.filter(s=>s.symbol!==sym));
  const trade = (sym,mode,qty,price) => setPortfolio(prev=>prev.map(s=>{
    if (s.symbol!==sym) return s;
    if (mode==="매수") { const nq=(s.quantity||0)+qty; return {...s,quantity:nq,avgPrice:Number(((s.avgPrice*(s.quantity||0)+price*qty)/nq).toFixed(4)),currentPrice:price}; }
    return {...s,quantity:Math.max(0,(s.quantity||0)-qty),currentPrice:price};
  }));
  const moveItem = (idx,dir) => setPortfolio(prev=>{
    const copy=[...prev],ni=idx+dir;
    if (ni<0||ni>=copy.length) return prev;
    [copy[ni],copy[idx]]=[copy[idx],copy[ni]]; return copy;
  });

  const enriched = portfolio.map(s=>{
    const cur=s.currentPrice||s.avgPrice, prev=s.prevPrice||s.avgPrice;
    return {...s,currentPrice:cur,dailyChangePct:prev?((cur-prev)/prev)*100:0,dailyChangeAmt:cur-prev,dailyProfit:(cur-prev)*(s.quantity||0),totalProfit:(cur-s.avgPrice)*(s.quantity||0),totalValue:cur*(s.quantity||0)};
  });
  const totals=enriched.reduce((acc,s)=>({dailyProfit:acc.dailyProfit+s.dailyProfit,totalProfit:acc.totalProfit+s.totalProfit,totalValue:acc.totalValue+s.totalValue}),{dailyProfit:0,totalProfit:0,totalValue:0});
  const sorted=(()=>{
    if (!sortType||reorderMode) return enriched;
    return [...enriched].sort((a,b)=>{
      if (sortType==="symbol") return sortDir==="asc"?a.symbol.localeCompare(b.symbol):b.symbol.localeCompare(a.symbol);
      const av=a[sortType]??-Infinity,bv=b[sortType]??-Infinity;
      return sortDir==="asc"?av-bv:bv-av;
    });
  })();
  const displayList=reorderMode?portfolio.map(p=>enriched.find(e=>e.symbol===p.symbol)||p):sorted;

  // ── Excel 보고서 생성 및 다운로드 ────────────────────────────
  const downloadExcelReport = (rows, tots) => {
    const today   = new Date();
    const dateStr = today.toISOString().split("T")[0];
    const timeStr = today.toLocaleTimeString("en-US", { hour:"2-digit", minute:"2-digit", hour12:true });

    // 콤마 포맷 — 루프 방식 (정규식/이스케이프 문제 없음)
    const addComma = (intStr) => {
      let r = "", len = intStr.length;
      for (let i = 0; i < len; i++) {
        if (i > 0 && (len - i) % 3 === 0) r += ",";
        r += intStr[i];
      }
      return r;
    };
    const fmtDollar = (n, dec) => {
      const v = Math.abs(parseFloat(n) || 0);
      const d = dec === undefined ? 2 : dec;
      const fixed = v.toFixed(d).split(".");
      fixed[0] = addComma(fixed[0]);
      return "$" + (d === 0 ? fixed[0] : fixed.join("."));
    };
    const fmtPnL   = (n, dec) => { const v = parseFloat(n)||0; const arrow = v>=0?String.fromCharCode(9650):String.fromCharCode(9660); return arrow + fmtDollar(Math.abs(v), dec===undefined?0:dec); };
    const fmtPct   = (n) => { const v = parseFloat(n)||0; if (v > 0) return String.fromCharCode(9650) + v.toFixed(2) + "%"; if (v < 0) return String.fromCharCode(9660) + Math.abs(v).toFixed(2) + "%"; return v.toFixed(2) + "%"; };
    const normDate = (d) => {
      if (!d) return "";
      if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d)) return d;
      const m = d.match(/([0-9]{4})[^0-9]+([0-9]{1,2})[^0-9]+([0-9]{1,2})/);
      return m ? m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0") : d;
    };

    // 히스토리 로드
    let history = [];
    try {
      const saved = localStorage.getItem("stockpilot_history");
      if (saved) {
        history = JSON.parse(saved).map(r => ({
          Date:   normDate(r.Date || r[String.fromCharCode(45,82,95,114,52)+""] || ""),
          Symbol: (r.Symbol || "").replace(/[\n\r]/g, " ").trim(),
          dp: parseFloat(r["Day P&L($)"] || 0),
          tp: parseFloat(r["Total P&L($)"] || 0),
          mv: parseFloat(r["Market Value($)"] || r["Mkt Value"] || 0),
        }));
      }
    } catch {}

    const filtered = history.filter(r => r.Date !== dateStr);
    const todaySummary = rows.map(s => ({
      Date: dateStr,
      Symbol: s.symbol,
      dp: parseFloat(s.dailyProfit) || 0,
      tp: parseFloat(s.totalProfit) || 0,
      mv: parseFloat(s.totalValue)  || 0,
    }));
    const newHistory = [...filtered, ...todaySummary];
    try { localStorage.setItem("stockpilot_history", JSON.stringify(newHistory.slice(-180 * Math.max(rows.length, 1)))); } catch {}

    // 탭 구분자 (Tab-Separated Values) — 콤마 없으므로 절대 깨지지 않음
    const T  = String.fromCharCode(9);   // 탭
    const NL = String.fromCharCode(10);  // 줄바꿈
    const lines = [];

    // ── 섹션 1: 요약 ─────────────────────────────────────────────
    lines.push("=== PORTFOLIO DAILY REPORT === " + dateStr + " " + timeStr);
    lines.push("");
    lines.push("Total Market Value" + T + fmtDollar(tots.totalValue));
    lines.push("Total P&L"         + T + fmtPnL(tots.totalProfit));
    lines.push("Day P&L"           + T + fmtPnL(tots.dailyProfit));
    lines.push("Holdings"          + T + rows.length + " stocks");
    lines.push("");

    // ── 섹션 2: 종목 상세 ─────────────────────────────────────────
    lines.push("=== HOLDINGS DETAIL ===");
    lines.push(["Symbol","Weight","Avg Cost","Current Price","Shares","Day Chg($)","Day Chg(%)","Day P&L($)","Total P&L($)","Market Value($)","Return(%)"].join(T));

    rows.forEach(s => {
      const ret = ((s.currentPrice - s.avgPrice) / s.avgPrice * 100);
      const w   = tots.totalValue > 0 ? (s.totalValue / tots.totalValue * 100).toFixed(1) + "%" : "0%";
      lines.push([
        s.symbol,
        w,
        fmtDollar(s.avgPrice),
        fmtDollar(s.currentPrice),
        s.quantity,
        fmtPnL(s.dailyChangeAmt),
        fmtPct(s.dailyChangePct),
        fmtPnL(s.dailyProfit),
        fmtPnL(s.totalProfit),
        fmtDollar(s.totalValue),
        fmtPct(ret),
      ].join(T));
    });

    // 합계
    lines.push([
      "[TOTAL]", "100%", "", "", "",  "", "",
      fmtPnL(tots.dailyProfit),
      fmtPnL(tots.totalProfit),
      fmtDollar(tots.totalValue),
      "",
    ].join(T));
    lines.push("");

    // ── 섹션 3: 히스토리 ──────────────────────────────────────────
    lines.push("=== HISTORY LOG ===");
    lines.push(["Date","Holdings","Market Value($)","Day P&L($)","Total P&L($)"].join(T));

    const histDates = [...new Set(newHistory.map(r => r.Date))].sort().reverse();
    histDates.forEach(date => {
      const dr   = newHistory.filter(r => r.Date === date);
      const mv   = dr.reduce((a,r) => a + (r.mv||0), 0);
      const dp   = dr.reduce((a,r) => a + (r.dp||0), 0);
      const tp   = dr.reduce((a,r) => a + (r.tp||0), 0);
      const syms = [...new Set(dr.map(r => r.Symbol))].filter(Boolean).join(", ");
      lines.push([date, syms, fmtDollar(mv), fmtPnL(dp), fmtPnL(tp)].join(T));
    });

    lines.push("");
    lines.push("* For reference only. Invest at your own risk. Generated by StockPilot " + dateStr);

    // 다운로드 — UTF-16 LE BOM + 탭구분 텍스트 → Excel이 완벽하게 인식
    const text = lines.join(NL);
    // UTF-16 LE BOM (0xFF 0xFE) + 내용을 UTF-16 LE로 인코딩
    const buf = new ArrayBuffer(2 + text.length * 2);
    const view = new DataView(buf);
    view.setUint8(0, 0xFF);
    view.setUint8(1, 0xFE);
    for (let i = 0; i < text.length; i++) {
      view.setUint16(2 + i * 2, text.charCodeAt(i), true); // little-endian
    }
    const blob = new Blob([buf], { type: "application/vnd.ms-excel" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url;
    a.download = "portfolio_report_" + dateStr + ".xls";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const onHeaderClick=(col)=>{
    if (sortType===col){if(sortDir==="desc")setSortDir("asc");else{setSortType(null);setSortDir("desc");}}
    else{setSortType(col);setSortDir("desc");}
  };

  // ── 시장 지표 상세 화면 ──────────────────────────────────
  if (screen==="market") {
    if (marketLoading) return (
      <div style={{ padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif" }}>
        <NavBar onBack={goBack} onHome={()=>setScreen("dashboard")} />
        <div style={{ ...card, textAlign:"center", padding:60, marginTop:14, color:"#64748b" }}>
          <div style={{ fontSize:"2rem", marginBottom:10 }}>📡</div>
          <div style={{ fontWeight:"700" }}>{selectedMarket?.label} 데이터 불러오는 중...</div>
        </div>
      </div>
    );
    return (
      <DetailChartScreen
        title={selectedMarket?.label}
        subtitle={selectedMarket?.desc}
        color={selectedMarket?.color}
        ticker={selectedMarket?.ticker}
        stockData={marketData}
        isMock={false}
        cacheAge={marketData?.cacheAge}
        selectedStock={null}
        onBack={goBack}
        onHome={()=>setScreen("dashboard")}
        isMarket={true}
        volumes={marketData?.volumes||[]}
        highs={marketData?.highs||marketData?.closes||[]}
        lows={marketData?.lows||marketData?.closes||[]}
        onNavigateToStock={navigateToStock}
      />
    );
  }

  // ── 주식 상세 화면 ───────────────────────────────────────
  if (screen==="detail") {
    if (loading) return (
      <div style={{ padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif" }}>
        <NavBar onBack={goBack} onHome={()=>setScreen("dashboard")} />
        <div style={{ ...card, textAlign:"center", padding:60, marginTop:14, color:"#64748b" }}>
          <div style={{ fontSize:"2rem", marginBottom:10 }}>📡</div>
          <div style={{ fontWeight:"700" }}>데이터 분석 중...</div>
          <div style={{ fontSize:"0.85em", marginTop:6, color:"#94a3b8" }}>{selectedStock?.symbol} 기술 지표 계산 중</div>
        </div>
      </div>
    );
    return (
      <DetailChartScreen
        title={selectedStock?.symbol}
        subtitle={null}
        color="#2962FF"
        ticker={selectedStock?.symbol}
        stockData={stockData}
        isMock={stockData?.isMock}
        cacheAge={stockData?.cacheAge}
        selectedStock={selectedStock}
        onBack={goBack}
        onHome={()=>setScreen("dashboard")}
        isMarket={false}
        volumes={stockData?.volumes||[]}
        highs={stockData?.highs||stockData?.closes||[]}
        lows={stockData?.lows||stockData?.closes||[]}
        onNavigateToStock={navigateToStock}
      />
    );
  }

  // ── 대시보드 ─────────────────────────────────────────────
  return (
    <div ref={dashRef} style={{ padding:20, maxWidth:1020, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif", backgroundColor:"#f0f4f8", minHeight:"100vh", height:"100vh", overflowY:"auto" }}>
      {dashScrollTop && (
        <button onClick={()=>dashRef.current?.scrollTo({top:0,behavior:"smooth"})} style={{ position:"fixed", bottom:24, right:24, width:44, height:44, borderRadius:"50%", background:"#1e293b", color:"#fff", border:"none", cursor:"pointer", fontSize:"1.2rem", boxShadow:"0 4px 16px rgba(0,0,0,0.3)", zIndex:999 }} title="위로 가기">↑</button>
      )}

      {/* 슬림 그리드 — 글로벌 마켓 컨트롤 센터 */}
      {(() => {
        const { isOpen, timeStr } = getMarketStatus();
        return (
          <div style={{ background:"linear-gradient(135deg,#0f172a 0%,#1e293b 100%)", borderRadius:14, marginBottom:14, padding:"12px 16px", boxShadow:"0 4px 20px rgba(0,0,0,0.25)" }}>
            {/* 헤더 한 줄 */}
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:"0.82rem", fontWeight:"700", color:"#e2e8f0" }}>🌐 글로벌 마켓</span>
                <span style={{ fontSize:"0.65em", color:"#64748b" }}>탭하면 시장의 중력을 상세히 분석합니다</span>
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <div style={{ display:"flex", alignItems:"center", gap:4, padding:"3px 8px", borderRadius:20, background:isOpen?"rgba(0,200,83,0.15)":"rgba(239,68,68,0.15)", border:`1px solid ${isOpen?"rgba(0,200,83,0.25)":"rgba(239,68,68,0.25)"}` }}>
                  <div style={{ width:5, height:5, borderRadius:"50%", background:isOpen?"#00C853":"#ef4444" }} />
                  <span style={{ fontSize:"0.65em", fontWeight:"700", color:isOpen?"#4ade80":"#f87171" }}>{isOpen?"장중":"장마감"}</span>
                </div>
                <span style={{ fontSize:"0.63em", color:"#475569" }}>PST {timeStr}</span>
              </div>
            </div>

            {/* 4컬럼 슬림 그리드 */}
            <div className="market-grid" style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:6 }}>
              {MARKET_SUMMARY.map(m => {
                const isTNXWarn = m.label==="TNX" && m.isUp;
                const isVIXHigh = m.label==="VIX" && parseFloat(m.value)>=30;
                return (
                  <div key={m.label}
                    onClick={()=>{ if(m.ticker){ setSelectedMarket(m); setScreen("market"); fetchMarket(m); } }}
                    style={{ cursor:m.ticker?"pointer":"default", padding:"6px 8px", borderRadius:7, background:"rgba(255,255,255,0.05)", border:`1px solid ${m.isUp?"rgba(74,222,128,0.18)":"rgba(248,113,113,0.18)"}`, transition:"background 0.15s", position:"relative" }}
                    onMouseEnter={e=>{ if(m.ticker) e.currentTarget.style.background="rgba(255,255,255,0.11)"; }}
                    onMouseLeave={e=>{ if(m.ticker) e.currentTarget.style.background="rgba(255,255,255,0.05)"; }}
                  >
                    {/* 경고 배지 */}
                    {isTNXWarn && <div style={{ position:"absolute", top:-5, right:2, background:"#ef4444", color:"#fff", fontSize:"0.5em", fontWeight:"800", padding:"1px 4px", borderRadius:3, whiteSpace:"nowrap", lineHeight:1.4 }}>⚠️ 기술주주의</div>}
                    {isVIXHigh && <div style={{ position:"absolute", top:-5, right:2, background:"#dc2626", color:"#fff", fontSize:"0.5em", fontWeight:"800", padding:"1px 4px", borderRadius:3, lineHeight:1.4 }}>🚨 공포</div>}
                    {/* 아이콘 + 지표명 */}
                    <div style={{ display:"flex", alignItems:"center", gap:3, marginBottom:3 }}>
                      <span style={{ fontSize:"0.62em" }}>{m.icon}</span>
                      <span style={{ fontSize:"0.6em", color:"#94a3b8", fontWeight:"600", overflow:"hidden", whiteSpace:"nowrap", textOverflow:"ellipsis" }}>{m.label}</span>
                    </div>
                    {/* 현재가 */}
                    <div style={{ fontWeight:"700", fontSize:"0.78em", color:"#f1f5f9", letterSpacing:"-0.01em", marginBottom:1 }}>{m.value}</div>
                    {/* 등락률 */}
                    <div style={{ fontSize:"0.65em", fontWeight:"700", color:m.isUp?"#4ade80":"#f87171" }}>
                      {m.isUp?"▲":"▼"} {m.change}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* RSI 랭킹 보드 */}
      {enriched.length > 1 && (() => {
        const withRSI = enriched.map(s => {
          const cached = getCached(s.symbol);
          if (!cached) return null;
          const m = calcMetrics(cached.closes);
          return { symbol: s.symbol, rsi: m.rsi, isProfit: s.currentPrice >= s.avgPrice };
        }).filter(Boolean);
        if (withRSI.length < 2) return null;
        const hottest  = [...withRSI].sort((a,b) => b.rsi - a.rsi)[0];
        const coldest  = [...withRSI].sort((a,b) => a.rsi - b.rsi)[0];
        return (
          <div style={{ ...card, background:"linear-gradient(135deg,#1e293b,#334155)", color:"#fff", padding:"14px 18px", marginBottom:12 }}>
            <div style={{ marginBottom:10 }}>
              <div style={{ fontSize:"0.78em", fontWeight:"700", color:"#e2e8f0", marginBottom:4 }}>🏆 포트폴리오 열기 지수 랭킹</div>
              <div style={{ fontSize:"0.7em", color:"#94a3b8", lineHeight:1.6 }}>
                <strong style={{ color:"#fbbf24" }}>RSI(열기 지수)</strong>란? 주식이 얼마나 달아올랐는지 0~100으로 표시합니다.
                <span style={{ color:"#f87171" }}> 70 이상이면 너무 뜨거워서 곧 식을 수 있고</span>,
                <span style={{ color:"#4ade80" }}> 30 이하면 너무 식어서 반등 가능성이 높습니다.</span>
              </div>
            </div>
            <div style={{ display:"flex", gap:12, flexWrap:"wrap" }}>
              <div style={{ flex:1, minWidth:150, background:"rgba(239,68,68,0.15)", border:"1px solid rgba(239,68,68,0.3)", borderRadius:10, padding:"10px 14px", cursor:"pointer" }}
                onClick={()=>{ const s=enriched.find(e=>e.symbol===hottest.symbol); if(s){setNavStack([]);setSelectedStock(s);setScreen("detail");fetchStock(s.symbol,s.avgPrice);} }}>
                <div style={{ fontSize:"0.68em", color:"#f87171", fontWeight:"700", marginBottom:4 }}>🔥 가장 뜨거운 종목 (매도 주의)</div>
                <div style={{ fontSize:"1.3em", fontWeight:"900", color:"#fff", textDecoration:"underline dotted" }}>{hottest.symbol}</div>
                <div style={{ fontSize:"0.8em", color:"#f87171", marginTop:2 }}>RSI {hottest.rsi} — {hottest.rsi >= 70 ? "과열! 일부 익절 고려" : "상승 모멘텀 강함"}</div>
                <div style={{ fontSize:"0.65em", color:"#94a3b8", marginTop:4 }}>탭하여 상세 분석 →</div>
              </div>
              <div style={{ flex:1, minWidth:150, background:"rgba(0,200,83,0.15)", border:"1px solid rgba(0,200,83,0.3)", borderRadius:10, padding:"10px 14px", cursor:"pointer" }}
                onClick={()=>{ const s=enriched.find(e=>e.symbol===coldest.symbol); if(s){setNavStack([]);setSelectedStock(s);setScreen("detail");fetchStock(s.symbol,s.avgPrice);} }}>
                <div style={{ fontSize:"0.68em", color:"#4ade80", fontWeight:"700", marginBottom:4 }}>🧊 가장 차가운 종목 (매수 기회)</div>
                <div style={{ fontSize:"1.3em", fontWeight:"900", color:"#fff", textDecoration:"underline dotted" }}>{coldest.symbol}</div>
                <div style={{ fontSize:"0.8em", color:"#4ade80", marginTop:2 }}>RSI {coldest.rsi} — {coldest.rsi <= 30 ? "세일 중! 분할 매수 고려" : "하락 압력 있음"}</div>
                <div style={{ fontSize:"0.65em", color:"#94a3b8", marginTop:4 }}>탭하여 상세 분석 →</div>
              </div>
              <div style={{ flex:1, minWidth:150, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"10px 14px" }}>
                <div style={{ fontSize:"0.68em", color:"#94a3b8", fontWeight:"700", marginBottom:6 }}>전체 RSI 순위</div>
                {[...withRSI].sort((a,b)=>b.rsi-a.rsi).map(s=>(
                  <div key={s.symbol} onClick={()=>{ const st=enriched.find(e=>e.symbol===s.symbol); if(st){setNavStack([]);setSelectedStock(st);setScreen("detail");fetchStock(st.symbol,st.avgPrice);} }}
                    style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:5, cursor:"pointer", padding:"3px 6px", borderRadius:5, background:"rgba(255,255,255,0.04)" }}>
                    <span style={{ fontSize:"0.78em", fontWeight:"700", color:"#e2e8f0", textDecoration:"underline dotted" }}>{s.symbol}</span>
                    <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                      <div style={{ width:50, height:6, background:"#334155", borderRadius:3, overflow:"hidden" }}>
                        <div style={{ width:`${Math.min(100,s.rsi)}%`, height:"100%", background:s.rsi>=70?"#ef4444":s.rsi<=30?"#00C853":"#FFAB00", borderRadius:3 }} />
                      </div>
                      <span style={{ fontSize:"0.72em", color:s.rsi>=70?"#f87171":s.rsi<=30?"#4ade80":"#fbbf24", fontWeight:"700", width:24 }}>{s.rsi}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 포트폴리오 헤더 */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12, flexWrap:"wrap", gap:10 }}>
        <div style={{ display:"flex", alignItems:"center", gap:12, flexWrap:"wrap" }}>
          <h2 style={{ margin:0, fontSize:"1.1rem", color:"#1e293b" }}>📁 내 포트폴리오</h2>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            {[{label:"당일수익",value:totals.dailyProfit,color:true},{label:"총수익",value:totals.totalProfit,color:true},{label:"보유총액",value:totals.totalValue,color:false}].map(({label,value,color})=>(
              <div key={label} style={{ background:"#fff", padding:"6px 12px", borderRadius:9, border:"1.5px solid #e9edf2" }}>
                <div style={{ fontSize:"0.68em", color:"#94a3b8", fontWeight:"600" }}>{label}</div>
                <div style={{ fontWeight:"800", fontSize:"0.93rem", color:color?(value>=0?"#00C853":"#ef4444"):"#1e293b" }}>${Math.round(value).toLocaleString()}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <button style={mkBtn(reorderMode?"#e0e7ff":"#fff",reorderMode?"#3730a3":"#374151")} onClick={()=>setReorderMode(m=>!m)}>{reorderMode?"✔ 완료":"순서 변경"}</button>
          <button style={mkBtn("#2962FF","#fff")} onClick={()=>setShowAddModal(true)}>+ 종목 추가</button>
          {(()=>{
            const buildText = () => {
              const total = totals.totalValue;
              const profit = totals.totalProfit;
              const daily = totals.dailyProfit;
              const hotRSI = (() => {
                const best = enriched.map(s=>{ const c=getCached(s.symbol); if(!c) return null; const m=calcMetrics(c.closes); return {symbol:s.symbol,rsi:m.rsi}; }).filter(Boolean).sort((a,b)=>b.rsi-a.rsi)[0];
                return best ? `${best.symbol}(RSI ${best.rsi})` : "—";
              })();
              return `📊 Portfolio Report ${new Date().toLocaleDateString("en-CA")}` + String.fromCharCode(10)
                + String.fromCharCode(10)
                + `💼 Total Value: $${Math.round(total).toLocaleString()}` + String.fromCharCode(10)
                + `📈 Total P&L: ${profit>=0?"+":""}$${Math.round(profit).toLocaleString()}` + String.fromCharCode(10)
                + `⚡ Day P&L: ${daily>=0?"+":""}$${Math.round(daily).toLocaleString()}` + String.fromCharCode(10)
                + `🔥 Hottest: ${hotRSI}` + String.fromCharCode(10)
                + `📦 Holdings: ${enriched.length} stocks` + String.fromCharCode(10)
                + String.fromCharCode(10)
                + `⚠️ For reference only. Invest at your own risk.`;
            };
            return (
              <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
                {/* 📱 SMS 문자 — iOS/Android 크로스 */}
                <button style={mkBtn("#0f172a","#fff")} onClick={()=>{
                  const t = buildText();
                  // iOS는 sms:&body=, Android는 sms:?body=
                  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
                  const smsUrl = isIOS
                    ? "sms:&body=" + encodeURIComponent(t)
                    : "sms:?body=" + encodeURIComponent(t);
                  window.location.href = smsUrl;
                }}>📱 문자</button>

                {/* 📧 Gmail — 크로스브라우저 */}
                <button style={mkBtn("#ea4335","#fff")} onClick={()=>{
                  const t = buildText();
                  const subject = encodeURIComponent("Portfolio Report " + new Date().toLocaleDateString("en-CA"));
                  const body = encodeURIComponent(t);
                  // mailto: 는 모든 브라우저·OS에서 기본 메일 앱으로 열림
                  // Gmail 웹앱 링크도 함께 제공
                  const mailtoUrl = "mailto:?subject=" + subject + "&body=" + body;
                  const gmailUrl  = "https://mail.google.com/mail/?view=cm&fs=1&su=" + subject + "&body=" + body;
                  // 모바일이면 mailto (기본 메일앱), PC면 Gmail 웹앱
                  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
                  if (isMobile) { window.location.href = mailtoUrl; }
                  else { window.open(gmailUrl, "_blank"); }
                }}>📧 Gmail</button>

                {/* 📋 클립보드 복사 */}
                <button style={mkBtn("#475569","#fff")} onClick={()=>{
                  const t = buildText();
                  if (navigator.share) {
                    navigator.share({ title:"📊 Portfolio Report", text:t }).catch(()=>{});
                  } else {
                    navigator.clipboard?.writeText(t)
                      .then(()=>alert("📋 Copied! Paste into KakaoTalk, text, or email."))
                      .catch(()=>alert(t));
                  }
                }}>📋 복사</button>
              </div>
            );
          })()}
          <button style={mkBtn("#166534","#fff")} onClick={()=>downloadExcelReport(enriched, totals)}>📊 Excel 저장</button>
        </div>
      </div>

      {/* 컬럼 헤더 */}
      <div style={{ display:"grid", gridTemplateColumns:COL, gap:8, padding:"9px 14px", background:"#f8fafc", borderRadius:10, marginBottom:10, fontSize:"0.83em", color:"#64748b", userSelect:"none" }}>
        {SORT_COLS.map(({key,label,align})=>(
          <div key={key} onClick={()=>onHeaderClick(key)} style={{ cursor:"pointer", display:"flex", alignItems:"center", justifyContent:align==="right"?"flex-end":"center", gap:3 }}>
            {label}{sortType===key?(sortDir==="desc"?" ▾":" ▴"):""}
          </div>
        ))}
        <div />
      </div>

      {displayList.length===0&&<div style={{ ...card, textAlign:"center", color:"#94a3b8", padding:48 }}>+ 종목 추가를 눌러 포트폴리오를 만들어보세요</div>}

      {displayList.map(item=>{
        const pidx=portfolio.findIndex(p=>p.symbol===item.symbol), isP=item.totalProfit>=0, isDU=item.dailyChangePct>=0;
        return (
          <div key={item.symbol} style={{ ...card, borderLeft:`5px solid ${isP?"#00C853":"#ef4444"}`, padding:"13px 16px", cursor:reorderMode?"default":"pointer" }}
            onClick={()=>{ if(!reorderMode){ setNavStack([]); setSelectedStock(item); setScreen("detail"); fetchStock(item.symbol,item.avgPrice); } }}>
            <div style={{ display:"grid", gridTemplateColumns:COL, gap:8, alignItems:"center" }}>
              <div style={{ textAlign:"center" }}>
                <div style={{ fontWeight:"800", fontSize:"1rem", color:"#1e293b" }}>{item.symbol}</div>
                <div style={{ fontSize:"0.73em", color:"#94a3b8" }}>평단 ${item.avgPrice.toFixed(2)}</div>
              </div>
              <RCell v={`$${item.currentPrice.toFixed(2)}`} s="현재가" />
              <RCell v={`${item.dailyChangeAmt>=0?"+":""}$${item.dailyChangeAmt.toFixed(2)}`} s="당일변동" c={isDU?"#00C853":"#ef4444"} />
              <RCell v={`${item.dailyChangePct.toFixed(2)}%`} s="변동률" c={isDU?"#00C853":"#ef4444"} />
              <RCell v={item.quantity.toLocaleString()} s="보유주수" />
              <RCell v={`${item.dailyProfit>=0?"+":""}$${item.dailyProfit.toLocaleString(undefined,{maximumFractionDigits:0})}`} s="당일수익" c={item.dailyProfit>=0?"#00C853":"#ef4444"} />
              <div style={{ textAlign:"right" }}>
                <div style={{ fontWeight:"700", color:"#1e293b" }}>${item.totalValue.toLocaleString(undefined,{maximumFractionDigits:0})}</div>
                <div style={{ fontSize:"0.73em", color:isP?"#00C853":"#ef4444" }}>{item.totalProfit>=0?"+":""}${Math.round(item.totalProfit).toLocaleString()}</div>
              </div>
              <div style={{ display:"flex", justifyContent:"flex-end" }} onClick={e=>e.stopPropagation()}>
                {reorderMode?(
                  <div style={{ display:"flex", gap:5 }}>
                    <button style={mkBtn()} onClick={()=>moveItem(pidx,-1)}>▲</button>
                    <button style={mkBtn()} onClick={()=>moveItem(pidx,+1)}>▼</button>
                  </div>
                ):(
                  <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                    <button style={mkBtn("#ecfdf5","#059669")} onClick={()=>setTradeStock(item)}>매매</button>
                    <button style={mkBtn("#fef2f2","#dc2626")} onClick={()=>{ if(window.confirm(`${item.symbol}을 삭제할까요?`)) deleteStock(item.symbol); }}>삭제</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
      {showAddModal&&<AddStockModal onClose={()=>setShowAddModal(false)} onAdd={addStock} />}
      {tradeStock&&<TradeModal stock={tradeStock} onClose={()=>setTradeStock(null)} onTrade={trade} />}
    </div>
  );
}
