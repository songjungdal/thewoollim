/**
 * 방문자 측정 — 구글 애널리틱스(GA4). 명세: docs/specs/homepage-improvement-2026-12.md PR 2
 *
 *  - 측정 ID 는 빌드 환경 변수 NEXT_PUBLIC_GA_ID (운영 빌드 .github/workflows/deploy.yml 에만 있음).
 *    값이 없으면 아무것도 불러오지 않고 모든 함수가 아무 일도 하지 않는다 → 개발 화면 방문이 섞이지 않는다.
 *  - 관리자 화면·결제 링크(/pay)에서는 불러오지 않는다. 다른 화면에서 이미 불러왔다면 그 화면에 있는 동안 전송을 끈다.
 *  - 보내는 주소는 "사이트 주소 + 경로"뿐이다. ? 뒤 값(redirect, 인증 결과, 주문 정보, fbclid 등)과 # 뒤 값은 떼고 보낸다.
 *    예외는 광고 꼬리표 utm_* 하나 — 처음 들어온 화면의 조회에만 붙인다 (2026-12-29 사용자 결정).
 *  - 이름·전화번호·이메일·생년월일·인증 번호는 절대 params 에 넣지 않는다.
 *  - 측정이 막히거나 실패해도 신청·결제에 영향이 없도록 모든 함수는 예외를 밖으로 던지지 않는다.
 *
 * 구글 태그가 스스로 보내는 것(실제 태그로 확인, 2026-12-29):
 *  - 첫 화면 조회: 태그가 뜨자마자 주소 전체(? 뒤 값 포함)로 한 번 보낸다. 애널리틱스 속성의 "중복된 구성 무시" 설정 때문에
 *    send_page_view: false 가 듣지 않는다 → 태그가 준비될 때까지 공식 중지 스위치(ga-disable-<ID>)로 막는다.
 *  - 화면 이동 조회·양식·외부 링크 등 "향상된 측정": 주소 전체를 담아 보내 조회가 두 번 잡힌다 → dropAutoEvents 로 버린다.
 */

const GA_ID = /^G-[A-Z0-9]+$/.test(process.env.NEXT_PUBLIC_GA_ID ?? "") ? (process.env.NEXT_PUBLIC_GA_ID as string) : "";

export type TrackEvent =
  | "view_party" | "click_join"
  | "identity_start" | "identity_success" | "identity_fail"
  | "signup_complete" | "photo_submit" | "add_to_cart" | "begin_checkout" | "purchase";

/** party_id: 회차 번호(여러 개면 쉼표로). 개인정보를 넣지 않는다 */
export type TrackParams = { party_id?: string; logged_in?: "yes" | "no"; reason?: string };

type GtagWindow = Window & { dataLayer?: unknown[] } & Record<string, unknown>;

/** 태그가 준비된 뒤 전송을 켜기까지의 시간 — 그 사이 태그가 스스로 보내는 첫 조회가 버려진다 */
const READY_DELAY_MS = 300;
const AUTO_EVENT = /^gtm\.(historyChange|form|linkClick|scrollDepth|video)/;

let state: "idle" | "loading" | "ready" | "failed" = "idle";
let queue: (() => void)[] = [];
let lastPage = "";

function win(): GtagWindow {
  return window as unknown as GtagWindow;
}

/* eslint-disable @typescript-eslint/no-unused-vars, prefer-rest-params */
/** 구글 태그 명령 — 태그가 배열이 아니라 arguments 객체만 알아듣는다 */
function gtag(..._args: unknown[]) {
  win().dataLayer?.push(arguments);
}
/* eslint-enable @typescript-eslint/no-unused-vars, prefer-rest-params */

function setDisabled(v: boolean) {
  win()[`ga-disable-${GA_ID}`] = v;
}

/** 측정하지 않는 화면 — 관리자(대시보드·투표 관리), 대관료 결제 링크 */
export function isUntrackedPath(pathname: string): boolean {
  return /^\/(admin|pay(\/|$)|matching\/results\/admin)/.test(pathname);
}

/** 주소에서 ? 와 # 뒤를 뗀다. 주소가 아니면 "" */
function cleanUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return "";
  }
}

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content"];
/** 이메일·휴대폰 번호처럼 보이는 값 — 광고 주소에 잘못 들어가도 보내지 않는다 */
const looksPersonal = (v: string) => /@/.test(v) || /^\+?(82)?0?1[016789]\d{7,8}$/.test(v.replace(/[\s().-]/g, ""));

/** 처음 들어온 주소의 광고 꼬리표만 "?utm_source=…" 로 다시 만든다. 없으면 "" */
function landingUtm(): string {
  const from = new URLSearchParams(window.location.search);
  const out = new URLSearchParams();
  for (const k of UTM_KEYS) {
    const v = (from.get(k) ?? "").trim().slice(0, 100);
    if (v && !looksPersonal(v)) out.set(k, v);
  }
  const q = out.toString();
  return q ? `?${q}` : "";
}

/** 처음 들어온 화면의 이전 주소. 결제창·본인인증에서 돌아온 화면은 "어디서 왔는지"가 결제사로 바뀌지 않게 비운다 */
function landingReferrer(pathname: string): string {
  if (/^\/(payment|checkout|login)(\/|$)/.test(pathname)) return "";
  return cleanUrl(document.referrer);
}

/** 태그가 스스로 만드는 이벤트(화면 이동·양식·외부 링크·스크롤·동영상)를 버린다 */
function dropAutoEvents() {
  const layer = win().dataLayer;
  if (!layer) return;
  const push = layer.push;
  layer.push = function (...items: unknown[]) {
    const name = (items[0] as { event?: unknown } | undefined)?.event;
    if (typeof name === "string" && AUTO_EVENT.test(name)) return layer.length;
    return push.apply(layer, items);
  };
}

function load() {
  if (state !== "idle") return;
  state = "loading";
  setDisabled(true);
  win().dataLayer = win().dataLayer ?? [];
  gtag("js", new Date());
  gtag("config", GA_ID, { send_page_view: false });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  s.onload = () => {
    dropAutoEvents();
    window.setTimeout(() => {
      state = "ready";
      const jobs = queue;
      queue = [];
      setDisabled(false);
      jobs.forEach(run => run());
      if (isUntrackedPath(window.location.pathname)) setDisabled(true);
    }, READY_DELAY_MS);
  };
  s.onerror = () => { state = "failed"; queue = []; };   // 광고 차단 등 — 조용히 그만둔다
  document.head.appendChild(s);
}

function send(run: () => void) {
  if (state === "ready") run();
  else if (state !== "failed" && queue.length < 50) queue.push(run);
}

const inInstagram = () => (/Instagram/i.test(navigator.userAgent) ? "yes" : "no");

/** 화면이 바뀔 때마다 한 번 (NavigationTracker). 같은 경로로 다시 불려도 한 번만 보낸다 */
export function trackPageView(pathname: string) {
  if (!GA_ID || typeof window === "undefined") return;
  try {
    if (isUntrackedPath(pathname)) {
      setDisabled(true);
      lastPage = "";
      return;
    }
    if (state === "ready") setDisabled(false);
    const page = window.location.origin + pathname;
    if (page === lastPage) return;
    const referrer = lastPage || (state === "idle" ? landingReferrer(pathname) : "");
    const pageUrl = state === "idle" ? page + landingUtm() : page;
    lastPage = page;
    load();
    send(() => {
      gtag("set", { page_location: pageUrl, page_referrer: referrer });
      gtag("event", "page_view", { page_location: pageUrl, page_referrer: referrer, page_title: document.title, instagram_app: inInstagram() });
    });
  } catch { /* 측정 실패는 무시 */ }
}

export function track(event: TrackEvent, params: TrackParams = {}) {
  if (!GA_ID || typeof window === "undefined") return;
  try {
    if (isUntrackedPath(window.location.pathname)) return;
    const page = window.location.origin + window.location.pathname;
    send(() => gtag("event", event, { ...params, page_location: page, instagram_app: inInstagram() }));
  } catch { /* 측정 실패는 무시 */ }
}

const PURCHASE_KEY = "woollim_ga_purchases";

/**
 * 결제 완료 — 새로고침·다시 방문해도 한 번만. keys 중 하나라도 이미 보낸 적이 있으면 보내지 않는다.
 * keys 는 이 브라우저에만 저장하고 구글로 보내지 않는다.
 */
export function trackPurchaseOnce(keys: string[], partyIds: string[]) {
  if (!GA_ID || typeof window === "undefined" || keys.length === 0) return;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PURCHASE_KEY) || "[]");
    const sent = Array.isArray(raw) ? raw.map(String) : [];
    const already = keys.some(k => sent.includes(k));
    localStorage.setItem(PURCHASE_KEY, JSON.stringify([...new Set([...sent, ...keys])].slice(-50)));
    if (already) return;
  } catch { return; }   // 저장을 못 하면 새로고침 때 중복될 수 있으므로 보내지 않는다
  track("purchase", { party_id: partyIds.join(",") });
}

/** 돌아갈 주소(/party/9/, /checkout/?ids=1,2)에 들어 있는 회차 번호 — 본인인증·가입·사진 이벤트에 붙인다 */
export function partyParamFrom(path: string): TrackParams {
  const m = /^\/party\/([A-Za-z0-9_-]+)\/$/.exec(path) ?? /^\/checkout\/\?ids?=([A-Za-z0-9_,-]+)$/.exec(path);
  return m ? { party_id: m[1] } : {};
}
