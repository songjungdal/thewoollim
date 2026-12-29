import { partyHasOptions, partyHasDiscount, discountedPrice, type Party } from "./data";
import { optionsMinPrice } from "./partyOptions";
import { partyShortDate } from "./partySeo";

/*
 * 회차 한 건을 짧게 보여주는 글자 — 참가 화면·메인 달력·로그인 전 안내창 공통 (docs/specs/homepage-improvement-2026-12.md 2단계).
 * 인원·나이·장소는 모두 회차 정보에서 가져온다. 값을 코드에 고정하지 않는다.
 */

/** 시작 시각 "19:00" — 참가 구성 파티는 첫 회차. 모르면 "" */
export function partyTimeText(p: Party): string {
  const first = partyHasOptions(p) ? [...(p.sessions ?? [])].map(s => s.startTime).sort()[0] : undefined;
  const m = /(\d{1,2}):(\d{2})/.exec(first ?? p.dateString ?? "");
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

/** "1월 9일(토) 19:00" */
export const partyWhenText = (p: Party): string => [partyShortDate(p), partyTimeText(p)].filter(Boolean).join(" ");

/** "8:8 로테이션 소개팅" — 제목 앞의 [3545] 같은 나이 표시는 뺀다. 참가 구성 파티는 회차마다 정원이 달라 제목만 */
export function partyKindText(p: Party): string {
  const name = p.title.replace(/^\s*\[[^\]]*\]\s*/, "").trim() || p.title;
  return partyHasOptions(p) || !(p.maleStock > 0) || !(p.femaleStock > 0) ? name : `${p.maleStock}:${p.femaleStock} ${name}`;
}

/** "만 35~45세" — 관리자가 적은 대상 문구의 나이. 못 읽으면 신청 가능 나이, 그것도 없으면 "" */
export function partyAgeText(p: Party): string {
  const m = /(\d{2})\s*세?\s*[~\-–]\s*만?\s*(\d{2})\s*세/.exec(p.target ?? "");
  if (m) return `만 ${m[1]}~${m[2]}세`;
  return p.minAge && p.maxAge ? `만 ${p.minAge}~${p.maxAge}세` : "";
}

/** "만 35~45세 싱글" — 나이도 혼인 구분도 모르면 관리자가 적은 대상 문구 그대로 */
export function partyTargetText(p: Party): string {
  const marital = p.allowedMaritalStatus === "싱글" || p.allowedMaritalStatus === "돌싱" ? p.allowedMaritalStatus : "";
  return [partyAgeText(p), marital].filter(Boolean).join(" ") || (p.target ?? "");
}

/** 짧은 장소 — 관리자 "짧은 장소명"(역 이름으로 끝나면 "근처"를 붙인다) → 지역 태그("기타" 제외) → "" */
export function partyPlaceText(p: Party): string {
  const short = p.locationShort?.trim();
  if (short) return short.endsWith("역") ? `${short} 근처` : short;
  return p.locationTag && p.locationTag !== "기타" ? p.locationTag : "";
}

export type FeeItem = { label: string; amount: number; suffix?: string };
/** 실제로 내는 참가비(할인 적용) — 남/여가 나뉘면 두 개, 참가 구성 파티는 가장 낮은 가격부터 */
export function partyFees(p: Party): FeeItem[] {
  if (partyHasOptions(p) && p.options) return [{ label: "참가비", amount: optionsMinPrice(p.options), suffix: "부터" }];
  const rate = partyHasDiscount(p) ? (p.discountRate ?? 0) : 0;
  const male = p.priceMale && p.priceMale > 0 ? p.priceMale : 0;
  const female = p.priceFemale && p.priceFemale > 0 ? p.priceFemale : 0;
  if (!male && !female) return [{ label: "참가비", amount: discountedPrice(p.price, rate) }];
  return [
    { label: "남성", amount: discountedPrice(male || p.price, rate) },
    { label: "여성", amount: discountedPrice(female || p.price, rate) },
  ];
}
