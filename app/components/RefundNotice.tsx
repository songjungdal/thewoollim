import { CalendarCheck } from "lucide-react";
import { HOST_CANCEL_REFUND_NOTICE, refundNotice } from "../lib/refund";

/**
 * 환불 날짜 안내 (docs/specs/homepage-improvement-2026-12.md 공통 규칙 A).
 * 남은 날이 적어 환불이 안 되는 경우도 같은 크기·같은 자리로 보여준다. now 가 null(정적 HTML)이면 그리지 않는다.
 */
export default function RefundNotice({ calendarDate, now, className = "" }: { calendarDate?: string; now: Date | null; className?: string }) {
  const n = now ? refundNotice(calendarDate, now) : null;
  if (!n) return null;
  return (
    <div className={`flex items-start gap-2.5 rounded-xl bg-brand-point/10 px-4 py-3 text-left ${className}`} data-testid="refund-notice" data-days={n.days}>
      <CalendarCheck className="mt-0.5 size-4 flex-shrink-0 text-brand-point-ink" aria-hidden />
      <div className="min-w-0 break-keep leading-relaxed">
        <p className="text-[14px] font-bold text-brand-black md:text-[15px]">{n.text.replace(/% 환불/g, "%\u00a0환불")}</p>
        <p className="mt-0.5 text-[13px] text-gray-600">{HOST_CANCEL_REFUND_NOTICE}</p>
      </div>
    </div>
  );
}
