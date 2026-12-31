"use client";

/**
 * 메인 히어로 슬라이드 1장 + 인디케이터.
 *  - 메인(HeroSlider)은 mode="responsive" (모바일 클래스 + md: PC 클래스)
 *  - 관리자 메인이미지 탭 미리보기는 mode="pc"(1440×380 을 축소) / "mo"(375×240) 로 고정해 같은 화면을 그린다.
 *  - 글자 톤 스타일은 ./heroTone.ts 한 곳에서 관리.
 */
import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import type { HeroSlideData, HeroTone } from "../lib/hero";
import { stripTitleTag } from "../lib/partyTitle";
import { HERO_INTERVAL_MS } from "../lib/hero";
import { HERO_TONE, HERO_BADGE, HERO_TONE_TRANSITION, toneClass, type HeroViewMode } from "./heroTone";

/** 화면 모드별 클래스 — [모바일, PC 고정, 반응형(모바일 + md:)] */
const pick = (mode: HeroViewMode, mo: string, pc: string, resp: string) =>
  mode === "mo" ? mo : mode === "pc" ? pc : resp;

/** 슬라이드 식별자 — 같은 슬라이드면 다시 그리지 않도록 (기본 브랜드 → 저장된 브랜드 교체 시에만 크로스페이드) */
export const heroSlideKey = (s: HeroSlideData) =>
  s.type === "brand" ? `brand:${s.imagePc}|${s.imageMo}` : `party:${s.partyId}`;

type SlideProps = {
  slide: HeroSlideData;
  mode: HeroViewMode;
  active?: boolean;          // Ken Burns 확대 진행
  reducedMotion?: boolean;
  priority?: boolean;        // 첫 슬라이드 이미지만 eager + fetchPriority high
  firstEntry?: boolean;      // 페이지 첫 진입 — 기존 fadeInUp(y 40, 0.8s), 이후 전환은 y 20
  interactive?: boolean;     // false = 관리자 미리보기(링크·스크롤 없음)
};

export default function HeroSlide({ slide, mode, active = true, reducedMotion = false, priority = false, firstEntry = false, interactive = true }: SlideProps) {
  const isParty = slide.type === "party";
  const alt = isParty ? stripTitleTag(slide.alt) : slide.alt;   // 제목 앞의 [3545]는 손님 화면에 보이지 않게
  const ownImage = !!(slide.imagePc || slide.imageMo);
  // 전용 이미지가 없는 파티 슬라이드는 파티 대표이미지(imageUrl)를 흐린 배경 + 원본 비율로 보여주고 흰 글자 고정
  const toneMo: HeroTone = isParty && !ownImage ? "dark" : slide.toneMo;
  const tonePc: HeroTone = isParty && !ownImage ? "dark" : slide.tonePc;
  const t = (part: Parameters<typeof toneClass>[0]) => `${toneClass(part, toneMo, tonePc, mode)} ${HERO_TONE_TRANSITION}`;

  // ── 배경 이미지 ──
  const loading = priority ? "eager" : "lazy";
  const fetchPriority = priority ? "high" : "auto";
  const focusStyle = { "--fm": slide.focusMo, "--fp": slide.focusPc } as CSSProperties;
  const objPos = pick(mode, "object-[var(--fm)]", "object-[var(--fp)]", "object-[var(--fm)] md:object-[var(--fp)]");
  const imgCls = `absolute inset-0 w-full h-full object-cover ${objPos} select-none`;
  const pcSrc = slide.imagePc ?? slide.imageMo ?? "";
  const moSrc = slide.imageMo ?? slide.imagePc ?? "";

  let image: ReactNode;
  if (ownImage) {
    image = mode === "responsive" ? (
      <picture>
        <source media="(min-width: 768px)" srcSet={pcSrc} />
        <img src={moSrc} alt={alt} loading={loading} fetchPriority={fetchPriority} draggable={false} style={focusStyle} className={imgCls} />
      </picture>
    ) : (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={mode === "pc" ? pcSrc : moSrc} alt={alt} loading={loading} draggable={false} style={focusStyle} className={imgCls} />
    );
  } else {
    const src = isParty ? (slide.fallbackImage ?? "") : "";
    image = (
      <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" aria-hidden="true" loading={loading} draggable={false} className="absolute inset-0 w-full h-full object-cover blur-2xl scale-110 brightness-50 select-none" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} loading={loading} fetchPriority={fetchPriority} draggable={false} className="absolute inset-0 w-full h-full object-contain select-none" />
      </>
    );
  }

  const background = (
    <>
      <motion.div
        className="absolute inset-0"
        initial={{ scale: 1 }}
        animate={{ scale: active && !reducedMotion ? 1.06 : 1 }}
        transition={{ duration: active && !reducedMotion ? 7 : 0, ease: "linear" }}
      >
        {image}
      </motion.div>
      {/* 오버레이 — 모바일: 전체 세로 그라디언트 / PC: 왼쪽에서 오른쪽 */}
      {mode !== "pc" && (
        <div className={`absolute inset-0 pointer-events-none ${HERO_TONE[toneMo].overlayMo} ${mode === "responsive" ? "md:hidden" : ""}`} />
      )}
      {mode !== "mo" && (
        <div className={`absolute pointer-events-none ${HERO_TONE[tonePc].overlayPc} ${mode === "responsive" ? "hidden md:block" : ""}`} />
      )}
    </>
  );

  // ── 글자 블록 ──
  // PC 글자 크기·여백은 화면 폭에 비례(clamp + vw). 관리자 미리보기(mode="pc")는 1440px 화면을 축소해 그리므로
  // vw 대신 같은 식을 폭 1440px 에서 계산한 고정값을 쓴다 — 반응형 값을 바꾸면 pc 값도 함께 다시 계산할 것.
  // 왼쪽 시작선은 헤더 로고와 같다 (Header.tsx 컨테이너와 같은 max-w-7xl · px-6 lg:px-10).
  const layer = pick(mode,
    "absolute inset-0 z-10 flex items-center px-5 pointer-events-none",
    "absolute inset-0 z-10 flex items-center pointer-events-none",
    "absolute inset-0 z-10 flex items-center px-5 pointer-events-none md:px-0");
  const inner = pick(mode, "w-full", "max-w-7xl mx-auto w-full px-10", "w-full md:max-w-7xl md:mx-auto md:px-6 lg:px-10");
  const block = pick(mode, "w-full pointer-events-auto", "max-w-none pointer-events-auto", "w-full md:max-w-none pointer-events-auto");
  const btnSize = pick(mode,
    "h-10 px-5 text-[14px]",
    "h-12 px-7 text-[16px] whitespace-nowrap",
    "h-10 px-5 text-[14px] md:h-12 md:px-7 md:text-[16px] md:whitespace-nowrap");
  const btnCls = `inline-flex items-center justify-center gap-2 rounded-full font-bold shadow-xl ${btnSize} ${t("button")}`;
  const metaSize = pick(mode, "text-[13px]", "text-[16px]", "text-[13px] md:text-[clamp(14px,1.1vw,16px)]");

  const textAnim = reducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.4 } }
    : firstEntry
      ? { initial: { opacity: 0, y: 40 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, ease: "easeOut" as const } }
      : { initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, ease: "easeOut" as const } };

  let content: ReactNode;
  if (slide.type === "brand") {
    content = (
      <div className={`${block} ${t("shadow")}`}>
        <h1 className={`font-black tracking-tight break-keep text-balance ${pick(mode,
          "text-[1.7rem] leading-[1.25]",
          "text-[50px] leading-[1.2]",
          "text-[1.7rem] leading-[1.25] md:text-[clamp(2rem,3.5vw,3.25rem)] md:leading-[1.2]")} ${t("title")}`}>
          {slide.title}
        </h1>
        <p className={`font-semibold break-keep ${pick(mode,
          "mt-1.5 text-[13px] leading-relaxed",
          "mt-3 text-[18px] leading-[1.6]",
          "mt-1.5 text-[13px] leading-relaxed md:mt-3 md:text-[clamp(15px,1.25vw,18px)] md:leading-[1.6]")} ${t("body")}`}>
          숫자와 스펙으로 재단되는 관계를 넘어, 모든 인연과 깊게 마주하는 로테이션 매칭파티를 경험하세요.
        </p>
      </div>
    );
  } else {
    const badge = slide.almostFull ? { text: "마감 임박", cls: HERO_BADGE.almost } : { text: "모집 중", cls: HERO_BADGE.open };
    const inside = (
      <>
        <span className={`inline-block rounded-full font-black ${pick(mode, "px-2.5 py-1 text-xs mb-1.5", "px-3 py-1 text-sm mb-3", "px-2.5 py-1 text-xs mb-1.5 md:px-3 md:text-sm md:mb-3")} ${badge.cls}`}>
          {badge.text}
        </span>
        {/* PC 파티명은 폭 16em(≈ 화면 왼쪽 절반) 안에서 줄바꿈 — 긴 이름이 오른쪽 인물을 덮지 않도록 */}
        <h2 className={`font-black tracking-tight break-keep line-clamp-2 ${pick(mode,
          "text-[1.35rem] leading-[1.25] mb-1.5",
          "text-[40px] leading-[1.2] mb-3 max-w-[16em]",
          "text-[1.35rem] leading-[1.25] mb-1.5 md:text-[clamp(1.75rem,2.8vw,2.75rem)] md:leading-[1.2] md:mb-3 md:max-w-[16em]")} ${t("title")}`}>
          {stripTitleTag(slide.title)}
        </h2>
        {/* 일시 한 줄, 장소(주소) 다음 줄 — 남은 자리는 표시하지 않는다 */}
        <div className={pick(mode, "space-y-0.5 mb-3", "space-y-1 mb-5", "space-y-0.5 mb-3 md:space-y-1 md:mb-5")}>
          {slide.dateString && <p className={`${metaSize} font-bold tabular-nums ${t("body")}`}>{slide.dateString}</p>}
          {slide.location && <p className={`${metaSize} font-medium break-keep ${t("body")}`}>{slide.location}</p>}
        </div>
        <span className={btnCls}>이 파티 신청하기 <ArrowRight size={18} /></span>
      </>
    );
    content = interactive ? (
      <Link href={slide.href} draggable={false} className={`${block} block ${t("shadow")}`}>{inside}</Link>
    ) : (
      <div className={`${block} ${t("shadow")}`}>{inside}</div>
    );
  }

  return (
    <div className="absolute inset-0">
      {/* 파티 슬라이드는 이미지 전체가 상세 링크 (키보드 이동은 글자 블록 링크 하나로) */}
      {isParty && interactive ? (
        <Link href={slide.href} aria-label={`${stripTitleTag(slide.title)} 상세 보기`} tabIndex={-1} draggable={false} className="absolute inset-0 block cursor-pointer">
          {background}
        </Link>
      ) : (
        <div className="absolute inset-0">{background}</div>
      )}
      <div className={layer}>
        <div className={inner}>
          <motion.div key={heroSlideKey(slide)} {...textAnim}>{content}</motion.div>
        </div>
      </div>
    </div>
  );
}

type IndicatorProps = {
  count: number;
  index: number;
  onSelect?: (i: number) => void;
  tonePc: HeroTone;
  mode: HeroViewMode;
  running?: boolean;   // 활성 바가 6초 동안 채워짐 (일시정지면 가득 찬 채)
  cycleKey?: string | number;
};

/** 인디케이터 — 모바일: 오른쪽 위 반투명 캡슐(이미지 밝기와 무관하게 보임) / PC: 오른쪽 아래, 톤별 색 */
export function HeroIndicators({ count, index, onSelect, tonePc, mode, running = true, cycleKey }: IndicatorProps) {
  if (count <= 1) return null;
  const pcColors = HERO_TONE[tonePc].indicatorPc;
  const bars = (variant: "mo" | "pc") => Array.from({ length: count }, (_, i) => {
    const activeBar = i === index;
    const track = variant === "mo" ? "w-6 bg-white/40" : `w-10 ${pcColors.track}`;
    const fill = variant === "mo" ? "bg-white" : pcColors.fill;
    return (
      <button
        key={i}
        type="button"
        onClick={onSelect ? () => onSelect(i) : undefined}
        tabIndex={onSelect ? undefined : -1}
        aria-label={`${i + 1}번째 슬라이드 보기`}
        aria-current={activeBar ? "true" : undefined}
        className={`${variant === "mo" ? "py-1.5 -my-1.5 px-0.5" : "py-3 -my-3 px-0.5"} cursor-pointer`}
      >
        <span className={`relative block h-[3px] rounded-full overflow-hidden ${track} ${HERO_TONE_TRANSITION}`}>
          {activeBar && (
            <motion.span
              key={`${cycleKey ?? ""}-${index}`}
              className={`absolute inset-y-0 left-0 rounded-full ${fill} ${HERO_TONE_TRANSITION}`}
              initial={{ width: running ? "0%" : "100%" }}
              animate={{ width: "100%" }}
              transition={{ duration: running ? HERO_INTERVAL_MS / 1000 : 0, ease: "linear" }}
            />
          )}
        </span>
      </button>
    );
  });
  return (
    <>
      {mode !== "pc" && (
        <div className={`absolute top-4 right-4 z-20 flex items-center gap-1 bg-black/25 backdrop-blur-sm px-2 py-1.5 rounded-full ${mode === "responsive" ? "md:hidden" : ""}`}>
          {bars("mo")}
        </div>
      )}
      {mode !== "mo" && (
        <div className={`absolute z-20 items-center gap-2 ${mode === "responsive"
          ? "hidden md:flex md:bottom-[clamp(20px,2.2vw,32px)] md:right-6 lg:right-10"
          : "flex bottom-[31.68px] right-10"}`}>
          {bars("pc")}
        </div>
      )}
    </>
  );
}
