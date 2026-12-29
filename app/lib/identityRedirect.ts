/**
 * 본인인증(포트원 V2 · 다날) 화면 이동 방식 — 휴대폰에서는 팝업 대신 이 화면이 인증 화면으로 이동했다가 돌아온다.
 * 명세: docs/specs/homepage-improvement-2026-12.md PR 3
 *
 *  - 떠나기 전에 이번 요청의 인증 번호를 이 탭의 sessionStorage 에 적어 두고, 돌아온 번호와 같을 때만 서버에 확인을 요청한다.
 *  - 주소에 담긴 값으로는 인증을 완료 처리하지 않는다. 완료 판단은 서버(api/auth/verify-identity.php)만 한다.
 *  - 이메일·비밀번호는 저장하지 않는다.
 */
const KEY = "woollim_identity_request";

/** 회원가입 탭 주소 — 고른 회차 등 돌아갈 주소(redirect)를 함께 유지한다 */
export function registerTabPath(redirect: string): string {
  return `/login/?tab=register${redirect.startsWith("/") ? `&redirect=${encodeURIComponent(redirect)}` : ""}`;
}

export function rememberIdentityRequest(id: string) {
  try { sessionStorage.setItem(KEY, id); } catch { /* 저장 불가 — 돌아왔을 때 다시 인증하게 된다 */ }
}

export function forgetIdentityRequest() {
  try { sessionStorage.removeItem(KEY); } catch { /* 무시 */ }
}

export type IdentityReturn =
  | { type: "verify"; id: string; redirect: string }        // 서버 확인이 필요함
  | { type: "failed"; message: string; redirect: string }   // 취소·실패
  | { type: "mismatch"; redirect: string };                 // 이 탭에서 요청한 인증이 아님

/**
 * 인증 화면에서 돌아온 주소를 한 번만 꺼내 읽는다. 돌아온 것이 아니면 null.
 * 꺼내면서 저장한 번호와 주소의 인증 값을 지우므로 새로고침해도 다시 처리되지 않는다.
 */
export function takeIdentityReturn(): IdentityReturn | null {
  // 우리 주소에 이미 ? 가 있으므로, 뒤에 ? 로 이어 붙여 돌아온 경우도 읽을 수 있게 한다 (redirect 안의 ? 는 %3F 라 섞이지 않는다)
  const q = new URLSearchParams(window.location.search.slice(1).replace(/\?/g, "&"));
  const returnedId = q.get("identityVerificationId") ?? "";
  const code = q.get("code");
  if (!returnedId && !code) return null;

  let requested = "";
  try { requested = sessionStorage.getItem(KEY) ?? ""; } catch { /* 저장 불가 */ }
  forgetIdentityRequest();
  const redirect = q.get("redirect") ?? "";
  window.history.replaceState(null, "", registerTabPath(redirect));

  // 다른 곳에서 만든 주소의 문구를 화면에 그대로 보여주지 않도록 번호부터 확인한다
  if (!requested || (returnedId && returnedId !== requested)) return { type: "mismatch", redirect };
  if (code) return { type: "failed", message: (q.get("message") ?? "").slice(0, 200), redirect };
  return { type: "verify", id: requested, redirect };
}
