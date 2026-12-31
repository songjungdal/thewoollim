"use client";

import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import RefundNotice from "./RefundNotice";
import { registerTabPath } from "../lib/identityRedirect";
import { REVIEW_TIME_NOTICE, withRedirect } from "../lib/verification";

/**
 * 로그인 전 안내창 (docs/specs/homepage-improvement-2026-12.md PR 7) — 비로그인 상태에서 [참가하기]를 누르면
 * 로그인 화면으로 보내기 전에 고른 회차·참가비·환불·가입 절차를 먼저 보여준다. from: 로그인·가입 뒤 돌아올 주소
 */
export default function LoginGateModal({ open, from, title, condition, when, place, fees, calendarDate, now, onClose }: {
  open: boolean;
  from: string;
  title: string;
  condition: string;      // 참가 조건 한 문장 (app/lib/eligibility.ts eligibilitySentence), 없으면 ""
  when: string;
  place: string;
  fees: { label: string; amount: number; suffix?: string }[];   // 할인이 적용된 실제 참가비
  calendarDate?: string;
  now: Date | null;
  onClose: () => void;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          data-testid="login-gate-modal"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 16 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-gate-title"
            className="relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl md:max-w-md md:p-8"
          >
            <button
              type="button"
              onClick={onClose}
              className="absolute right-4 top-4 -m-[11px] p-[11px] text-gray-500 transition-colors hover:text-gray-600"
              aria-label="닫기"
            >
              <X size={22} />
            </button>
            <h3 id="login-gate-title" className="pr-8 text-xl font-black tracking-tight break-keep md:text-2xl">이 회차를 신청할까요?</h3>

            <div className="mt-4 rounded-xl border border-gray-200 px-4 py-3" data-testid="login-gate-party">
              <p className="text-[17px] font-black leading-snug text-brand-black break-keep">{[when, place].filter(Boolean).join(" · ")}</p>
              <p className="mt-0.5 text-[13px] text-gray-600 break-keep">{title}</p>
              {condition && <p className="mt-1 text-[14px] font-bold text-brand-point-ink break-keep" data-testid="login-gate-condition">{condition}</p>}
              <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-gray-100 pt-2 text-[13px] text-gray-600">
                <span className="sr-only">참가비</span>
                {fees.map(f => (
                  <span key={f.label} className="whitespace-nowrap">
                    {f.label} <strong className="text-[16px] font-black tabular-nums text-brand-black">{f.amount.toLocaleString()}원</strong>{f.suffix}
                  </span>
                ))}
              </p>
            </div>
            <RefundNotice calendarDate={calendarDate} now={now} className="mt-2.5" />
            <div className="mt-2.5 space-y-1 rounded-xl bg-gray-50 px-4 py-3 text-[13px] leading-relaxed text-gray-600 break-keep">
              <p className="font-bold text-gray-800">처음이면 본인인증과 얼굴 사진 2장 심사가 필요해요. 사진은 운영진만 봐요.</p>
              <p>{REVIEW_TIME_NOTICE}</p>
            </div>

            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => router.push(registerTabPath(from))}
                className="min-h-[52px] w-full rounded-xl bg-brand-black py-3.5 text-[15px] font-black text-white shadow-lg transition-all hover:bg-brand-point hover:text-black md:text-base"
              >
                처음이에요, 회원가입
              </button>
              <button
                type="button"
                onClick={() => router.push(withRedirect("/login/", from))}
                className="min-h-[52px] w-full rounded-xl border-2 border-gray-200 bg-white py-3 text-[15px] font-bold text-gray-700 transition-all hover:border-brand-black hover:text-brand-black md:text-base"
              >
                이미 회원이에요, 로그인
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
