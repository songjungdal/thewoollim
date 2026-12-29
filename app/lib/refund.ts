/**
 * 어울림 환불 규정 (서버 권위 동일 규정 — api/admin/bookings.php의 관리자 취소 처리와 일치 유지).
 *
 *  파티 5일 전 이상 : 100% 환불
 *  파티 4일 전      :  80% 환불
 *  파티 3일 전      :  50% 환불
 *  파티 2일 전 이하 :   0% 환불 (불가)
 *
 * 일수는 자정(00:00) 기준으로 계산: floor((partyMidnight - todayMidnight) / 1 day).
 * "오늘"은 한국 날짜 — 서버 api/lib.php refundQuote 와 같은 기준 (기기 시간대와 무관).
 * 예) 오늘 4월 28일, 파티 5월 3일 → 5일 → 100%
 *     오늘 4월 28일, 파티 4월 30일 → 2일 → 0%
 */

import { kstYmd } from "./datetime";

export type RefundResult = {
  /** 오늘 자정 기준 파티 자정까지 남은 일수 (음수면 이미 지남) */
  days:   number;
  /** 0.0 ~ 1.0 비율 */
  rate:   number;
  /** 사람이 읽는 라벨 ("100% 환불" 등) */
  label:  string;
  /** 실제 환불 예정 금액 (원) — paid amount × rate, 소수점 버림 */
  refund: number;
};

export function refundTier(days: number): { rate: number; label: string } {
  if (days >= 5)      return { rate: 1.00, label: "100% 환불" };
  if (days === 4)     return { rate: 0.80, label: "80% 환불" };
  if (days === 3)     return { rate: 0.50, label: "50% 환불" };
  return                        { rate: 0,    label: "환불 불가" };
}

/** "YYYY-MM-DD" 형식의 파티 일자에서 오늘(한국 날짜)까지 남은 일수 계산 */
export function daysUntil(calendarDate: string, now: Date = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(calendarDate);
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(kstYmd(now));
  if (!m || !t) return -9999;
  // 두 날짜 모두 UTC 자정으로 놓고 뺀다 — 기기 시간대·서머타임 영향 없음
  const partyMidnight = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const todayMidnight = Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]));
  return Math.floor((partyMidnight - todayMidnight) / 86400000);
}

/** 환불 비율 → 라벨 ("100% 환불" 등). 서버에 저장된 비율(refundRequestRate) 표시용 */
export function refundRateLabel(rate: number): string {
  return rate > 0 ? `${Math.round(rate * 100)}% 환불` : "환불 불가";
}

export function calculateRefund(paidAmount: number, calendarDate: string, now?: Date): RefundResult {
  const days = daysUntil(calendarDate, now);
  const { rate, label } = refundTier(days);
  return { days, rate, label, refund: Math.floor(Math.max(0, paidAmount) * rate) };
}

/** 환불 안내 표 렌더링용 데이터 */
export const REFUND_TABLE: Array<{ when: string; rate: string; tone: string }> = [
  { when: "파티 5일 전 이상",      rate: "100% 환불",  tone: "text-emerald-700 bg-emerald-50" },
  { when: "파티 4일 전",          rate: "80% 환불",   tone: "text-amber-700 bg-amber-50" },
  { when: "파티 3일 전",          rate: "50% 환불",   tone: "text-amber-700 bg-amber-50" },
  { when: "파티 2일 전 ~ 당일",   rate: "환불 불가",   tone: "text-red-700 bg-red-50" },
];

/** 개인 사정과 관계없이 늘 함께 보여주는 문장 (app/lib/partyGuides.ts REFUND_NOTE 와 같은 규정) */
export const HOST_CANCEL_REFUND_NOTICE = "성비 미달이나 주최 측 사정으로 취소되면 전액 환불해요";

/**
 * 회차를 고를 때 보여주는 환불 안내 한 문장 (docs/specs/homepage-improvement-2026-12.md 공통 규칙 A).
 * 남은 날과 비율은 위의 daysUntil·refundTier 로만 정한다. 날짜를 모르거나 이미 지난 파티면 null.
 */
export function refundNotice(calendarDate: string | undefined, now: Date = new Date()): { days: number; text: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(calendarDate ?? "");
  if (!m || !calendarDate) return null;
  const days = daysUntil(calendarDate, now);
  if (days < 0) return null;
  const today = refundTier(days).rate;
  if (today >= 1) {
    // 100% 환불이 되는 마지막 날 — 파티까지 남은 날이 며칠일 때까지 100% 인지 규정에서 찾는다
    let last = days;
    while (last > 0 && refundTier(last - 1).rate >= 1) last--;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - last));
    return { days, text: `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${"일월화수목금토"[d.getUTCDay()]})까지 취소하면 100% 환불` };
  }
  if (today <= 0) return { days, text: "지금부터는 개인 사정으로 취소하면 환불되지 않아요" };
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const tomorrow = refundTier(days - 1).rate;
  return { days, text: `오늘 취소하면 ${pct(today)} 환불, ${tomorrow > 0 ? `내일은 ${pct(tomorrow)}` : "내일부터 환불 불가"}` };
}
