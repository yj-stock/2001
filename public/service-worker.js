/* ─────────────────────────────────────────────────────
   사장님표 전술 단말기 — Service Worker
   ▸ 정적 파일 캐시 (오프라인에서도 앱 열림)
   ▸ 뉴스/주가 API는 항상 네트워크 우선 (최신 데이터)
   ▸ 포트폴리오 데이터는 기기 LocalStorage에만 저장
───────────────────────────────────────────────────── */

const CACHE_NAME = "stockpilot-v1";

// 오프라인에서도 열리게 캐시할 파일들
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/static/js/main.chunk.js",
  "/static/js/bundle.js",
  "/static/css/main.chunk.css",
  "/manifest.json",
  "/favicon.ico"
];

// ── 설치: 정적 파일 캐시 ──────────────────────────────
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      console.log("[SW] 정적 파일 캐시 중...");
      return cache.addAll(STATIC_ASSETS).catch(err => {
        // 일부 파일 없어도 설치 계속
        console.warn("[SW] 일부 파일 캐시 실패 (무시):", err);
      });
    })
  );
  self.skipWaiting();
});

// ── 활성화: 구버전 캐시 삭제 ─────────────────────────
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => {
            console.log("[SW] 구버전 캐시 삭제:", key);
            return caches.delete(key);
          })
      )
    )
  );
  self.clients.claim();
});

// ── 요청 처리 전략 ────────────────────────────────────
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);

  // 1) 외부 API (Yahoo Finance, 뉴스 RSS) → 항상 네트워크 우선
  const isExternalAPI =
    url.hostname.includes("yahoo.com") ||
    url.hostname.includes("corsproxy.io") ||
    url.hostname.includes("allorigins.win") ||
    url.hostname.includes("codetabs.com") ||
    url.hostname.includes("news.google.com");

  if (isExternalAPI) {
    event.respondWith(
      fetch(event.request).catch(() =>
        new Response(JSON.stringify({ error: "오프라인 상태입니다" }), {
          headers: { "Content-Type": "application/json" }
        })
      )
    );
    return;
  }

  // 2) 정적 파일 → 캐시 우선, 없으면 네트워크
  if (event.request.method === "GET") {
    event.respondWith(
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          // 성공한 응답만 캐시에 저장
          if (response && response.status === 200 && response.type === "basic") {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
          }
          return response;
        });
      })
    );
  }
});
