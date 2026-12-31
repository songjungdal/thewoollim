import type { Party } from "./data";

/*
 * 손님 화면에 보이는 회차 제목 (docs/specs/apply-flow-copy-cleanup.md C-3).
 * 관리자에 저장된 제목은 그대로 두고, 보여줄 때만 앞의 [3545] 같은 나이 표시를 뗀다.
 * 관리자 화면·문자·텔레그램·토스 주문 이름은 저장된 제목을 그대로 쓴다.
 */

/** "[3545] 로테이션 소개팅" → "로테이션 소개팅". 떼고 남는 글자가 없으면 그대로 */
export const stripTitleTag = (title: string): string => title.replace(/^\s*\[[^\]]*\]\s*/, "").trim() || title;

/** "만 35~45세" — 관리자가 적은 대상 문구의 나이. 못 읽으면 신청 가능 나이, 그것도 없으면 "" */
export function partyAgeText(p: Pick<Party, "target" | "minAge" | "maxAge">): string {
  const m = /(\d{2})\s*세?\s*[~\-–]\s*만?\s*(\d{2})\s*세/.exec(p.target ?? "");
  if (m) return `만 ${m[1]}~${m[2]}세`;
  return p.minAge && p.maxAge ? `만 ${p.minAge}~${p.maxAge}세` : "";
}

/** "만 35~45세 로테이션 소개팅" — 나이가 옆에 따로 보이지 않는 곳에 쓴다 */
export const partyDisplayTitle = (p: Pick<Party, "title" | "target" | "minAge" | "maxAge">): string =>
  [partyAgeText(p), stripTitleTag(p.title)].filter(Boolean).join(" ");
