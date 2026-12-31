import { partyTypeOf, type Party, type PartyType } from "./data";
import type { Booking } from "../context/AuthContext";

/*
 * 회원 화면(마이페이지·취소 화면·결제 화면)이 함께 쓰는 예약 표시 규칙 (docs/specs/apply-flow-copy-cleanup.md PR B).
 * 표시만 정한다 — 예약 상태값과 환불 금액은 서버가 정한다.
 */

/**
 * 회원이 취소를 요청할 수 있는 예약 — 취소 화면 목록과 마이페이지 [예약 취소] 버튼이 같이 쓴다.
 * 취소됨·취소 요청 중·환불 완료, 삭제된 파티, 파티 날짜가 오늘(todayYmd, 한국 날짜)보다 이전인 예약은 뺀다.
 */
export function canRequestCancel(b: Booking, party: Party | undefined, todayYmd: string): boolean {
  if (b.status === "cancelled" || b.status === "cancel_requested" || b.status === "refund_completed") return false;
  if (!party) return false;
  return !(party.calendarDate && party.calendarDate < todayYmd);
}

/** 무통장 입금 확인 기록이 없는 상태에서 취소를 요청한 예약 — 환불 예정 금액 대신 보여주는 안내 */
export const DEPOSIT_UNCONFIRMED_TEXT = "입금 확인 전에 취소를 요청했어요. 이미 입금하셨다면 고객센터로 알려 주세요.";

/** 같은 예약의 취소 요청 전 화면 안내 */
export const DEPOSIT_PENDING_TEXT = "아직 입금이 확인되지 않은 예약이에요. 이미 입금하셨다면 고객센터로 알려 주세요.";

/** "2027년 01월 08일 (금) 20:00" → "2027년 1월 8일(금) 20:00". 모양이 다르면 그대로 */
export const tidyDateText = (s: string): string =>
  (s || "").replace(/(\d{4})년 0?(\d{1,2})월 0?(\d{1,2})일 ?\(/, "$1년 $2월 $3일(");

/** 무통장 입금 뒤 실제 순서 — 입금 확인(문자) → (매칭파티만) 프로필 카드 → 운영진 확인 → 참가 확정 */
const VBANK_NEXT: Record<PartyType, string> = {
  matching: "입금이 확인되면 문자로 알려 드려요. 프로필 카드를 작성하면 운영진 확인을 거쳐 참가가 확정돼요.",
  solo: "입금이 확인되면 운영진 확인을 거쳐 참가가 확정돼요.",
};
export const vbankNextText = (party: Party | undefined): string => VBANK_NEXT[party ? partyTypeOf(party) : "matching"];
