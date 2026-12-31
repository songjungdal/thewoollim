"use client";

import { partyWhenText } from "../lib/partySummary";
import { useParties } from "../lib/useParties";

/** 회차에서 가입하러 왔을 때 회원가입 화면 맨 위 한 줄 — "1월 8일(금) 20:00 신청 중 · 1단계 회원가입" (docs/specs/apply-flow-copy-cleanup.md A-4) */
export default function RegisterPartyStep({ partyId }: { partyId: string }) {
  const party = useParties().find(p => p.id === partyId);
  return (
    <p className="bg-brand-point/15 px-6 py-3 text-center text-[14px] font-bold text-brand-point-ink break-keep" data-testid="register-party-step">
      {party ? `${partyWhenText(party)} ` : ""}신청 중 · 1단계 회원가입
    </p>
  );
}
