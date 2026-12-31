import type { Party } from "./data";

/**
 * "YYYY-MM-DD" → 만 나이 계산.
 *  - 생일이 지났으면 (오늘 - 생일년).
 *  - 생일이 안 지났으면 (오늘 - 생일년 - 1).
 *  - 잘못된 입력은 0 반환.
 */
export function calculateAge(birthDate: string, now: Date = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate ?? "");
  if (!m) return 0;
  const Y = +m[1], M = +m[2] - 1, D = +m[3];
  const birth = new Date(Y, M, D);
  if (isNaN(birth.getTime())) return 0;
  let age = now.getFullYear() - birth.getFullYear();
  const md = now.getMonth() - birth.getMonth();
  if (md < 0 || (md === 0 && now.getDate() < birth.getDate())) age--;
  return Math.max(0, age);
}

export type EligibilityReason =
  | "missingProfile"     // 생년월일/혼인여부 미입력
  | "ageOutOfRange"      // 연령 미달/초과
  | "maritalMismatch";   // 혼인여부 불일치

export type EligibilityResult = {
  ok: boolean;
  reason?: EligibilityReason;
  message?: string;
};

/**
 * 회원이 해당 파티에 신청 가능한지 검증.
 *  - minAge/maxAge: 미설정 시 무제한
 *  - 혼인여부 차단 규칙은 파티 혼인여부(allowedMaritalStatus)만 따른다 (2026-10-25, docs/specs/party-request-tabs.md):
 *    · "싱글"(싱글 전용) → 돌싱 회원 차단
 *    · "돌싱"(싱글도 허용) / "all"(누구나) / 없음 → 차단 없음 (싱글·돌싱 모두 가능)
 *  - 대상별 분류(targetGroup)는 신청 제한에 쓰지 않는다 — 대상별이 "싱글"이어도 혼인여부가 돌싱·누구나면 돌싱 회원 신청 가능
 */
export function checkEligibility(
  party: Pick<Party, "minAge" | "maxAge" | "allowedMaritalStatus">,
  user: { birthDate?: string; maritalStatus?: string } | null,
): EligibilityResult {
  if (!user) return { ok: false, reason: "missingProfile", message: "프로필 정보가 필요합니다." };

  const ageRequired   = party.minAge != null || party.maxAge != null;
  const singlesOnly   = party.allowedMaritalStatus === "싱글";

  // 연령 검증
  if (ageRequired) {
    if (!user.birthDate) {
      return { ok: false, reason: "missingProfile", message: "생년월일이 입력되지 않았습니다." };
    }
    const age = calculateAge(user.birthDate);
    if (party.minAge != null && age < party.minAge) {
      return { ok: false, reason: "ageOutOfRange", message: "본 파티의 참가 연령대가 아닙니다." };
    }
    if (party.maxAge != null && age > party.maxAge) {
      return { ok: false, reason: "ageOutOfRange", message: "본 파티의 참가 연령대가 아닙니다." };
    }
  }

  // 혼인여부 검증 — 오직 '싱글 전용' 파티에서만 돌싱 회원을 차단
  if (singlesOnly) {
    if (!user.maritalStatus) {
      return { ok: false, reason: "missingProfile", message: "혼인여부가 입력되지 않았습니다." };
    }
    if (user.maritalStatus !== "싱글") {
      return { ok: false, reason: "maritalMismatch", message: "본 파티는 '싱글' 회원 전용입니다." };
    }
  }

  return { ok: true };
}

/**
 * 참가 조건 한 문장 — 로그인 전 안내창 (docs/specs/apply-flow-copy-cleanup.md A-3). 위 checkEligibility 가 실제로 막는 조건만 적는다.
 * "돌싱" 파티는 싱글도 신청할 수 있으므로 "돌싱만"이라고 쓰지 않는다. 막는 조건이 없으면 ""
 */
export function eligibilitySentence(p: Pick<Party, "minAge" | "maxAge" | "allowedMaritalStatus">): string {
  const { minAge: min, maxAge: max } = p;
  const age = min != null && max != null ? `만 ${min}~${max}세` : min != null ? `만 ${min}세 이상` : max != null ? `만 ${max}세 이하` : "";
  if (p.allowedMaritalStatus === "싱글") return `${[age, "싱글"].filter(Boolean).join(" ")}만 참가할 수 있어요.`;
  if (!age) return "";
  return p.allowedMaritalStatus === "돌싱" ? `${age} 싱글·돌싱 모두 참가할 수 있어요.` : `${age}만 참가할 수 있어요.`;
}

/** 자격 라벨 (UI 노출용 짧은 요약) */
export function eligibilitySummary(p: Pick<Party, "minAge" | "maxAge" | "allowedMaritalStatus">): string {
  const parts: string[] = [];
  if (p.minAge != null && p.maxAge != null) parts.push(`만 ${p.minAge}~${p.maxAge}세`);
  else if (p.minAge != null)                parts.push(`만 ${p.minAge}세 이상`);
  else if (p.maxAge != null)                parts.push(`만 ${p.maxAge}세 이하`);
  // '싱글 전용' 만 명시 — '돌싱' 파티는 모두 허용이므로 라벨 노출 안 함
  if (p.allowedMaritalStatus === "싱글") {
    parts.push("싱글 전용");
  }
  return parts.join(" · ");
}
