import { useEffect, useState } from "react";
import { useAuth, isCoreProfileComplete } from "../context/AuthContext";
import { isOnboardingSnoozed } from "./onboardingSnooze";

/**
 * 로그인·가입 직후 돌아온 화면에 한 번만 보여주는 안내 (docs/specs/apply-flow-copy-cleanup.md A-2).
 *  - 로그인·가입 화면이 이 탭의 sessionStorage 에 "무엇을 마쳤는지 + 돌아갈 주소"만 적고, 돌아온 화면이 꺼내면서 지운다.
 *    그래서 새로고침하거나 다시 들어오면 나오지 않는다. 주소에는 아무 값도 붙이지 않는다.
 *  - 회차 화면(/party/번호/)과, 회차 없이 가입했을 때의 메인(/)에서만 쓴다.
 */
export type WelcomeKind = "signup" | "login";
const KEY = "woollim_welcome";
const PARTY_PATH = /^\/party\/[A-Za-z0-9_-]+\/$/;

export const isPartyPath = (path: string): boolean => PARTY_PATH.test(path);

export function rememberWelcome(kind: WelcomeKind, path: string) {
  if (!isPartyPath(path) && !(kind === "signup" && path === "/")) return;
  try { sessionStorage.setItem(KEY, JSON.stringify({ kind, path })); } catch { /* 저장 불가 — 안내만 나오지 않는다 */ }
}

export function forgetWelcome() {
  try { sessionStorage.removeItem(KEY); } catch { /* 무시 */ }
}

/** 꺼내면서 지운다. 다른 화면 것이면 버린다 */
function takeWelcome(path: string): WelcomeKind | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { kind?: unknown; path?: unknown };
    return v.path === path && (v.kind === "signup" || v.kind === "login") ? v.kind : null;
  } catch {
    return null;
  }
}

/** 이 화면(path)에 보여줄 안내. 필수 회원정보가 비어 온보딩 화면을 거칠 회원은 다녀온 뒤에 꺼낸다 */
export function useWelcome(path: string): WelcomeKind | null {
  const { mounted, isLoggedIn, profile } = useAuth();
  const [kind, setKind] = useState<WelcomeKind | null>(null);
  const settled = mounted && isLoggedIn && !!profile;
  useEffect(() => {
    if (!settled || (!isCoreProfileComplete(profile) && !isOnboardingSnoozed())) return;
    const t = window.setTimeout(() => {
      const k = takeWelcome(path);
      if (k) setKind(k);
    }, 0);
    return () => window.clearTimeout(t);
  }, [settled, profile, path]);
  return isLoggedIn ? kind : null;
}
