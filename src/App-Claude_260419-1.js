import React, { useState, useEffect, useRef } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS, LineElement, CategoryScale, LinearScale,
  PointElement, Legend, Tooltip, Filler,
} from "chart.js";
ChartJS.register(LineElement, CategoryScale, LinearScale, PointElement, Legend, Tooltip, Filler);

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
  // 섹터/심리
  { label:"SOX",         ticker:"^SOX",    desc:"필라델피아 반도체 지수", color:"#a855f7", prefix:"",  icon:"💎",
    explain:"엔비디아·TSMC·AMD 등 반도체 30개 기업 지수입니다. 나스닥보다 먼저 움직여 기술주 방향을 미리 알 수 있습니다.",
    up:"반도체 업종 전체가 강세 — 기술주에 긍정적입니다.", down:"반도체 업종 전반 하락 압력 — 기술주 종목들도 함께 내려올 수 있습니다." },
  { label:"TNX",         ticker:"^TNX",    desc:"미 국채 10년물 금리",   color:"#ef4444", prefix:"",  icon:"📈",
    explain:"금리가 오르면 안전한 채권이 매력적이 되어 기술주에서 돈이 빠져나갑니다.",
    up:"⚠️ 금리 상승 — 기술주 하락 압력 증가. 지수가 오르는데 금리도 오르면 기술주가 곧 꺾일 수 있습니다.", down:"금리 하락 — 기술주·성장주에 우호적. 주식시장으로 자금 유입 가능성 높습니다." },
  { label:"Fear&Greed",  ticker:"",        desc:"공포와 탐욕 지수",      color:"#f59e0b", prefix:"",  icon:"🧠",
    explain:"CNN 0~100 지수. 0~25 극단공포(매수 기회), 75~100 극단탐욕(매도 주의)입니다. Mock 데이터입니다.",
    up:"탐욕 구간 — 시장 과열. 신규 진입보다 보유 비중 조절을 고려하세요.", down:"공포 구간 — 침체 상태. 우량 종목 분할 매수 기회일 수 있습니다." },
  { label:"VIX",         ticker:"^VIX",    desc:"시장 공포지수",         color:"#dc2626", prefix:"",  icon:"😨",
    explain:"투자자 공포심 지수. 20 이하 안정, 30 이상 공포, 40 이상 극단 공포입니다.",
    up:"시장 불안 신호. VIX 극단적 고점은 오히려 반등 신호이기도 합니다.", down:"시장 안정 — 주가 상승에 우호적입니다." },
  // 시장 지수
  { label:"NASDAQ",      ticker:"^IXIC",   desc:"미국 기술주 지수",      color:"#2962FF", prefix:"",  icon:"🖥️",
    explain:"애플·MS·엔비디아 등 기술주 지수. 기술주 투자자에게 가장 중요한 지표입니다.",
    up:"기술주 전반 긍정적 신호입니다.", down:"기술주 전반 하락 압력을 받습니다." },
  { label:"S&P 500",     ticker:"^GSPC",   desc:"미국 500대 기업 지수",  color:"#00C853", prefix:"",  icon:"🇺🇸",
    explain:"미국 500대 기업 지수로 미국 주식시장 전체 건강을 보는 대표 지표입니다.",
    up:"미국 경제 전반 긍정 신호입니다.", down:"미국 경제 전반 불안을 나타냅니다." },
  { label:"KOSPI 🇰🇷",   ticker:"^KS11",   desc:"한국 종합주가지수",     color:"#3b82f6", prefix:"",  icon:"🇰🇷",
    explain:"한국 주식시장 전체 지수입니다. 삼성전자·SK하이닉스 등 한국 대표 기업이 포함됩니다.",
    up:"한국 시장 강세 — 글로벌 경기 회복 기대감을 반영합니다.", down:"한국 시장 약세 — 글로벌 위험 회피 심리를 반영합니다." },
  // 통화/에너지
  { label:"USD/CAD 🇨🇦", ticker:"CAD=X",   desc:"미국/캐나다 달러 환율", color:"#0ea5e9", prefix:"",  icon:"🇨🇦",
    explain:"USD/CAD 상승 = 달러 강세. 환전·주유소 유류비 계산 시 매일 확인하세요.",
    up:"달러 강세 → 미국 주식 CAD 환산 가치 상승. 미국 주식 보유자에게 유리합니다.", down:"달러 약세 → 미국 주식 CAD 환산 가치 하락. 환차손 주의입니다." },
  { label:"Brent Oil ⛽", ticker:"BZ=F",   desc:"브렌트유 국제 원유",    color:"#78716c", prefix:"$", icon:"⛽",
    explain:"국제 유가 기준인 브렌트유입니다. 가스 스테이션 유류비·글로벌 물가에 직결됩니다.",
    up:"유가 상승 — 에너지 기업 긍정, 물가 상승으로 기술주엔 부정적일 수 있습니다.", down:"유가 하락 — 물가 하락으로 기술·소비재 기업에 긍정적입니다." },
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
    "SOX":"4,820","TNX":"4.42","Fear&Greed":"62","VIX":"16.8",
    "NASDAQ":"17,850","S&P 500":"5,180","KOSPI 🇰🇷":"2,680",
    "USD/CAD 🇨🇦":"1.362","Brent Oil ⛽":"85.40","Bitcoin":"68,500",
  };
  const downList = ["VIX","Brent Oil ⛽"];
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
// 공통 상세 차트 화면 (주식 & 시장 지표 공용)
// ─────────────────────────────────────────────────────────────
const DetailChartScreen = ({ title, subtitle, color, ticker, stockData, isMock, cacheAge, selectedStock, onBack, isMarket, volumes, highs, lows }) => {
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
      <button style={backBtn} onClick={onBack}>⬅ 돌아가기</button>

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
            <div style={{ marginTop:14, maxWidth:340 }}>
              <div style={{ fontSize:"0.7em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase", marginBottom:4 }}>지지-저항 포지션 ({posPct.toFixed(0)}%)</div>
              <div style={barWrap}><div style={barFill(posPct,posPct>=75?"#ef4444":posPct<=25?"#00C853":"#FFAB00")} /></div>
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.7em", color:"#94a3b8", marginTop:3 }}>
                <span>지지 ${support.toFixed(0)}</span><span>저항 ${resistance.toFixed(0)}</span>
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
                <div style={{ fontSize:"0.72em", color:"#6366f1", background:"#ede9fe", padding:"4px 10px", borderRadius:6, fontWeight:"600" }}>
                  라이벌: {meta.rivals.join(" · ")}
                </div>
              )}
              <a href={`https://www.google.com/search?q=${encodeURIComponent(meta.searchName + " 주가 전망")}`} target="_blank" rel="noopener noreferrer"
                style={{ fontSize:"0.72em", color:"#fff", background:"#4338ca", padding:"4px 10px", borderRadius:6, fontWeight:"600", textDecoration:"none" }}>
                🔍 팩트 체크
              </a>
              <a href={`https://www.google.com/search?q=${encodeURIComponent(meta.searchName + " 최신 뉴스")}`} target="_blank" rel="noopener noreferrer"
                style={{ fontSize:"0.72em", color:"#fff", background:"#0ea5e9", padding:"4px 10px", borderRadius:6, fontWeight:"600", textDecoration:"none" }}>
                📰 최신 뉴스
              </a>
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

      {/* RSI */}
      <div style={card}>
        <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>📈 과열 온도계 (RSI) — <span style={{ color:rsi>=90?"#7c3aed":rsi<30?"#00C853":rsi>70?"#ef4444":"#2962FF", fontSize:"1.1em" }}>{rsi}</span>
          {rsi>=90&&<span style={{ fontSize:"0.6em", background:"#7c3aed", color:"#fff", padding:"2px 6px", borderRadius:5, marginLeft:6, fontWeight:"700" }}>🔥 초과열</span>}
          {rsi>=70&&rsi<90&&<span style={{ fontSize:"0.6em", background:"#ef4444", color:"#fff", padding:"2px 6px", borderRadius:5, marginLeft:6, fontWeight:"700" }}>과열</span>}
          {rsi<=30&&<span style={{ fontSize:"0.6em", background:"#00C853", color:"#fff", padding:"2px 6px", borderRadius:5, marginLeft:6, fontWeight:"700" }}>세일중</span>}
        </h4>
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>🟢 30 이하 = 물건값 바닥 세일 · 🔴 70 이상 = 숨이 턱밑까지 차오른 상태 · 🟣 90 이상 = 기계 터지기 직전 초과열</div>
        <div style={{ position:"relative", marginBottom:18 }}>
          <div style={{ height:26, borderRadius:99, background:"linear-gradient(to right,#00C853 0%,#00C853 30%,#FFAB00 30%,#FFAB00 70%,#ef4444 70%,#ef4444 100%)" }}>
            <div style={{ position:"absolute", left:`calc(${Math.min(96,Math.max(4,rsi))}% - 13px)`, top:-3, width:26, height:32, background:"#1e293b", borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center", boxShadow:"0 2px 8px rgba(0,0,0,0.3)" }}>
              <span style={{ color:"#fff", fontSize:"0.66em", fontWeight:"800" }}>{rsi}</span>
            </div>
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.7em", color:"#94a3b8", marginTop:7 }}>
            <span>0</span><span style={{ color:"#00C853" }}>30(세일)</span><span>50(정상)</span><span style={{ color:"#ef4444" }}>70(과열)</span><span style={{ color:"#7c3aed" }}>90(초과열)</span>
          </div>
        </div>
        <div style={{ height:120 }}>
          <Line data={{ labels:dtSl, datasets:[
            {label:"과매수(70)",data:Array(dtSl.length).fill(70),borderColor:"#ef4444",borderDash:[4,4],borderWidth:1.5,pointRadius:0},
            {label:"RSI",data:rsiSl,borderColor:"#2962FF",borderWidth:2,pointRadius:0,tension:0.3},
            {label:"과매도(30)",data:Array(dtSl.length).fill(30),borderColor:"#00C853",borderDash:[4,4],borderWidth:1.5,pointRadius:0},
          ]}} options={{ ...chartBase, scales:{x:xAxis,y:{min:0,max:100,...yRight,ticks:{font:{size:9},stepSize:25}}} }} />
        </div>
        <div style={{ ...iBox, color:rsi<30?"#166534":rsi>70?"#991b1b":"#92400e", background:rsi<30?"#f0fdf4":rsi>70?"#fef2f2":"#fefce8" }}>
          {rsi>=90 && `🟣 RSI ${rsi} — 기계가 터지기 직전인 초과열 상태입니다! 지금 당장 일부를 파세요. 이 수준에서는 언제 급락해도 이상하지 않습니다.`}
          {rsi>=70 && rsi<90 && `🔴 RSI ${rsi} — 숨이 턱밑까지 차서 헐떡이는 상태입니다. 신규 매수는 자제하고, 보유자는 이익 실현을 고려하세요.`}
          {rsi>30 && rsi<70 && `📊 RSI ${rsi} — 정상 체온 구간입니다. 과열도 냉각도 아닌 안정적인 상태입니다.`}
          {rsi<=30 && `🟢 RSI ${rsi} — 물건값이 바닥까지 떨어진 세일 기간입니다! 분할 매수를 시작하기 좋은 구간입니다. 단, 더 떨어질 수도 있으니 한꺼번에 사지 마세요.`}
        </div>
      </div>

      {/* MACD */}
      <div style={card}>
        <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>📊 MACD</h4>
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>🔵 MACD가 🟠 Signal 위 = 매수신호</div>
        <div style={{ display:"flex", gap:10, marginBottom:14, flexWrap:"wrap" }}>
          {[{label:"MACD",value:macd.macd,color:macd.macd>macd.signal?"#00C853":"#ef4444",bg:macd.macd>macd.signal?"#f0fdf4":"#fef2f2"},{label:"Signal",value:macd.signal,color:"#1e293b",bg:"#f8fafc"},{label:"Histogram",value:macd.hist,color:macd.hist>0?"#00C853":"#ef4444",bg:macd.hist>0?"#f0fdf4":"#fef2f2"}].map(({label,value,color,bg})=>(
            <div key={label} style={{ flex:1, padding:"10px 14px", background:bg, borderRadius:10, textAlign:"center", minWidth:80 }}>
              <div style={{ fontSize:"0.7em", color:"#94a3b8", fontWeight:"600", marginBottom:3 }}>{label}</div>
              <div style={{ fontWeight:"800", color, fontSize:"1.05em" }}>{value}</div>
            </div>
          ))}
        </div>
        <div style={{ height:150 }}>
          <Line data={{ labels:dtSl, datasets:[
            {label:"MACD",data:macdLineSl.map(v=>parseFloat(v.toFixed(2))),borderColor:"#2962FF",borderWidth:2,pointRadius:0,tension:0.3},
            {label:"Signal",data:signalSl.map(v=>parseFloat(v.toFixed(2))),borderColor:"#FFAB00",borderWidth:1.5,pointRadius:0,tension:0.3},
            {label:"기준(0)",data:Array(dtSl.length).fill(0),borderColor:"#ccc",borderWidth:1,borderDash:[4,4],pointRadius:0},
          ]}} options={{ ...chartBase, scales:{x:xAxis,y:yRight} }} />
        </div>
        <div style={{ ...iBox, color:macd.macd>macd.signal?"#166534":"#991b1b", background:macd.macd>macd.signal?"#f0fdf4":"#fef2f2" }}>
          {macd.macd>macd.signal?`✅ MACD(${macd.macd}) > Signal(${macd.signal}) — 상승 추세`:`⚠️ MACD(${macd.macd}) < Signal(${macd.signal}) — 하락 추세`}
        </div>
      </div>

      {/* 볼린저 밴드 */}
      <div style={card}>
        <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>🎯 볼린저 밴드</h4>
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>회색 안전구간 = 주가의 정상 체온 범위 · 상단 돌파 = 열이 너무 오른 상태 · 하단 이탈 = 너무 많이 내려온 세일 기간</div>
        <div style={{ display:"flex", gap:10, marginBottom:14, flexWrap:"wrap" }}>
          {[{label:"상단(천장)",value:`$${uBB.toFixed(2)}`,color:"#ef4444",bg:"#fef2f2"},{label:"중앙(20일선)",value:`$${ma20[ma20.length-1]?.toFixed(2)??"—"}`,color:"#2962FF",bg:"#eff6ff"},{label:"하단(바닥)",value:`$${lBB.toFixed(2)}`,color:"#00C853",bg:"#f0fdf4"}].map(({label,value,color,bg})=>(
            <div key={label} style={{ flex:1, padding:"10px 14px", background:bg, borderRadius:10, textAlign:"center", minWidth:80 }}>
              <div style={{ fontSize:"0.7em", color:"#94a3b8", fontWeight:"600", marginBottom:3 }}>{label}</div>
              <div style={{ fontWeight:"800", color, fontSize:"1.05em" }}>{value}</div>
            </div>
          ))}
        </div>
        <div style={{ height:170 }}>
          <Line data={{ labels:dtSl, datasets:[
            {label:"상단(과열)",data:uBBSl,borderColor:"#D50000",borderWidth:1.5,borderDash:[4,4],pointRadius:0,fill:false},
            {label:"정상범위",data:lBBSl,borderColor:"#00C853",borderWidth:1.5,borderDash:[4,4],pointRadius:0,fill:"-2",backgroundColor:"rgba(148,163,184,0.12)"},
            {label:"가격",data:sl,borderColor:color||"#2962FF",borderWidth:2.5,pointRadius:0,tension:0.2,fill:false},
            {label:"중앙(20일)",data:ma20Sl,borderColor:"#FFAB00",borderWidth:1,pointRadius:0,borderDash:[2,2]},
          ]}} options={{ ...chartBase, scales:{x:xAxis,y:yDollar} }} />
        </div>
        <div style={{ ...iBox, color:price>=uBB?"#991b1b":price<=lBB?"#166534":"#1e40af", background:price>=uBB?"#fef2f2":price<=lBB?"#f0fdf4":"#eff6ff" }}>
          {price>=uBB && `🚨 상단 천장($${uBB.toFixed(2)}) 돌파! 주가가 정상 체온을 훨씬 넘어 열이 펄펄 끓는 상태입니다. 보유자는 일부 익절, 신규 진입은 자제하세요.`}
          {price<=lBB && `🔥 하단 바닥($${lBB.toFixed(2)}) 이탈! 주가가 정상보다 너무 많이 내려온 세일 기간입니다. 분할 매수 기회이지만 한꺼번에 사지 마세요.`}
          {price>lBB && price<uBB && `✅ 정상 체온 구간($${lBB.toFixed(2)} ~ $${uBB.toFixed(2)}) 안에 있습니다. 과열도 과냉각도 아닌 안정적인 흐름입니다.`}
        </div>
      </div>

      {/* 매물대 (Volume Profile) — 3기간 탭 */}
      <VolumeProfileCard
        price={price}
        vpShort={vpShort}
        vpMid={vpMid}
        vpLong={vpLong}
      />

      {/* 지표 설명 (시장 화면만) */}
      {isMarket && (() => {
        const mi = MARKET_ITEMS.find(m=>m.ticker===ticker);
        if (!mi) return null;
        return (
          <div style={{ ...card, borderLeft:`5px solid ${mi.color}` }}>
            <h4 style={{ margin:"0 0 12px", color:"#1e293b" }}>📖 {mi.label} 이란?</h4>
            <div style={{ fontSize:"0.88em", color:"#475569", lineHeight:1.8, marginBottom:12, padding:"12px 16px", background:"#f0f9ff", borderRadius:10, borderLeft:"4px solid #2962FF" }}>
              {mi.explain}
            </div>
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
  const onHeaderClick=(col)=>{
    if (sortType===col){if(sortDir==="desc")setSortDir("asc");else{setSortType(null);setSortDir("desc");}}
    else{setSortType(col);setSortDir("desc");}
  };

  // ── 시장 지표 상세 화면 ──────────────────────────────────
  if (screen==="market") {
    if (marketLoading) return (
      <div style={{ padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif" }}>
        <button style={backBtn} onClick={()=>setScreen("dashboard")}>⬅ 돌아가기</button>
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
        onBack={()=>setScreen("dashboard")}
        isMarket={true}
        volumes={marketData?.volumes||[]}
        highs={marketData?.highs||marketData?.closes||[]}
        lows={marketData?.lows||marketData?.closes||[]}
      />
    );
  }

  // ── 주식 상세 화면 ───────────────────────────────────────
  if (screen==="detail") {
    if (loading) return (
      <div style={{ padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif" }}>
        <button style={backBtn} onClick={()=>setScreen("dashboard")}>⬅ 돌아가기</button>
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
        onBack={()=>setScreen("dashboard")}
        isMarket={false}
        volumes={stockData?.volumes||[]}
        highs={stockData?.highs||stockData?.closes||[]}
        lows={stockData?.lows||stockData?.closes||[]}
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
            <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:6 }}>
              {MARKET_SUMMARY.map(m => {
                const isTNXWarn = m.label==="TNX" && m.isUp;
                const isVIXHigh = m.label==="VIX" && parseFloat(m.value)>=30;
                return (
                  <div key={m.label}
                    onClick={()=>{ if(m.ticker){ setSelectedMarket(m); setScreen("market"); fetchMarket(m); } }}
                    style={{ cursor:m.ticker?"pointer":"default", padding:"8px 10px", borderRadius:8, background:"rgba(255,255,255,0.05)", border:`1px solid ${m.isUp?"rgba(74,222,128,0.18)":"rgba(248,113,113,0.18)"}`, transition:"background 0.15s", position:"relative" }}
                    onMouseEnter={e=>{ if(m.ticker) e.currentTarget.style.background="rgba(255,255,255,0.11)"; }}
                    onMouseLeave={e=>{ if(m.ticker) e.currentTarget.style.background="rgba(255,255,255,0.05)"; }}
                  >
                    {/* 경고 배지 */}
                    {isTNXWarn && <div style={{ position:"absolute", top:-5, right:2, background:"#ef4444", color:"#fff", fontSize:"0.5em", fontWeight:"800", padding:"1px 4px", borderRadius:3, whiteSpace:"nowrap", lineHeight:1.4 }}>⚠️ 기술주주의</div>}
                    {isVIXHigh && <div style={{ position:"absolute", top:-5, right:2, background:"#dc2626", color:"#fff", fontSize:"0.5em", fontWeight:"800", padding:"1px 4px", borderRadius:3, lineHeight:1.4 }}>🚨 공포</div>}
                    {/* 아이콘 + 지표명 */}
                    <div style={{ display:"flex", alignItems:"center", gap:4, marginBottom:4 }}>
                      <span style={{ fontSize:"0.7em" }}>{m.icon}</span>
                      <span style={{ fontSize:"0.65em", color:"#94a3b8", fontWeight:"600", overflow:"hidden", whiteSpace:"nowrap", textOverflow:"ellipsis" }}>{m.label}</span>
                    </div>
                    {/* 현재가 */}
                    <div style={{ fontWeight:"800", fontSize:"0.92em", color:"#f1f5f9", letterSpacing:"-0.01em", marginBottom:2 }}>{m.value}</div>
                    {/* 등락률 */}
                    <div style={{ fontSize:"0.72em", fontWeight:"700", color:m.isUp?"#4ade80":"#f87171" }}>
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
            <div style={{ fontSize:"0.75em", fontWeight:"700", color:"#94a3b8", textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:10 }}>🏆 포트폴리오 RSI 랭킹 — 지금 당장 주목할 종목</div>
            <div style={{ display:"flex", gap:12, flexWrap:"wrap" }}>
              <div style={{ flex:1, minWidth:150, background:"rgba(239,68,68,0.15)", border:"1px solid rgba(239,68,68,0.3)", borderRadius:10, padding:"10px 14px" }}>
                <div style={{ fontSize:"0.68em", color:"#f87171", fontWeight:"700", marginBottom:4 }}>🔥 가장 뜨거운 종목 (매도 주의)</div>
                <div style={{ fontSize:"1.3em", fontWeight:"900", color:"#fff" }}>{hottest.symbol}</div>
                <div style={{ fontSize:"0.8em", color:"#f87171", marginTop:2 }}>RSI {hottest.rsi} — {hottest.rsi >= 70 ? "과열! 일부 익절 고려" : "상승 모멘텀 강함"}</div>
              </div>
              <div style={{ flex:1, minWidth:150, background:"rgba(0,200,83,0.15)", border:"1px solid rgba(0,200,83,0.3)", borderRadius:10, padding:"10px 14px" }}>
                <div style={{ fontSize:"0.68em", color:"#4ade80", fontWeight:"700", marginBottom:4 }}>🧊 가장 차가운 종목 (매수 기회)</div>
                <div style={{ fontSize:"1.3em", fontWeight:"900", color:"#fff" }}>{coldest.symbol}</div>
                <div style={{ fontSize:"0.8em", color:"#4ade80", marginTop:2 }}>RSI {coldest.rsi} — {coldest.rsi <= 30 ? "세일 중! 분할 매수 고려" : "하락 압력 있음"}</div>
              </div>
              <div style={{ flex:1, minWidth:150, background:"rgba(255,255,255,0.05)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"10px 14px" }}>
                <div style={{ fontSize:"0.68em", color:"#94a3b8", fontWeight:"700", marginBottom:6 }}>전체 RSI 순위</div>
                {[...withRSI].sort((a,b)=>b.rsi-a.rsi).map(s=>(
                  <div key={s.symbol} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:3 }}>
                    <span style={{ fontSize:"0.78em", fontWeight:"700", color:"#e2e8f0" }}>{s.symbol}</span>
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
            onClick={()=>{ if(!reorderMode){ setSelectedStock(item); setScreen("detail"); fetchStock(item.symbol,item.avgPrice); } }}>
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
