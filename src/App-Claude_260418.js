import React, { useState, useEffect, useRef } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  LineElement,
  CategoryScale,
  LinearScale,
  PointElement,
  Legend,
  Tooltip,
  Filler,
} from "chart.js";
ChartJS.register(LineElement, CategoryScale, LinearScale, PointElement, Legend, Tooltip, Filler);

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
const setCache = (sym, closes, dates) => {
  try { localStorage.setItem("cache_" + sym, JSON.stringify({ ts: Date.now(), closes, dates, isMock: false })); } catch {}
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

const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
const getMA = (arr, p) => arr.map((_, i) => i < p - 1 ? null : avg(arr.slice(i - p + 1, i + 1)));
const ema = (arr, p) => {
  const k = 2 / (p + 1);
  return arr.reduce((acc, v, i) => i === 0 ? [v] : [...acc, v * k + acc[i-1] * (1 - k)], []);
};
const calcRSI = (closes) => closes.map((_, i) => {
  if (i < 14) return null;
  let g = 0, l = 0;
  for (let j = i - 13; j <= i; j++) { const d = closes[j] - closes[j-1]; if (d > 0) g += d; else l -= d; }
  return l === 0 ? 100 : parseFloat((100 - 100 / (1 + g / l)).toFixed(2));
});

// 주봉 계산: 일봉 데이터를 주별로 그룹핑
const toWeekly = (closes, dates) => {
  const weeks = {};
  dates.forEach((d, i) => {
    const date = new Date(d);
    const day = date.getDay();
    const diff = date.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(date.setDate(diff)).toISOString().split("T")[0];
    if (!weeks[monday]) weeks[monday] = [];
    weeks[monday].push(closes[i]);
  });
  const wDates = Object.keys(weeks).sort();
  const wCloses = wDates.map(d => weeks[d][weeks[d].length - 1]);
  return { closes: wCloses, dates: wDates };
};

const calcMetrics = (c) => {
  const ma20 = getMA(c, 20), ma50 = getMA(c, 50), ma200 = getMA(c, 200);
  const std20 = c.map((_, i) => {
    if (i < 19) return null;
    const s = c.slice(i - 19, i + 1), m = avg(s);
    return Math.sqrt(s.reduce((a, v) => a + (v-m)**2, 0) / 20);
  });
  const upperBB = ma20.map((v, i) => v !== null ? v + 2 * std20[i] : null);
  const lowerBB = ma20.map((v, i) => v !== null ? v - 2 * std20[i] : null);
  const rsiSeries = calcRSI(c);
  const e12 = ema(c, 12), e26 = ema(c, 26);
  const macdLine = e12.map((v, i) => v - (e26[i] || 0));
  const signalLine = ema(macdLine, 9);
  const last = c.length - 1;
  const mv = parseFloat((macdLine[last] || 0).toFixed(2));
  const sv = parseFloat((signalLine[last] || 0).toFixed(2));
  return {
    closes: c, ma20, ma50, ma200, upperBB, lowerBB,
    rsi: rsiSeries[last] ?? 50, rsiSeries,
    macd: { macd: mv, signal: sv, hist: parseFloat((mv - sv).toFixed(2)) },
    macdLine, signalLine,
    price: c[last], prevPrice: c[last - 1] || c[last],
  };
};

const getAdvice = (d) => {
  if (!d) return null;
  const { rsi, macd, ma20, ma50, price, upperBB, lowerBB } = d;
  let sc = 0;
  const uBB = upperBB[upperBB.length-1], lBB = lowerBB[lowerBB.length-1];
  if (price <= lBB) sc += 2; else if (price >= uBB) sc -= 2;
  if (rsi < 35) sc += 2; else if (rsi < 50) sc += 1; else if (rsi > 70) sc -= 2;
  if (macd.macd > macd.signal) sc += 1.5; else sc -= 1.5;
  if (ma20[ma20.length-1] > ma50[ma50.length-1]) sc += 1; else sc -= 1;
  if (sc >= 4)   return { text:"강력 매수", color:"#00C853", bg:"#e8f5e9", emoji:"🔥", action:"분할 매수 권장",    summary:"모든 지표가 바닥 신호" };
  if (sc >= 1.5) return { text:"매수 우세", color:"#2962FF", bg:"#e3f2fd", emoji:"✅", action:"홀딩 또는 분할매수", summary:"상승 신호 우세" };
  if (sc > -1.5) return { text:"관망",      color:"#FFAB00", bg:"#fff8e1", emoji:"🟡", action:"분할 진입 권장",    summary:"방향성 불명확" };
  return           { text:"매수 보류", color:"#D50000", bg:"#ffebee", emoji:"❌", action:"지지 확인 후 진입",  summary:"하락 압력 우세" };
};

const mockData = (base = 150) => {
  let cur = base; const closes = [], dates = [], today = new Date();
  for (let i = 2520; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    dates.push(d.toISOString().split("T")[0]);
    cur += (Math.random() - 0.48) * cur * 0.02;
    closes.push(Math.abs(cur));
  }
  return { closes, dates };
};

const DEFAULT_PORTFOLIO = [
  { symbol:"AAPL", avgPrice:150, quantity:10, currentPrice:150, prevPrice:150 },
  { symbol:"MSFT", avgPrice:300, quantity:5,  currentPrice:300, prevPrice:300 },
  { symbol:"TSLA", avgPrice:700, quantity:2,  currentPrice:700, prevPrice:700 },
];

const MARKET_SUMMARY = [
  { label:"NASDAQ",  value:"14,200",  change:"+1.03%" },
  { label:"S&P 500", value:"4,500",   change:"+0.74%" },
  { label:"Dow",     value:"33,400",  change:"+0.50%" },
  { label:"VIX",     value:"18.2",    change:"-4.5%"  },
  { label:"Bitcoin", value:"$62,300", change:"+1.8%"  },
  { label:"USD/CAD", value:"1.35",    change:"+0.12%" },
  { label:"WTI Oil", value:"$82.10",  change:"-0.6%"  },
];

const PERIODS = [{v:22,l:"1M"},{v:66,l:"3M"},{v:252,l:"1Y"},{v:504,l:"2Y"}];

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

const card    = { background:"#fff", padding:20, borderRadius:14, boxShadow:"0 2px 12px rgba(0,0,0,0.06)", marginBottom:14 };
const iBox    = { padding:"12px 16px", background:"#f8fafc", borderRadius:10, marginTop:12, border:"1px solid #e9edf2", fontSize:"0.87em", color:"#475569" };
const barWrap = { height:12, background:"#e9edf2", borderRadius:99, overflow:"hidden", marginTop:4 };
const barFill = (pct, color) => ({ width:`${Math.max(0,Math.min(100,pct))}%`, height:"100%", background:color, borderRadius:99, transition:"width 400ms ease" });
const mkBtn   = (bg="#f8fafc", color="#374151") => ({ padding:"7px 14px", borderRadius:8, border:"1.5px solid #e2e8f0", background:bg, color, cursor:"pointer", fontSize:"0.85em", fontWeight:"600", fontFamily:"inherit" });
const backBtn = { padding:"8px 16px", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#fff", cursor:"pointer", fontSize:"0.88em", fontWeight:"600", fontFamily:"inherit", color:"#374151" };
const PLbl    = {22:"1개월",66:"3개월",252:"1년",504:"2년"};

const chartBase = {
  responsive:true, maintainAspectRatio:false, animation:false,
  plugins:{ legend:{position:"bottom",labels:{font:{size:10},boxWidth:14,padding:12}}, tooltip:{mode:"index",intersect:false} },
};
const xAxis   = { grid:{display:false}, ticks:{font:{size:9},maxTicksLimit:6,maxRotation:0} };
const yRight  = { position:"right", grid:{color:"rgba(0,0,0,0.04)"}, ticks:{font:{size:9}} };
const yDollar = { ...yRight, ticks:{...yRight.ticks, callback:(v)=>"$"+v} };
const overlay    = { position:"fixed", inset:0, background:"rgba(15,23,42,0.55)", backdropFilter:"blur(4px)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:1000, padding:16 };
const modalBox   = { background:"#fff", borderRadius:16, padding:26, width:"100%", maxWidth:400, boxShadow:"0 24px 60px rgba(0,0,0,0.2)" };
const lbl        = { display:"block", fontSize:"0.78em", fontWeight:"600", color:"#64748b", marginBottom:5, marginTop:13, textTransform:"uppercase", letterSpacing:"0.05em" };
const inp        = { width:"100%", padding:"10px 13px", borderRadius:9, border:"1.5px solid #e2e8f0", fontSize:"1rem", color:"#1e293b", background:"#f8fafc", boxSizing:"border-box", outline:"none", fontFamily:"inherit" };
const cancelBtn  = { flex:1, padding:"10px 0", borderRadius:9, border:"1.5px solid #e2e8f0", background:"#f8fafc", cursor:"pointer", fontSize:"0.95rem", color:"#64748b", fontFamily:"inherit" };
const confirmBtn = { flex:2, padding:"10px 0", borderRadius:9, border:"none", background:"#2962FF", color:"#fff", cursor:"pointer", fontSize:"0.95rem", fontWeight:"700", fontFamily:"inherit" };

const ChartToggleBtn = ({ label, active, color, onClick }) => (
  <button onClick={onClick} style={{
    padding:"5px 11px", borderRadius:7, border:`1.5px solid ${active ? color : "#e2e8f0"}`,
    background: active ? color : "#f8fafc",
    color: active ? "#fff" : "#374151",
    cursor:"pointer", fontWeight:"600", fontSize:"0.8em", fontFamily:"inherit",
    transition:"all 0.15s"
  }}>{label}</button>
);

const AddStockModal = ({ onClose, onAdd }) => {
  const [symbol, setSymbol] = useState(""), [avgPrice, setAvgPrice] = useState(""), [quantity, setQuantity] = useState(""), [err, setErr] = useState("");
  const ref = useRef();
  useEffect(() => { ref.current?.focus(); }, []);
  const submit = () => {
    const sym = symbol.trim().toUpperCase(), price = parseFloat(avgPrice), qty = parseInt(quantity, 10);
    if (!sym) return setErr("종목 기호를 입력하세요.");
    if (isNaN(price) || price <= 0) return setErr("유효한 평단가를 입력하세요.");
    if (isNaN(qty) || qty <= 0) return setErr("유효한 수량을 입력하세요.");
    onAdd({ symbol: sym, avgPrice: price, quantity: qty }); onClose();
  };
  return (
    <div style={overlay} onClick={onClose}>
      <div style={modalBox} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin:"0 0 18px", fontSize:"1.05rem", color:"#1e293b" }}>📌 종목 추가</h3>
        {err && <div style={{ color:"#D50000", fontSize:"0.83em", marginBottom:10, padding:"8px 12px", background:"#ffebee", borderRadius:8 }}>{err}</div>}
        <label style={lbl}>종목 기호</label>
        <input ref={ref} style={inp} value={symbol} onChange={(e)=>setSymbol(e.target.value.toUpperCase())} placeholder="AAPL" onKeyDown={(e)=>e.key==="Enter"&&submit()} />
        <label style={lbl}>평단가 ($)</label>
        <input style={inp} type="number" value={avgPrice} onChange={(e)=>setAvgPrice(e.target.value)} placeholder="150.00" onKeyDown={(e)=>e.key==="Enter"&&submit()} />
        <label style={lbl}>보유 수량</label>
        <input style={inp} type="number" value={quantity} onChange={(e)=>setQuantity(e.target.value)} placeholder="10" onKeyDown={(e)=>e.key==="Enter"&&submit()} />
        <div style={{ display:"flex", gap:10, marginTop:20 }}>
          <button style={cancelBtn} onClick={onClose}>취소</button>
          <button style={confirmBtn} onClick={submit}>추가</button>
        </div>
      </div>
    </div>
  );
};

const TradeModal = ({ stock, onClose, onTrade }) => {
  const [mode, setMode] = useState("매수"), [qty, setQty] = useState(""), [price, setPrice] = useState(stock?.currentPrice?.toFixed(2)||""), [err, setErr] = useState("");
  const submit = () => {
    const q = parseInt(qty, 10), p = parseFloat(price);
    if (isNaN(q) || q <= 0) return setErr("유효한 수량을 입력하세요.");
    if (isNaN(p) || p <= 0) return setErr("유효한 단가를 입력하세요.");
    if (mode === "매도" && q > stock.quantity) return setErr("보유 수량보다 많습니다.");
    onTrade(stock.symbol, mode, q, p); onClose();
  };
  return (
    <div style={overlay} onClick={onClose}>
      <div style={modalBox} onClick={(e)=>e.stopPropagation()}>
        <h3 style={{ margin:"0 0 4px", fontSize:"1.05rem", color:"#1e293b" }}>⚡ {stock?.symbol} 당일매매</h3>
        <p style={{ margin:"0 0 16px", fontSize:"0.83em", color:"#64748b" }}>보유: {stock?.quantity?.toLocaleString()}주 · 평단: ${stock?.avgPrice?.toFixed(2)}</p>
        {err && <div style={{ color:"#D50000", fontSize:"0.83em", marginBottom:10, padding:"8px 12px", background:"#ffebee", borderRadius:8 }}>{err}</div>}
        <div style={{ display:"flex", gap:8, marginBottom:14 }}>
          {["매수","매도"].map((m)=>(
            <button key={m} onClick={()=>setMode(m)} style={{ flex:1, padding:"9px 0", borderRadius:9, border:"none", cursor:"pointer", fontSize:"0.95rem", fontFamily:"inherit", background:mode===m?(m==="매수"?"#00C853":"#D50000"):"#f1f5f9", color:mode===m?"#fff":"#374151", fontWeight:mode===m?"700":"400" }}>{m}</button>
          ))}
        </div>
        <label style={lbl}>수량</label>
        <input style={inp} type="number" value={qty} onChange={(e)=>setQty(e.target.value)} placeholder="10" autoFocus />
        <label style={lbl}>체결 단가 ($)</label>
        <input style={inp} type="number" value={price} onChange={(e)=>setPrice(e.target.value)} placeholder="150.00" onKeyDown={(e)=>e.key==="Enter"&&submit()} />
        {qty && price && !isNaN(parseFloat(qty)) && !isNaN(parseFloat(price)) && (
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

const RCell = ({ v, s, c }) => (
  <div style={{ textAlign:"right" }}>
    <div style={{ fontWeight:"700", color:c||"#1e293b", fontSize:"0.93rem" }}>{v}</div>
    {s && <div style={{ fontSize:"0.72em", color:"#94a3b8" }}>{s}</div>}
  </div>
);

export default function App() {
  const [portfolio, setPortfolio] = useState(() => {
    try { const s = localStorage.getItem("stockpilot_v4"); if (s) return JSON.parse(s); } catch {}
    return DEFAULT_PORTFOLIO;
  });
  useEffect(() => { try { localStorage.setItem("stockpilot_v4", JSON.stringify(portfolio)); } catch {} }, [portfolio]);

  const [screen, setScreen]               = useState("dashboard");
  const [selectedStock, setSelectedStock] = useState(null);
  const [stockData, setStockData]         = useState(null);
  const [loading, setLoading]             = useState(false);
  const [showAddModal, setShowAddModal]   = useState(false);
  const [tradeStock, setTradeStock]       = useState(null);
  const [sortType, setSortType]           = useState(null);
  const [sortDir, setSortDir]             = useState("desc");
  const [reorderMode, setReorderMode]     = useState(false);
  const [chartPeriod, setChartPeriod]     = useState(252);

  // 차트 레이어 토글
  const [showDaily,   setShowDaily]   = useState(true);
  const [showWeekly,  setShowWeekly]  = useState(false);
  const [showMA20,    setShowMA20]    = useState(true);
  const [showMA50,    setShowMA50]    = useState(true);
  const [showMA200,   setShowMA200]   = useState(true);
  const [showBB,      setShowBB]      = useState(true);
  const [showSupRes,  setShowSupRes]  = useState(true);

  const fetchData = async (symbol, fallback = 150) => {
    setLoading(true);
    setStockData(null);

    // 1) 캐시 확인 (15분 유효)
    const cached = getCached(symbol);
    if (cached) {
      const metrics = calcMetrics(cached.closes);
      setStockData({ ...metrics, dates: cached.dates, isMock: false, cacheAge: cacheAgeStr(symbol) });
      setPortfolio(prev => prev.map(s => s.symbol === symbol ? { ...s, currentPrice: metrics.price, prevPrice: metrics.prevPrice } : s));
      setLoading(false);
      return;
    }

    // 2) Yahoo Finance (CORS 프록시 순서대로 시도)
    const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1d&range=2y`;
    const proxies = [
      `https://corsproxy.io/?${encodeURIComponent(yahooUrl)}`,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(yahooUrl)}`,
    ];

    for (const proxyUrl of proxies) {
      try {
        console.log("Yahoo 시도:", symbol);
        const res = await fetch(proxyUrl, { headers: { "Accept": "application/json" } });
        if (!res.ok) { console.warn("응답 실패:", res.status); continue; }
        const data = await res.json();
        const result = data?.chart?.result?.[0];
        if (!result) { console.warn("result 없음"); continue; }
        const timestamps = result.timestamp;
        const closes     = result.indicators?.quote?.[0]?.close;
        if (!timestamps || !closes) { console.warn("데이터 없음"); continue; }
        const paired = timestamps.map((ts, i) => ({
          date: new Date(ts * 1000).toISOString().split("T")[0],
          close: closes[i],
        })).filter(p => p.close !== null && p.close !== undefined && !isNaN(p.close));
        if (paired.length < 10) { console.warn("데이터 부족:", paired.length); continue; }
        const dates = paired.map(p => p.date);
        const cls   = paired.map(p => p.close);
        setCache(symbol, cls, dates);
        const metrics = calcMetrics(cls);
        setStockData({ ...metrics, dates, isMock: false, cacheAge: null });
        setPortfolio(prev => prev.map(s => s.symbol === symbol ? { ...s, currentPrice: metrics.price, prevPrice: metrics.prevPrice } : s));
        console.log("Yahoo 성공:", symbol, "최신가:", cls[cls.length - 1], "날짜:", dates[dates.length - 1]);
        setLoading(false);
        return;
      } catch (err) {
        console.warn("프록시 실패:", err.message);
        continue;
      }
    }

    // 3) 모두 실패시 Mock
    console.warn("모든 소스 실패 — Mock 사용");
    const { closes, dates } = mockData(fallback);
    setStockData({ ...calcMetrics(closes), dates, isMock: true, cacheAge: null });
    setLoading(false);
  };

  const addStock    = ({ symbol, avgPrice, quantity }) => setPortfolio(prev => [...prev, { symbol, avgPrice, quantity, currentPrice: avgPrice, prevPrice: avgPrice }]);
  const deleteStock = (sym) => setPortfolio(prev => prev.filter(s => s.symbol !== sym));
  const trade = (sym, mode, qty, price) => setPortfolio(prev => prev.map(s => {
    if (s.symbol !== sym) return s;
    if (mode === "매수") {
      const nq = (s.quantity||0) + qty;
      return { ...s, quantity: nq, avgPrice: Number(((s.avgPrice*(s.quantity||0)+price*qty)/nq).toFixed(4)), currentPrice: price };
    }
    return { ...s, quantity: Math.max(0,(s.quantity||0)-qty), currentPrice: price };
  }));
  const moveItem = (idx, dir) => setPortfolio(prev => {
    const copy = [...prev], ni = idx + dir;
    if (ni < 0 || ni >= copy.length) return prev;
    [copy[ni], copy[idx]] = [copy[idx], copy[ni]]; return copy;
  });

  const enriched = portfolio.map(s => {
    const cur = s.currentPrice || s.avgPrice, prev = s.prevPrice || s.avgPrice;
    return { ...s, currentPrice: cur, dailyChangePct: prev?((cur-prev)/prev)*100:0, dailyChangeAmt: cur-prev, dailyProfit:(cur-prev)*(s.quantity||0), totalProfit:(cur-s.avgPrice)*(s.quantity||0), totalValue:cur*(s.quantity||0) };
  });
  const totals = enriched.reduce((acc,s)=>({ dailyProfit:acc.dailyProfit+s.dailyProfit, totalProfit:acc.totalProfit+s.totalProfit, totalValue:acc.totalValue+s.totalValue }),{dailyProfit:0,totalProfit:0,totalValue:0});
  const sorted = (() => {
    if (!sortType || reorderMode) return enriched;
    return [...enriched].sort((a,b) => {
      if (sortType==="symbol") return sortDir==="asc"?a.symbol.localeCompare(b.symbol):b.symbol.localeCompare(a.symbol);
      const av=a[sortType]??-Infinity, bv=b[sortType]??-Infinity;
      return sortDir==="asc"?av-bv:bv-av;
    });
  })();
  const displayList = reorderMode ? portfolio.map(p=>enriched.find(e=>e.symbol===p.symbol)||p) : sorted;
  const onHeaderClick = (col) => {
    if (sortType===col) { if (sortDir==="desc") setSortDir("asc"); else { setSortType(null); setSortDir("desc"); } }
    else { setSortType(col); setSortDir("desc"); }
  };

  // ══════════════════════════════════════════════
  // 대시보드
  // ══════════════════════════════════════════════
  if (screen === "dashboard") return (
    <div style={{ padding:20, maxWidth:1020, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif", backgroundColor:"#f0f4f8", minHeight:"100vh" }}>

      {/* 시장 요약 */}
      <div style={{ ...card, background:"linear-gradient(135deg,#1e293b 0%,#0f172a 100%)", color:"#fff", padding:"20px 24px" }}>
        <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:16 }}>
          <span style={{ fontSize:"1rem", fontWeight:"700", letterSpacing:"0.05em", color:"#e2e8f0" }}>🌐 오늘의 시장 요약</span>
          <span style={{ fontSize:"0.72em", color:"#94a3b8", background:"#334155", padding:"2px 8px", borderRadius:4 }}>Mock</span>
        </div>
        <div style={{ display:"flex", gap:28, flexWrap:"wrap" }}>
          {MARKET_SUMMARY.map(m=>(
            <div key={m.label} style={{ minWidth:80 }}>
              <div style={{ fontSize:"0.78em", color:"#94a3b8", fontWeight:"600", marginBottom:4 }}>{m.label}</div>
              <div style={{ fontWeight:"700", fontSize:"1.05em" }}>
                {m.value}{" "}
                {m.change && <span style={{ fontSize:"0.82em", color:m.change.startsWith("+")?"#4ade80":"#f87171" }}>{m.change}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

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
        <div style={{ textAlign:"right" }}></div>
      </div>

      {displayList.length===0&&<div style={{ ...card, textAlign:"center", color:"#94a3b8", padding:48 }}>+ 종목 추가를 눌러 포트폴리오를 만들어보세요</div>}

      {displayList.map(item=>{
        const pidx=portfolio.findIndex(p=>p.symbol===item.symbol), isP=item.totalProfit>=0, isDU=item.dailyChangePct>=0;
        return (
          <div key={item.symbol} style={{ ...card, borderLeft:`5px solid ${isP?"#00C853":"#ef4444"}`, padding:"13px 16px", cursor:reorderMode?"default":"pointer" }}
            onClick={()=>{ if(!reorderMode){ setSelectedStock(item); setScreen("detail"); fetchData(item.symbol,item.avgPrice); } }}>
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

  // ══════════════════════════════════════════════
  // 상세 화면 - 로딩
  // ══════════════════════════════════════════════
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

  if (!stockData) return null;

  // ══════════════════════════════════════════════
  // 상세 화면 - 데이터 준비
  // ══════════════════════════════════════════════
  const advice = getAdvice(stockData);
  const { price, prevPrice, rsi, rsiSeries, macd, macdLine, signalLine, ma20, ma50, ma200, upperBB, lowerBB, closes, dates, isMock } = stockData;

  const dailyPct = prevPrice?((price-prevPrice)/prevPrice*100).toFixed(2):"0.00";
  const isGolden = ma20[ma20.length-1]>ma50[ma50.length-1];
  const uBB=upperBB[upperBB.length-1]||0, lBB=lowerBB[lowerBB.length-1]||0;
  const inBB=price<=uBB&&price>=lBB;
  const targetPrice=(price*(isGolden?1.15:1.07)).toFixed(2), stopLoss=(price*0.95).toFixed(2);

  const len = Math.min(closes.length, chartPeriod);
  const sl     = closes.slice(-len);
  const dtSl   = dates.slice(-len);
  const ma20Sl = ma20.slice(-len);
  const ma50Sl = ma50.slice(-len);
  const ma200Sl= ma200.slice(-len);
  const uBBSl  = upperBB.slice(-len);
  const lBBSl  = lowerBB.slice(-len);
  const rsiSl  = rsiSeries.slice(-len);
  const macdLineSl = macdLine.slice(-len);
  const signalSl   = signalLine.slice(-len);

  // 주봉 계산
  const weekly = toWeekly(sl, dtSl);
  const wSl    = weekly.closes;
  const wDtSl  = weekly.dates;

  // 지지/저항
  const support    = sl.length ? Math.min(...sl) : 0;
  const resistance = sl.length ? Math.max(...sl) : 0;
  const posPct     = resistance===support ? 50 : ((price-support)/(resistance-support))*100;
  const scoreRaw   = Math.max(0,Math.min(100,50+(rsi-50)*-0.3+(macd.macd-macd.signal)*4+(isGolden?8:-8)));

  // 차트 설명 텍스트
  const chartDesc = () => {
    const lines = [];
    if (showMA20 && showMA50) {
      lines.push(isGolden ? "✅ 골든크로스 — 20일선이 50일선 위 (상승 흐름)" : "⚠️ 데드크로스 — 20일선이 50일선 아래 (하락 압력)");
    }
    if (showBB) {
      lines.push(price >= uBB ? "🚨 볼린저 상단 돌파 — 단기 과열" : price <= lBB ? "🔥 볼린저 하단 이탈 — 반등 기회" : "⚖️ 볼린저 밴드 내 정상 흐름");
    }
    if (showSupRes) {
      lines.push(posPct >= 85 ? "⚔️ 저항선 근처 — 돌파 시 추가 상승, 막히면 조정 가능" : posPct <= 15 ? "🛡️ 지지선 근처 — 반등 시 매수 기회, 붕괴 시 추가 하락 주의" : `📍 박스권 ${posPct.toFixed(0)}% 위치 — 방향 탐색 중`);
    }
    if (showWeekly && !showDaily) lines.push("📅 주봉 기준으로 표시 중");
    return lines;
  };

  // 차트 데이터셋 구성
  const buildDatasets = () => {
    const ds = [];
    if (showBB) {
      ds.push({ label:"볼린저 상단", data:uBBSl, borderColor:"#94a3b8", borderWidth:1, borderDash:[4,4], pointRadius:0, fill:false });
      ds.push({ label:"볼린저 하단", data:lBBSl, borderColor:"#94a3b8", borderWidth:1, borderDash:[4,4], pointRadius:0, fill:"-1", backgroundColor:"rgba(148,163,184,0.08)" });
    }
    if (showSupRes) {
      ds.push({ label:`저항 $${resistance.toFixed(0)}`, data:Array(dtSl.length).fill(resistance), borderColor:"#ef4444", borderWidth:1.5, borderDash:[6,4], pointRadius:0, fill:false });
      ds.push({ label:`지지 $${support.toFixed(0)}`,   data:Array(dtSl.length).fill(support),    borderColor:"#00C853", borderWidth:1.5, borderDash:[6,4], pointRadius:0, fill:false });
    }
    if (showDaily)  ds.push({ label:"일봉", data:sl,   borderColor:"#2962FF", borderWidth:2,   pointRadius:0, tension:0.2, fill:false });
    if (showWeekly) {
      // 주봉은 날짜가 다르므로 일봉 라벨에 맞게 매핑
      const wMap = {};
      wDtSl.forEach((d, i) => { wMap[d] = wSl[i]; });
      const wMapped = dtSl.map(d => wMap[d] ?? null);
      ds.push({ label:"주봉", data:wMapped, borderColor:"#a855f7", borderWidth:2, pointRadius:0, tension:0.2, fill:false, spanGaps:true });
    }
    if (showMA20)  ds.push({ label:"20일선", data:ma20Sl,  borderColor:"#00C853", borderWidth:1.5, pointRadius:0 });
    if (showMA50)  ds.push({ label:"50일선", data:ma50Sl,  borderColor:"#FFAB00", borderWidth:1.5, pointRadius:0 });
    if (showMA200) ds.push({ label:"200일선",data:ma200Sl, borderColor:"#D50000", borderWidth:1.5, pointRadius:0 });
    return ds;
  };

  // ══════════════════════════════════════════════
  // 상세 화면 렌더
  // ══════════════════════════════════════════════
  return (
    <div style={{ padding:20, maxWidth:980, margin:"0 auto", fontFamily:"'Pretendard Variable','Pretendard',-apple-system,sans-serif", backgroundColor:"#f0f4f8", minHeight:"100vh" }}>
      <button style={backBtn} onClick={()=>setScreen("dashboard")}>⬅ 돌아가기</button>

      {/* 현재가 요약 */}
      <div style={{ ...card, marginTop:14 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:12 }}>
          <div style={{ flex:1 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4, flexWrap:"wrap" }}>
              <span style={{ fontSize:"1.5rem", fontWeight:"800", color:"#1e293b" }}>{selectedStock?.symbol}</span>
              {isMock&&<span style={{ fontSize:"0.7em", background:"#fef3c7", color:"#92400e", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>가상 데이터</span>}
              {!isMock&&stockData.cacheAge&&<span style={{ fontSize:"0.7em", background:"#e0f2fe", color:"#0369a1", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>⚡ {stockData.cacheAge}</span>}
              {!isMock&&!stockData.cacheAge&&<span style={{ fontSize:"0.7em", background:"#dcfce7", color:"#166534", padding:"2px 8px", borderRadius:5, fontWeight:"700" }}>🔄 실시간</span>}
            </div>
            <div style={{ fontSize:"2rem", fontWeight:"900", color:"#1e293b", letterSpacing:"-0.02em" }}>${price.toFixed(2)}</div>
            {selectedStock?.avgPrice&&<div style={{ fontSize:"0.86em", marginTop:4, color:price>=selectedStock.avgPrice?"#00C853":"#ef4444", fontWeight:"600" }}>
              평단 ${selectedStock.avgPrice.toFixed(2)} 대비 {((price-selectedStock.avgPrice)/selectedStock.avgPrice*100).toFixed(2)}% · {selectedStock.quantity}주 · 총액 ${(price*selectedStock.quantity).toLocaleString(undefined,{maximumFractionDigits:0})}
            </div>}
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

      {/* 종합 판단 */}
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

      {/* ── 주가 차트 (통합) ── */}
      <div style={card}>
        {/* 기간 버튼 */}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8, marginBottom:12 }}>
          <h4 style={{ margin:0, color:"#1e293b", fontSize:"0.95rem" }}>📊 주가 차트</h4>
          <div style={{ display:"flex", gap:5 }}>
            {PERIODS.map(({v,l})=>(
              <button key={v} onClick={()=>setChartPeriod(v)} style={{ padding:"5px 10px", borderRadius:7, border:"1.5px solid #e2e8f0", background:chartPeriod===v?"#2962FF":"#f8fafc", color:chartPeriod===v?"#fff":"#374151", cursor:"pointer", fontWeight:"600", fontSize:"0.8em", fontFamily:"inherit" }}>{l}</button>
            ))}
          </div>
        </div>

        {/* 레이어 토글 버튼 */}
        <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:14 }}>
          <ChartToggleBtn label="일봉"   active={showDaily}   color="#2962FF" onClick={()=>setShowDaily(v=>!v)} />
          <ChartToggleBtn label="주봉"   active={showWeekly}  color="#a855f7" onClick={()=>setShowWeekly(v=>!v)} />
          <ChartToggleBtn label="20일선" active={showMA20}    color="#00C853" onClick={()=>setShowMA20(v=>!v)} />
          <ChartToggleBtn label="50일선" active={showMA50}    color="#FFAB00" onClick={()=>setShowMA50(v=>!v)} />
          <ChartToggleBtn label="200일선"active={showMA200}   color="#D50000" onClick={()=>setShowMA200(v=>!v)} />
          <ChartToggleBtn label="볼린저" active={showBB}      color="#94a3b8" onClick={()=>setShowBB(v=>!v)} />
          <ChartToggleBtn label="지지/저항" active={showSupRes} color="#6366f1" onClick={()=>setShowSupRes(v=>!v)} />
        </div>

        {/* 차트 */}
        <div style={{ height:380 }}>
          <Line
            data={{ labels:dtSl, datasets: buildDatasets() }}
            options={{ ...chartBase, scales:{ x:xAxis, y:yDollar } }}
          />
        </div>

        {/* 설명 텍스트 */}
        <div style={iBox}>
          <strong>📌 현재 차트 상태</strong>
          <div style={{ marginTop:8, lineHeight:1.9 }}>
            <div>현재가: <strong>${price.toFixed(2)}</strong> · 지지 <strong>${support.toFixed(2)}</strong> · 저항 <strong>${resistance.toFixed(2)}</strong></div>
            {chartDesc().map((line, i) => <div key={i}>{line}</div>)}
          </div>
        </div>
      </div>

      {/* RSI */}
      <div style={card}>
        <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>📈 RSI — <span style={{ color:rsi<30?"#00C853":rsi>70?"#ef4444":"#2962FF", fontSize:"1.1em" }}>{rsi}</span></h4>
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>🟢 30 이하 = 과매도 · 🔴 70 이상 = 과매수</div>
        <div style={{ position:"relative", marginBottom:18 }}>
          <div style={{ height:26, borderRadius:99, background:"linear-gradient(to right,#00C853 0%,#00C853 30%,#FFAB00 30%,#FFAB00 70%,#ef4444 70%,#ef4444 100%)" }}>
            <div style={{ position:"absolute", left:`calc(${Math.min(96,Math.max(4,rsi))}% - 13px)`, top:-3, width:26, height:32, background:"#1e293b", borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center", boxShadow:"0 2px 8px rgba(0,0,0,0.3)" }}>
              <span style={{ color:"#fff", fontSize:"0.66em", fontWeight:"800" }}>{rsi}</span>
            </div>
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", fontSize:"0.7em", color:"#94a3b8", marginTop:7 }}>
            <span>0</span><span style={{ color:"#00C853" }}>30</span><span>50</span><span style={{ color:"#ef4444" }}>70</span><span>100</span>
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
          {rsi<30?`✅ RSI ${rsi} — 과매도! 반등 가능성 높습니다. 분할 매수 고려.`:rsi>70?`⚠️ RSI ${rsi} — 과매수! 이익 실현 매물 가능. 신규 진입 자제.`:`📊 RSI ${rsi} — 중립 구간. MACD·이동평균선을 함께 확인하세요.`}
        </div>
      </div>

      {/* MACD */}
      <div style={card}>
        <h4 style={{ margin:"0 0 4px", color:"#1e293b", fontSize:"0.95rem" }}>📊 MACD</h4>
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>🔵 MACD가 🟠 Signal 위 = 매수신호 · 아래 = 매도신호</div>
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
        <div style={{ fontSize:"0.8em", color:"#94a3b8", marginBottom:14 }}>회색 영역 = 정상 범위 · 이탈 시 과열/과매도</div>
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
            {label:"주가",data:sl,borderColor:"#2962FF",borderWidth:2.5,pointRadius:0,tension:0.2,fill:false},
            {label:"중앙(20일)",data:ma20Sl,borderColor:"#FFAB00",borderWidth:1,pointRadius:0,borderDash:[2,2]},
          ]}} options={{ ...chartBase, scales:{x:xAxis,y:yDollar} }} />
        </div>
        <div style={{ ...iBox, color:price>=uBB?"#991b1b":price<=lBB?"#166534":"#1e40af", background:price>=uBB?"#fef2f2":price<=lBB?"#f0fdf4":"#eff6ff" }}>
          {price>=uBB?`🚨 상단($${uBB.toFixed(2)}) 돌파 — 단기 과열. 차익 실현 고려.`:price<=lBB?`🔥 하단($${lBB.toFixed(2)}) 이탈 — 과매도. 분할 매수 기회.`:`✅ 정상 범위($${lBB.toFixed(2)} ~ $${uBB.toFixed(2)}) — 안정적 흐름.`}
        </div>
      </div>

      <div style={{ ...card, background:"#f8fafc", fontSize:"0.8em", color:"#94a3b8" }}>
        ⚠️ 이 도구는 교육·보조 목적입니다. 투자 판단은 본인 책임이며, 실거래를 위해서는 증권사 API 연동이 필요합니다.
      </div>
    </div>
  );
}
