"use client";

import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import { Camera, Clock, RotateCcw, X } from "lucide-react";
import { CART_NOT_HELD_NOTICE, CLOSING_SOON_NOTICE, REVIEW_TIME_NOTICE, verificationHref, type PhotoGateCode } from "../lib/verification";

/** kept: 고른 회차가 장바구니에 있을 때 앞에 붙는 문장 */
const COPY: Record<PhotoGateCode, { title: string; kept: string; body: string; icon: typeof Camera; action: string | null; showTime: boolean }> = {
  PHOTO_REQUIRED: {
    title: "사진 2장만 등록하면 돼요",
    kept: "고른 회차는 장바구니에 담아 두었어요.",
    body: "처음 한 번만 심사하고, 사진은 운영진만 봐요.",
    icon: Camera,
    action: "사진 등록하기",
    showTime: true,
  },
  PHOTO_PENDING: {
    title: "사진을 확인하고 있어요",
    kept: "고른 회차는 장바구니에 담아 두었어요.",
    body: "승인되면 문자로 결제 링크를 보내드려요.",
    icon: Clock,
    action: null,
    showTime: true,
  },
  PHOTO_REJECTED: {
    title: "사진을 다시 등록해 주세요",
    kept: "고른 회차는 장바구니에 그대로 있어요.",
    body: "",
    icon: RotateCcw,
    action: "다시 등록하기",
    showTime: false,
  },
};

/**
 * 결제 전 사진 심사 안내창 (docs/specs/photo-job-verification.md 2-1, 문구는 docs/specs/homepage-improvement-2026-12.md PR 5).
 *  inCart: 고른 회차가 장바구니에 있음. closingSoon: 그 회차의 모집 마감이 24시간 안
 *  from: 승인 뒤 돌아갈 주소(보던 파티 상세·결제 화면). onClose: 닫기·[확인]
 */
export default function PhotoGateModal({ code, rejectReason, from, inCart, closingSoon, onClose }: {
  code: PhotoGateCode | null;
  rejectReason?: string | null;
  from?: string;
  inCart: boolean;
  closingSoon: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const c = code ? COPY[code] : null;
  const Icon = c?.icon ?? Camera;
  return (
    <AnimatePresence>
      {code && c && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          data-testid="photo-gate-modal"
          data-code={code}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 20 }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="photo-gate-title"
            className="bg-white rounded-3xl shadow-2xl w-full max-w-sm md:max-w-md p-7 md:p-9 relative max-h-[90vh] overflow-y-auto"
          >
            <button
              type="button"
              onClick={onClose}
              className="absolute top-4 right-4 -m-[11px] p-[11px] text-gray-500 hover:text-gray-600 transition-colors"
              aria-label="닫기"
            >
              <X size={22} />
            </button>
            <div className="flex flex-col items-center text-center">
              <div className="w-16 h-16 md:w-20 md:h-20 bg-brand-point/10 rounded-full flex items-center justify-center mb-5">
                <Icon size={32} className="text-brand-point-ink" aria-hidden />
              </div>
              <h3 id="photo-gate-title" className="text-xl md:text-2xl font-black mb-2 tracking-tight break-keep">{c.title}</h3>
              <div className="w-full mb-6 md:mb-7 space-y-3">
                {code === "PHOTO_REJECTED" && rejectReason && (
                  <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700 break-keep" data-testid="photo-gate-reason">
                    사유: {rejectReason}
                  </p>
                )}
                {(inCart || c.body) && (
                  <p className="text-sm md:text-base text-gray-600 font-medium leading-relaxed break-keep">
                    {[inCart ? c.kept : "", c.body].filter(Boolean).join(" ")}
                  </p>
                )}
                {inCart && closingSoon && (
                  <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800 break-keep" data-testid="photo-gate-closing">{CLOSING_SOON_NOTICE}</p>
                )}
                <div className="rounded-xl bg-gray-50 px-4 py-3 space-y-1.5 text-left text-[13px] leading-relaxed text-gray-600 break-keep">
                  {c.showTime && <p>{REVIEW_TIME_NOTICE}</p>}
                  <p>{CART_NOT_HELD_NOTICE}</p>
                </div>
              </div>
              <div className="flex flex-col w-full gap-2.5">
                {c.action ? (
                  <button
                    type="button"
                    onClick={() => router.push(verificationHref(from))}
                    className="w-full min-h-[52px] bg-brand-black text-white py-4 rounded-xl font-black text-sm md:text-base hover:bg-brand-point hover:text-black transition-all shadow-lg flex items-center justify-center gap-2"
                  >
                    <Camera size={17} aria-hidden /> {c.action}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full min-h-[52px] bg-brand-black text-white py-4 rounded-xl font-black text-sm md:text-base hover:bg-brand-point hover:text-black transition-all shadow-lg"
                  >
                    확인
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
