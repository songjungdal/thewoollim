import { CheckCircle } from "lucide-react";

/** 로그인·가입 직후 안내 상자 (docs/specs/apply-flow-copy-cleanup.md A-2). 버튼이 없으면 글만 보여준다 */
export default function WelcomeNotice({ title, body, action, onAction, className = "" }: {
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  className?: string;
}) {
  return (
    <div role="status" className={`rounded-2xl border border-brand-point/40 bg-brand-point/10 px-4 py-4 md:px-5 ${className}`} data-testid="welcome-notice">
      <p className="flex items-start gap-2 text-[15px] leading-relaxed text-gray-800 break-keep">
        <CheckCircle className="mt-[3px] size-[18px] flex-shrink-0 text-brand-point-ink" aria-hidden />
        <span><strong className="font-black text-brand-black">{title}</strong>{body && ` ${body}`}</span>
      </p>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="mt-3 min-h-[48px] w-full rounded-xl bg-brand-black px-4 py-3 text-[15px] font-black text-white transition-colors hover:bg-brand-point hover:text-black"
        >
          {action}
        </button>
      )}
    </div>
  );
}
