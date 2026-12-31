"use client";

import { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence, Variants } from "framer-motion";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import Header from "./components/Header";
import HeroSlider from "./components/HeroSlider";
import PartyCalendar from "./components/PartyCalendar";
import WelcomeNotice from "./components/WelcomeNotice";
import HomeGuide from "./components/HomeGuide";
import Footer from "./components/Footer";
import ReviewBoard from "./components/ReviewBoard";
import GalleryGrid from "./components/gallery/GalleryGrid";
import GalleryAllSheet from "./components/gallery/GalleryAllSheet";
import GalleryLightbox from "./components/gallery/GalleryLightbox";
import type { GalleryItem } from "./components/gallery/types";
import { FAQS, type Party, type MemberCard } from "./lib/data";
import { usePartiesLive } from "./lib/useParties";
import { useWelcome } from "./lib/welcome";
import { useMinuteNow } from "./lib/useMinuteNow";
import { partyWhenText, partyKindText, partyTargetText } from "./lib/partySummary";

/** 참가자 마키 — 카드 1장이 지나가는 시간(초). 한 바퀴 = 카드 수 × 이 값이라 인원이 늘어도 흐르는 속도가 같다 */
const PARTICIPANT_SEC_PER_CARD = 2;
/** 마키 한 바퀴의 최소 카드 수 — 회원이 이보다 적으면 같은 목록을 이어 붙인다 */
const MEMBER_LOOP_MIN = 10;
/** 참가자 카드 키워드 칩 — 한 줄에 놓을 개수 */
const KEYWORDS_PER_ROW = 3;
/**
 * 기본 현장스케치 이미지(/images/gallery/g1~g9.png)는 같은 이름의 .webp 로 바꿔 보여준다 (용량 절감).
 * 관리자가 예전에 등록한 DB 항목이 .png 경로를 가리켜도 그대로 동작하도록 원본 .png 파일은 남겨 둔다.
 */
const STATIC_GALLERY_PNG = /^\/images\/gallery\/g[1-9]\.png$/;
const withWebpGallery = <T extends { image_path: string }>(item: T): T =>
  STATIC_GALLERY_PNG.test(item.image_path) ? { ...item, image_path: item.image_path.replace(/\.png$/, ".webp") } : item;
/** 관리자가 올린 현장스케치가 없을 때 보여줄 기본 이미지 9장 */
const GALLERY_FALLBACK: GalleryItem[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ({
  id: -i,
  image_path: `/images/gallery/g${i}.webp`,
  alt_text: `갤러리 이미지 ${i}`,
  sort_order: i * 10,
}));

/**
 * 메인 화면 (화면이 열린 뒤 동작하는 부분). app/page.tsx(서버)가 배포 당시 앞으로 열릴 파티를 initialParties 로 넘긴다.
 * 그 일정은 오래된 값일 수 있어 화면에는 쓰지 않고, 자바스크립트를 쓰지 않는 검색엔진용 목록(noscript)에만 넣는다.
 */
export default function HomeClient({ initialParties = [] }: { initialParties?: Party[] }) {
  const welcome = useWelcome("/");   // 회차 없이 가입하고 막 들어왔으면 달력 위 안내 (docs/specs/apply-flow-copy-cleanup.md A-2)
  const [faqOpenIndex, setFaqOpenIndex] = useState<number | null>(null);   // FAQ — 처음엔 모두 접어 둔다
  const [selectedGalleryIndex, setSelectedGalleryIndex] = useState<number | null>(null);   // 라이트박스로 크게 보는 사진 순번
  const [galleryAllOpen, setGalleryAllOpen] = useState(false);   // 현장스케치 "전체 사진 보기" 시트
  const [currentGalleryPage, setCurrentGalleryPage] = useState(0);   // 6장씩 가로 슬라이드 페이지 인덱스
  // 후기 갤러리 — DB 라이브 fetch (관리자가 수정 시 BroadcastChannel + 폴링으로 즉시 반영)
  const [galleryItems, setGalleryItems] = useState<GalleryItem[]>([]);
  // 화면에 보여줄 사진 — 관리자 사진이 없으면 기본 이미지 (그리드·전체보기·라이트박스 공통)
  const galleryShown = galleryItems.length > 0 ? galleryItems : GALLERY_FALLBACK;
  // 회원 소개 카드 — null = 아직 불러오는 중(자리만 잡아 둔다), [] = 회원이 없거나 불러오지 못함(구역을 숨긴다)
  const [members, setMembers] = useState<MemberCard[] | null>(null);
  const { parties: LIVE_PARTIES, state: partiesState, reload: reloadParties } = usePartiesLive();
  // 취소된 파티는 메인에서 숨긴다 — 상세 주소로 들어오면 취소 안내 (docs/specs/party-recruit-close-cancel.md 3장)
  const PARTIES = useMemo(() => LIVE_PARTIES.filter(p => !p.cancelledAt), [LIVE_PARTIES]);

  // 후기 갤러리 fetch — 관리자 변경 시 BroadcastChannel('woollim_gallery') 으로 즉시 동기화
  useEffect(() => {
    let cancelled = false;
    const loadGallery = () => {
      fetch("/api/gallery.php", { cache: "no-store" })
        .then(r => r.ok ? r.json() : [])
        .then((data) => { if (!cancelled && Array.isArray(data)) setGalleryItems(data.map(withWebpGallery)); })
        .catch(() => {});
    };
    loadGallery();

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("woollim_gallery");
      channel.addEventListener("message", loadGallery);
    } catch {}
    const onVis = () => { if (document.visibilityState === "visible") loadGallery(); };
    window.addEventListener("focus", loadGallery);
    document.addEventListener("visibilitychange", onVis);
    const interval = setInterval(loadGallery, 30000);

    return () => {
      cancelled = true;
      channel?.removeEventListener("message", loadGallery);
      channel?.close();
      window.removeEventListener("focus", loadGallery);
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(interval);
    };
  }, []);

  // 회원 소개 카드 fetch (DB users 테이블 기반, 프로필을 채운 가입 회원)
  useEffect(() => {
    let cancelled = false;
    const fetchParticipants = () => {
      fetch("/api/participants.php", { cache: "no-store" })
        .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
        .then((data) => { if (!Array.isArray(data)) throw new Error("형식 오류"); if (!cancelled) setMembers(data); })
        // 처음부터 못 불러오면 숨긴다. 이미 보여준 뒤 새로고침만 실패한 경우는 보던 회원을 그대로 둔다
        .catch(() => { if (!cancelled) setMembers(prev => prev ?? []); });
    };
    fetchParticipants();

    // 관리자 회원 삭제 → 즉시 명단에서 제외 (캐시 무효화)
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("woollim_users");
      channel.addEventListener("message", fetchParticipants);
    } catch {}
    const onVisibility = () => { if (document.visibilityState === "visible") fetchParticipants(); };
    window.addEventListener("focus", fetchParticipants);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      channel?.removeEventListener("message", fetchParticipants);
      channel?.close();
      window.removeEventListener("focus", fetchParticipants);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // 마키 한 바퀴에 넣을 카드 — 실제 회원만. 회원이 적으면 같은 목록을 이어 붙여 빈칸 없이 흐르게 한다
  const memberCount = members?.length ?? 0;
  const memberLoop = useMemo(
    () => members?.length ? Array.from({ length: Math.ceil(MEMBER_LOOP_MIN / members.length) }, () => members).flat() : [],
    [members]
  );

  // 1분마다 갱신 — 마감·종료 시점에 달력이 바로 바뀌게. 화면이 열리기 전(정적 HTML)에는 null
  const now = useMinuteNow();

  // v8.0 하이드레이션 깜빡임 방지 — SSR/초기 hydration 단계에서는 빌드 시점 데이터가 노출되므로,
  // 컴포넌트 마운트 후 useParties / gallery / participants 의 1차 라이브 fetch 가 충분히 settle 될 때까지
  // 동적 콘텐츠를 opacity-0 으로 숨기고 그 후 부드럽게 fade-in.
  // (정적 컨테이너/레이아웃은 그대로 노출되어 layout shift 없이 스켈레톤 역할 수행)
  const [contentReady, setContentReady] = useState(false);
  useEffect(() => {
    // 250ms 는 useParties.ts no-store fetch 의 평균 응답시간 (LAN/광대역 기준).
    // 빠르게 finish 한 경우에도 자연스러운 fade-in 을 위해 최소 1프레임 보장.
    const t = window.setTimeout(() => setContentReady(true), 250);
    return () => window.clearTimeout(t);
  }, []);

  const fadeInUp: Variants = {
    hidden: { opacity: 0, y: 40 },
    visible: { opacity: 1, y: 0, transition: { duration: 0.8, ease: "easeOut" } }
  };

  return (
    <div className="flex flex-col min-h-screen text-brand-black pb-0">
      <Header />
      
      <main className="flex-1">
        {/* 낮은 띠 모양 롤링 히어로 (1번 브랜드 + 모집중 파티 최대 3장, app/components/HeroSlider.tsx) */}
        <HeroSlider />

        {welcome && (
          <div className="bg-white px-4 pt-6 md:px-6 md:pt-10">
            <WelcomeNotice className="mx-auto max-w-[1120px]" title="가입이 끝났어요!" body="참가할 날짜를 골라 주세요." />
          </div>
        )}

        {/* 달력 — 회차 고르기 (#schedule, #apply 모두 여기) */}
        <PartyCalendar parties={PARTIES} loadState={partiesState} onReload={reloadParties} now={now} />
        {initialParties.length > 0 && (
          <noscript>
            <ul className="mx-auto max-w-[1120px] px-4 pb-8">
              {initialParties.map(p => (
                <li key={p.id}><Link href={`/party/${p.id}`}>{[partyWhenText(p), partyKindText(p), partyTargetText(p), p.location].filter(Boolean).join(" · ")}</Link></li>
              ))}
            </ul>
          </noscript>
        )}

        <HomeGuide />

        {/* Gallery Section */}
        <section id="gallery" className="py-16 md:py-32 px-4 md:px-6 bg-brand-black text-white">
          <div className="max-w-7xl mx-auto">
            <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={fadeInUp} className="text-center mb-10 md:mb-16">
              <h2 className="text-4xl md:text-6xl font-bold mb-4 md:mb-6 tracking-tight">현장스케치</h2>
              <p className="text-sm md:text-lg text-gray-400 max-w-2xl mx-auto leading-relaxed break-keep px-2">
                설렘과 온기가 가득했던 생생한 순간들
              </p>
            </motion.div>
            
            {/* 그리드 — 페이지당 6장 (PC 3x2 / 모바일 2x3), 화살표·점·스와이프·마우스 드래그 + 아래 컨트롤 바. app/components/gallery/ */}
            {/* v8.0 — 갤러리 이미지가 fetch 응답 후 swap 되며 발생하는 깜빡임을 mounted gate 로 차단 */}
            <div className={`transition-opacity duration-500 ease-out ${contentReady ? "opacity-100" : "opacity-0"}`}>
              <GalleryGrid
                items={galleryShown}
                page={currentGalleryPage}
                setPage={setCurrentGalleryPage}
                onOpen={setSelectedGalleryIndex}
                onOpenAll={() => setGalleryAllOpen(true)}
              />
            </div>
          </div>
        </section>

        <ReviewBoard />

        {/* 회원 소개 — 한 줄 마키(app/globals.css .participants-track / .participants-row). 회원이 없거나 불러오지 못하면 숨긴다 */}
        {members !== null && memberCount === 0 ? (
          /* 숨겼을 때도 메뉴 "회원 소개"(/#participants)가 이 자리로 이동하도록 위치만 남긴다 */
          <div id="participants" />
        ) : (
        <section id="participants" className="py-16 md:py-24 bg-brand-lightgray overflow-hidden">
          <div className="max-w-7xl mx-auto px-4 md:px-6 mb-8 md:mb-12">
            <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={fadeInUp} className="text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-xs text-brand-point-ink mb-3 md:mb-4">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-point" aria-hidden="true" />
                실시간 업데이트
              </span>
              <h2 className="text-3xl md:text-5xl font-bold mb-4 md:mb-6 tracking-tight">어울림 회원을 소개해요</h2>
              <p className="text-sm md:text-lg text-gray-500">본인인증을 마친 회원들의 직업과 관심사예요.</p>
            </motion.div>
          </div>

          {/* v8.0 — 회원 카드가 /api/participants.php 응답으로 늘어나며 발생하는 깜빡임 차단 */}
          <div className={`participants-track min-h-[128px] md:min-h-[160px] transition-opacity duration-500 ease-out ${contentReady ? "opacity-100" : "opacity-0"}`}>
            {/* 같은 목록을 2번 이어 붙여 -50% 이동으로 끊김 없이 반복. pr = gap → 절반 지점이 정확히 카드 경계 */}
            <div
              className="participants-row flex items-stretch gap-3 md:gap-4 pr-3 md:pr-4 w-max"
              style={{ animationDuration: `${memberLoop.length * PARTICIPANT_SEC_PER_CARD}s` }}
            >
              {[...memberLoop, ...memberLoop].map((p, idx) => {
                const isCopy = idx >= memberCount;
                const isMale = p.gender === "male";
                return (
                  /* 카드 폭 = 내용(직업 줄·키워드 첫 줄 중 긴 쪽)에 맞춤 → 오른쪽이 비지 않음. 최대 폭을 넘는 직업만 말줄임 */
                  <div
                    key={`${p.id}-${idx}`}
                    aria-hidden={isCopy || undefined}
                    className={`participants-card w-max max-w-[280px] md:max-w-[360px] flex-shrink-0 p-3.5 md:p-5 rounded-2xl bg-white border border-gray-100 transition-colors hover:border-brand-point${isCopy ? " participants-copy" : ""}`}
                  >
                    <div className="flex items-center gap-2.5 md:gap-3">
                      <div className={`w-[38px] h-[38px] md:w-12 md:h-12 flex-shrink-0 rounded-full flex items-center justify-center text-[13px] md:text-[15px] font-bold ${isMale ? "bg-[#E6F1FB] text-[#0C447C]" : "bg-[#FCE4EC] text-[#72243E]"}`}>
                        {isMale ? "남" : "여"}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-[15px] md:text-lg font-bold text-gray-900 leading-snug truncate">{p.job}</h3>
                        {p.age && (
                          <p className="text-[13px] md:text-[15px] font-bold text-brand-point-ink leading-snug">{p.age}</p>
                        )}
                      </div>
                    </div>
                    {p.keywords.length > 0 && (
                      /* 키워드는 3개씩 끊어 줄을 나눈다(5개 → 3+2). 한 줄이 넘칠 때만 그 줄 안에서 줄바꿈 */
                      <div className="mt-2.5 md:mt-3 space-y-1.5">
                        {Array.from({ length: Math.ceil(p.keywords.length / KEYWORDS_PER_ROW) }, (_, rIdx) =>
                          p.keywords.slice(rIdx * KEYWORDS_PER_ROW, (rIdx + 1) * KEYWORDS_PER_ROW)
                        ).map((row, rIdx) => (
                          <div key={rIdx} className="flex flex-wrap gap-1.5">
                            {row.map((k, kIdx) => (
                              <span key={kIdx} className="bg-gray-50 text-gray-600 border border-gray-100 text-xs md:text-[13px] px-2.5 md:px-3 py-0.5 md:py-1 rounded-full whitespace-nowrap">#{k}</span>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        )}

        {/* FAQ Accordion Section — 가운데 1단. 데이터·추가 블록은 app/lib/data.ts FAQS */}
        <section id="faq" className="py-16 md:py-32 px-4 md:px-6 bg-white">
          <div className="max-w-[820px] mx-auto">
            <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={fadeInUp} className="text-center mb-10 md:mb-14">
              <h2 className="text-4xl md:text-5xl font-extrabold tracking-tight">자주 묻는 질문</h2>
              <p className="mt-3 md:mt-4 text-sm md:text-lg text-gray-600 break-keep">참가 전 가장 많이 물어보시는 내용을 모았어요.</p>
            </motion.div>

            <div className="border-t-2 border-black">
              {FAQS.map((faq, index) => {
                const isOpen = faqOpenIndex === index;
                const qId = `faq-q-${faq.id}`;
                const aId = `faq-a-${faq.id}`;
                return (
                  <div key={faq.id} className="border-b border-gray-200">
                    <h3>
                      <button
                        type="button"
                        id={qId}
                        aria-expanded={isOpen}
                        aria-controls={aId}
                        onClick={() => setFaqOpenIndex(isOpen ? null : index)}
                        className="group w-full min-h-[72px] py-4 flex items-center gap-3 md:gap-4 text-left"
                      >
                        <span aria-hidden="true" className="w-6 md:w-7 shrink-0 text-lg md:text-xl font-extrabold text-brand-point-ink">Q</span>
                        <span className={`flex-1 text-base md:text-lg leading-snug break-keep transition-colors ${isOpen ? "font-bold text-black" : "font-medium text-gray-800 group-hover:text-black"}`}>
                          {faq.q}
                        </span>
                        <span className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center transition-colors duration-300 ${isOpen ? "bg-black text-white" : "bg-brand-lightgray text-gray-700 group-hover:bg-gray-200"}`}>
                          <ChevronDown size={18} aria-hidden="true" className={`transition-transform duration-300 ${isOpen ? "rotate-180" : ""}`} />
                        </span>
                      </button>
                    </h3>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          id={aId}
                          role="region"
                          aria-labelledby={qId}
                          initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          {/* 왼쪽 들여쓰기 = Q 너비 + 간격 (w-6+gap-3 / md:w-7+gap-4) */}
                          <div className="pl-9 md:pl-11 pb-5 md:pb-6">
                            <div className="bg-brand-lightgray rounded-2xl p-5 md:p-6">
                              <p className="font-bold text-black text-[15px] md:text-base leading-relaxed break-keep">{faq.lead}</p>
                              {faq.body && (
                                <p className="mt-2 text-sm md:text-[15px] text-gray-600 leading-relaxed break-keep whitespace-pre-line">{faq.body}</p>
                              )}

                              {faq.steps && (
                                <ol className="mt-4 flex flex-wrap gap-2.5">
                                  {faq.steps.map((step, sIdx, all) => {
                                    const isLast = sIdx === all.length - 1;
                                    return (
                                      <li key={step.label} className={`grow basis-[150px] bg-white rounded-xl p-3.5 border ${isLast ? "border-brand-point-ink" : "border-transparent"}`}>
                                        <div className="flex items-center gap-2">
                                          <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-xs font-bold text-white ${isLast ? "bg-brand-point-ink" : "bg-black"}`}>{sIdx + 1}</span>
                                          <span className="text-sm font-bold text-black">{step.label}</span>
                                        </div>
                                        <p className="mt-2 text-[13px] text-gray-600 leading-relaxed break-keep">{step.desc}</p>
                                      </li>
                                    );
                                  })}
                                </ol>
                              )}

                              {faq.refund && (
                                <ul className="mt-4 bg-white rounded-xl p-4 md:p-5 space-y-3">
                                  {faq.refund.map(r => (
                                    <li key={r.when} className="flex items-center gap-2.5 md:gap-3">
                                      {/* 기간·비율 칸은 한 줄 고정 — 글자 폭이 넓은 윈도우 글꼴이면 칸이 그만큼만 넓어진다(맥은 기존 폭 그대로) */}
                                      <span className="min-w-[116px] shrink-0 whitespace-nowrap text-[13px] md:text-sm font-medium text-gray-700">{r.when}</span>
                                      <span aria-hidden="true" className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
                                        <span className="block h-full rounded-full bg-brand-point" style={{ width: `${r.value}%` }} />
                                      </span>
                                      <span className={`min-w-[60px] shrink-0 whitespace-nowrap text-right text-[13px] md:text-sm font-bold ${r.value === 0 ? "text-red-700" : "text-black"}`}>{r.pct}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}

                              {faq.chips && (
                                <ul className="mt-4 flex flex-wrap gap-2">
                                  {faq.chips.map(chip => (
                                    <li key={chip} className="inline-flex items-center gap-1.5 bg-white rounded-full px-3.5 py-1.5 text-[13px] md:text-sm font-medium text-gray-800">
                                      <Check size={15} strokeWidth={2.5} aria-hidden="true" className="text-brand-point-ink" />
                                      {chip}
                                    </li>
                                  ))}
                                </ul>
                              )}

                              {faq.link && (
                                <Link
                                  href={faq.link.href}
                                  className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-black px-4 py-2 text-sm font-bold text-black hover:bg-black hover:text-white transition-colors"
                                >
                                  {faq.link.label}
                                  <ArrowRight size={16} aria-hidden="true" />
                                </Link>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>

            {/* 문의 카드 — 모바일은 flex-wrap 으로 버튼이 아래 줄로 */}
            <div className="mt-10 md:mt-14 bg-black text-white rounded-[20px] p-6 md:p-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
              <div>
                <p className="font-bold text-lg md:text-xl">원하는 답을 찾지 못하셨나요?</p>
                <p className="mt-1 text-sm md:text-base text-gray-300 break-keep">고객센터로 남겨주시면 확인 후 답변드릴게요.</p>
              </div>
              <Link
                href="/report"
                className="inline-flex items-center justify-center gap-1.5 h-12 px-6 rounded-full bg-brand-point text-black text-sm md:text-base font-bold hover:bg-white transition-colors"
              >
                고객센터 문의하기
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />

      {/* 현장스케치 전체 사진 보기 시트 → 사진을 누르면 그 위에 라이트박스 */}
      <GalleryAllSheet
        open={galleryAllOpen}
        items={galleryShown}
        onClose={() => setGalleryAllOpen(false)}
        onSelect={setSelectedGalleryIndex}
      />
      <GalleryLightbox
        items={galleryShown}
        index={selectedGalleryIndex}
        onClose={() => setSelectedGalleryIndex(null)}
        onIndexChange={setSelectedGalleryIndex}
      />
    </div>
  );
}
