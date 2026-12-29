"use client";

import type { ReactNode } from "react";
import { CalendarDays, MapPin } from "lucide-react";

/**
 * 파티 상세 하단 고정 바 (docs/specs/party-detail-relayout.md C-7).
 * 모바일·태블릿에서 페이지 처음부터 끝까지 화면 아래에 붙어 있다. PC(lg~)는 신청 상자 버튼과 겹치지 않게 그리지 않는다. 잔여석은 넣지 않는다.
 * 높이: 모바일 68px / 태블릿 76px + 아이폰 홈 표시줄(safe-area) — PartyClientView 가 같은 값만큼 본문 아래 여백을 둔다.
 * z-index 40: 헤더(50)·장바구니 모달(100)보다 아래.
 */
export default function PartyBottomBar({ title, when, place, children }: {
  title: string;
  when: string;          // "10월 17일(토) 15:00"
  place: string;         // 짧은 장소명 → 지역 태그 → "" (생략)
  children: ReactNode;   // PartyCtaButtons
}) {
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(0,0,0,0.06)] lg:hidden"
      data-testid="party-cta-bar"
    >
      <div className="mx-auto flex h-[68px] items-center gap-2.5 px-4 max-[359px]:gap-2 md:h-[76px] md:max-w-[768px] md:gap-3 md:px-6">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-bold text-brand-black max-[359px]:text-[13px] md:text-[16px]">{title}</p>
          {/* 모바일 — "일시 · 장소" 한 줄 */}
          <p className="mt-0.5 truncate text-[12px] text-gray-500 max-[359px]:text-[11px] md:hidden">
            {[when, place].filter(Boolean).join(" · ")}
          </p>
          {/* 태블릿 — 달력 아이콘 + 일시 │ 핀 아이콘 + 장소. 한 줄에 다 안 들어가면 장소 묶음이 다음 줄로 내려간다.
               구분선 "│"은 장소 묶음 왼쪽 간격 가운데에 그려, 줄 맨 앞으로 내려가면 overflow-hidden 에 가려진다 */}
          <p className="mt-1 hidden flex-wrap items-center gap-x-[18px] overflow-hidden text-[13px] leading-tight text-gray-600 md:flex">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <CalendarDays className="size-3.5 flex-shrink-0 text-brand-point-ink" aria-hidden />
              {when}
            </span>
            {place && (
              <span className="relative inline-flex items-center gap-1.5 whitespace-nowrap before:absolute before:left-[-9.5px] before:top-1/2 before:h-3.5 before:w-px before:-translate-y-1/2 before:bg-gray-300">
                <MapPin className="size-3.5 flex-shrink-0 text-brand-point-ink" aria-hidden />
                {place}
              </span>
            )}
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
