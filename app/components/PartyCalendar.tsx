"use client";

/**
 * 메인 달력 — 회차를 고르는 곳 (docs/specs/homepage-improvement-2026-12.md PR 9).
 *  - 휴대폰·PC 가 같은 달력을 쓴다. PC(lg~)는 왼쪽 달력, 오른쪽 고른 회차 상자 / 그보다 좁으면 위아래.
 *  - 색은 상태만: 신청 가능 = 로고색, 마감·지난 회차 = 회색. 나이대는 글자로 적는다.
 *  - 만 나이는 보여줄 회차만 거른다. 신청 자격은 지금처럼 checkEligibility 가 참가 화면에서 판단한다.
 *  - 최신 일정을 받기 전에는 배포 당시 일정을 보여주지 않고 "불러오는 중"으로 둔다.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, RotateCw } from "lucide-react";
import { partyRecruitState, partyStockStatus, partyTypeOf, partyHasDiscount, partyHasOptions, stockWithRecruit, withLiveCounts, PARTY_TYPES, type Party, type PartyType } from "../lib/data";
import { calculateAge } from "../lib/eligibility";
import { cameBackHere } from "../lib/navHistory";
import { partyShortDate } from "../lib/partySeo";
import { partyAgeText, partyFees, partyKindText, partyPlaceText, partyTargetText, partyTimeText, partyWhenText } from "../lib/partySummary";
import { daysUntil } from "../lib/refund";
import type { PartiesLoadState } from "../lib/useParties";
import { useAuth } from "../context/AuthContext";
import DiscountBadge from "./DiscountBadge";
import RefundNotice from "./RefundNotice";

/** 처음 고르는 회차 — 이만큼 이상 남은 가장 가까운 회차(100% 환불이 되는 기간) */
const FIRST_PICK_MIN_DAYS = 5;
/** 로그인 확인을 기다리는 최대 시간 — 회원 나이로 거르기 전 달력이 잠깐 보였다 바뀌지 않게 */
const AUTH_WAIT_MS = 1500;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const TYPE_TABS: { type: PartyType; label: string }[] = [
  { type: "matching", label: "로테이션 소개팅" },
  { type: "solo", label: "솔로파티" },
];

/** 파티 상세로 갈 때 저장하는 달력 상태 (sessionStorage) — 뒤로 돌아오면 되살린다 */
const HOME_RETURN_KEY = "woollim_home_return";
type HomeReturn = { offset: number; month: string | null; picked: string | null; age: number | null | "auto"; type: PartyType };

type SessionStatus = "open" | "soon" | "full" | "ended";
type Session = { party: Party; status: SessionStatus; maleFull: boolean; femaleFull: boolean };
const canApply = (s: Session) => s.status === "open" || s.status === "soon";

const ymOf = (ymd: string) => ymd.slice(0, 7);
const toYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addMonth = (ym: string, n: number) => toYmd(new Date(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)).slice(0, 7);
const dayLabel = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`;
};

const BADGE: Record<SessionStatus, { label: string; cls: string }> = {
  open:  { label: "모집 중",   cls: "bg-brand-point text-black" },
  soon:  { label: "마감 임박", cls: "bg-danger text-white" },
  full:  { label: "마감",      cls: "bg-gray-900 text-white" },
  ended: { label: "모집종료",  cls: "bg-gray-200 text-gray-700" },
};

export default function PartyCalendar({ parties, loadState, onReload, now }: {
  parties: Party[];            // 취소된 파티를 뺀 최신 일정
  loadState: PartiesLoadState;
  onReload: () => void;
  now: Date | null;
}) {
  const { partyCounts, profile, isLoggedIn, mounted } = useAuth();
  const [typeTab, setTypeTab] = useState<PartyType>("matching");
  const [ageChoice, setAgeChoice] = useState<number | null | "auto">("auto");   // auto = 로그인 회원의 만 나이
  const [picked, setPicked] = useState<string | null>(null);                    // null = 처음 고르는 회차 규칙
  const [monthView, setMonthView] = useState<string | null>(null);              // null = 고른 날짜의 달
  const [authWaited, setAuthWaited] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setAuthWaited(true), AUTH_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);

  // /?type=solo#apply — 솔로파티 탭으로 바로 열기
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("type");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 주소는 화면이 열린 뒤에만 읽을 수 있다(정적 HTML)
    if (t && (PARTY_TYPES as readonly string[]).includes(t)) setTypeTab(t as PartyType);
  }, []);

  /* ── 참가 화면 → 뒤로가기 시 보던 달·날짜 되살리기 ──
   * 뒤로가기로 돌아온 경우(cameBackHere)에만. 스크롤은 달력 맨 위 기준 거리로 저장해 늦게 불러오는 내용에 밀리지 않는다. */
  const saveReturn = () => {
    const el = sectionRef.current;
    const snap: HomeReturn = { offset: el ? -el.getBoundingClientRect().top : 0, month, picked: pickedDate, age: ageChoice, type };
    try { sessionStorage.setItem(HOME_RETURN_KEY, JSON.stringify(snap)); } catch { /* 저장 실패 시 되살리기만 생략 */ }
  };
  const returnRef = useRef<HomeReturn | null | undefined>(undefined);   // Strict Mode 에서 effect 가 두 번 돌아도 같은 값
  useEffect(() => {
    if (returnRef.current === undefined) {
      let saved: HomeReturn | null = null;
      try {
        saved = JSON.parse(sessionStorage.getItem(HOME_RETURN_KEY) || "null") as HomeReturn | null;
        sessionStorage.removeItem(HOME_RETURN_KEY);
      } catch { /* 못 읽으면 되살리지 않음 */ }
      returnRef.current = saved && cameBackHere() ? saved : null;
    }
    const snap = returnRef.current;
    if (!snap) return;
    const isYmd = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
    if (isYmd(snap.month, /^\d{4}-\d{2}$/)) setMonthView(snap.month);
    if (isYmd(snap.picked, /^\d{4}-\d{2}-\d{2}$/)) setPicked(snap.picked);
    if (snap.age === null || typeof snap.age === "number") setAgeChoice(snap.age);
    if ((PARTY_TYPES as readonly string[]).includes(snap.type)) setTypeTab(snap.type);

    // 2초 동안 높이가 바뀌면 다시 맞추고, 사용자가 스크롤·터치·키 입력을 하면 멈춘다
    const scrollToSaved = () => {
      const el = sectionRef.current;
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY + (Number(snap.offset) || 0), behavior: "instant" });
    };
    const USER_EVENTS = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    const ro = new ResizeObserver(scrollToSaved);
    const timers: number[] = [];
    const stop = () => {
      ro.disconnect();
      timers.forEach(t => window.clearTimeout(t));
      USER_EVENTS.forEach(ev => window.removeEventListener(ev, stop));
    };
    ro.observe(document.body);
    USER_EVENTS.forEach(ev => window.addEventListener(ev, stop, { passive: true }));
    timers.push(window.setTimeout(scrollToSaved, 0), window.setTimeout(scrollToSaved, 300), window.setTimeout(stop, 2000));
    return stop;
  }, []);

  // 회차 상태 — 참가 화면과 같은 판정(partyRecruitState + partyStockStatus)
  const sessions = useMemo<Session[]>(() => {
    if (!now) return [];
    return parties.map(p => {
      const live = withLiveCounts(p, partyCounts[p.id]);
      const recruit = partyRecruitState(live, now);
      const stock = stockWithRecruit(partyStockStatus(live), recruit);
      const status: SessionStatus = recruit.state === "ended" ? "ended" : stock.allFull ? "full" : stock.nearlyFull ? "soon" : "open";
      return { party: p, status, maleFull: stock.maleFull, femaleFull: stock.femaleFull };
    }).sort((a, b) => a.party.calendarDate.localeCompare(b.party.calendarDate) || partyTimeText(a.party).localeCompare(partyTimeText(b.party)));
  }, [parties, partyCounts, now]);

  // 종류 탭 — 앞으로 열릴 회차가 있는 종류만
  const types = TYPE_TABS.filter(t => sessions.some(s => s.status !== "ended" && partyTypeOf(s.party) === t.type));
  const type = types.some(t => t.type === typeTab) ? typeTab : types[0]?.type ?? typeTab;
  const ofType = sessions.filter(s => partyTypeOf(s.party) === type);

  // 만 나이 — 최소·최대에 들어가는 회차를 모두 보여준다 (나이 제한이 없는 회차는 항상)
  const memberAge = isLoggedIn && profile?.birthDate && now ? calculateAge(profile.birthDate, now) || null : null;
  const age = ageChoice === "auto" ? memberAge : ageChoice;
  const limits = ofType.filter(s => s.status !== "ended").flatMap(s => [s.party.minAge, s.party.maxAge]).filter((n): n is number => typeof n === "number" && n > 0);
  const ageOptions = limits.length ? Array.from({ length: Math.max(...limits) - Math.min(...limits) + 1 }, (_, i) => Math.min(...limits) + i) : [];
  if (age !== null && !ageOptions.includes(age)) { ageOptions.push(age); ageOptions.sort((a, b) => a - b); }
  const shown = ofType.filter(s => age === null || ((s.party.minAge ?? 0) <= age && age <= (s.party.maxAge ?? 999)));

  const byDay = new Map<string, Session[]>();
  shown.forEach(s => byDay.set(s.party.calendarDate, [...(byDay.get(s.party.calendarDate) ?? []), s]));
  const upcoming = shown.filter(s => s.status !== "ended");
  const open = upcoming.filter(canApply);
  const firstPick = open.find(s => now && (daysUntil(s.party.calendarDate, now) ?? -1) >= FIRST_PICK_MIN_DAYS) ?? open[0] ?? upcoming[0];
  const pickedDate = picked && byDay.has(picked) ? picked : firstPick?.party.calendarDate ?? null;
  const pickedSessions = pickedDate ? byDay.get(pickedDate) ?? [] : [];
  const today = now ? toYmd(now) : "";
  const month = monthView ?? ymOf(pickedDate ?? (today || "2000-01"));
  const monthHasSession = shown.some(s => ymOf(s.party.calendarDate) === month);

  const resetPick = () => { setPicked(null); setMonthView(null); };
  const pickType = (t: PartyType) => {
    setTypeTab(t);
    resetPick();
    try {
      const url = new URL(window.location.href);
      if (t === "matching") url.searchParams.delete("type"); else url.searchParams.set("type", t);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch { /* 주소 갱신 실패는 무시 */ }
  };

  const ready = loadState === "ready" && now !== null && (mounted || authWaited);
  const first = new Date(+month.slice(0, 4), +month.slice(5) - 1, 1);
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const navCls = "flex size-11 items-center justify-center rounded-full bg-gray-100 text-brand-black transition-colors hover:bg-gray-200";

  return (
    <section ref={sectionRef} id="schedule" aria-label="파티 일정" className="scroll-mt-[72px] bg-white px-4 py-8 md:px-6 md:py-14 lg:scroll-mt-24">
      {/* 예전 "파티 신청" 카드 목록 주소(/#apply)도 달력으로 */}
      <div id="apply" className="scroll-mt-[104px] lg:scroll-mt-[136px]" />
      <div className="mx-auto max-w-[1120px]">
        <h2 className="text-[24px] font-black tracking-tight md:text-[34px]">날짜를 골라 신청하세요</h2>

        {!ready ? (
          <div className="mt-5 flex min-h-[420px] flex-col items-center justify-center gap-4 rounded-2xl border border-gray-200 p-8 text-center" aria-busy={loadState === "loading"} data-testid="calendar-loading">
            {loadState === "failed" ? (
              <>
                <p role="alert" className="text-[15px] font-bold text-gray-700">일정을 불러오지 못했어요.</p>
                <button type="button" onClick={onReload} className="inline-flex h-11 items-center gap-2 rounded-full bg-brand-black px-6 text-[15px] font-bold text-white hover:bg-brand-point hover:text-black">
                  <RotateCw size={16} aria-hidden /> 다시 불러오기
                </button>
              </>
            ) : (
              <p role="status" className="text-[15px] font-bold text-gray-500">일정을 불러오는 중</p>
            )}
          </div>
        ) : types.length === 0 ? (
          <div className="mt-5 rounded-2xl border border-gray-200 px-6 py-14 text-center">
            <p className="text-[15px] font-bold text-gray-700">지금 신청할 수 있는 일정이 없어요.</p>
            <p className="mt-1.5 text-[14px] text-gray-500">새 일정이 열리면 이곳에 안내해 드릴게요.</p>
          </div>
        ) : (
          <>
            {/* 종류 탭(두 종류 모두 일정이 있을 때만) · 만 나이 선택 */}
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 md:mt-6">
              {types.length > 1 && (
                <div role="group" aria-label="파티 종류" className="flex gap-2">
                  {types.map(t => (
                    <button
                      key={t.type}
                      type="button"
                      aria-pressed={type === t.type}
                      onClick={() => pickType(t.type)}
                      className={`h-11 whitespace-nowrap rounded-full border px-5 text-[15px] font-bold transition-colors ${type === t.type ? "border-brand-black bg-brand-black text-white" : "border-gray-300 bg-white text-gray-600 hover:border-gray-400"}`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
              {ageOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex items-center gap-2 text-[15px] font-bold">
                    내 만 나이
                    <select
                      value={age ?? ""}
                      onChange={e => { setAgeChoice(e.target.value === "" ? null : Number(e.target.value)); resetPick(); }}
                      className="h-11 rounded-xl border border-gray-300 bg-white px-3 text-[16px] font-bold"
                      data-testid="age-select"
                    >
                      <option value="">전체</option>
                      {ageOptions.map(a => <option key={a} value={a}>{a}세</option>)}
                    </select>
                  </label>
                  <span className="text-[13px] text-gray-500">
                    {ageChoice === "auto" && memberAge !== null ? "회원님 나이에 맞는 회차예요" : "고르면 맞는 회차만 보여요"}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-4 grid items-start gap-5 md:mt-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8">
              {/* 달력 */}
              <div className="rounded-2xl border border-gray-200 p-2 max-[359px]:p-1 md:p-5" data-testid="calendar">
                <div className="flex items-center justify-between px-1 pb-2">
                  <button type="button" onClick={() => setMonthView(addMonth(month, -1))} aria-label="이전 달" className={navCls}><ChevronLeft size={20} aria-hidden /></button>
                  <p className="text-[18px] font-black tracking-tight md:text-[22px]" aria-live="polite">{first.getFullYear()}년 {first.getMonth() + 1}월</p>
                  <button type="button" onClick={() => setMonthView(addMonth(month, 1))} aria-label="다음 달" className={navCls}><ChevronRight size={20} aria-hidden /></button>
                </div>
                <div className="grid grid-cols-7 text-center text-[12px] font-bold text-gray-500 md:text-[14px]" aria-hidden>
                  {WEEKDAYS.map(w => <span key={w} className="py-1.5">{w}</span>)}
                </div>
                <div className="grid grid-cols-7 gap-0.5 md:gap-1">
                  {Array.from({ length: first.getDay() }, (_, i) => <span key={`b${i}`} aria-hidden />)}
                  {Array.from({ length: daysInMonth }, (_, i) => {
                    const ymd = `${month}-${String(i + 1).padStart(2, "0")}`;
                    const list = byDay.get(ymd) ?? [];
                    const num = (
                      <span className={`mx-auto flex size-6 items-center justify-center rounded-full text-[14px] tabular-nums md:text-[16px] ${ymd === today ? "border border-gray-500" : ""} ${list.length ? "font-black text-brand-black" : "font-medium text-gray-400"}`}>{i + 1}</span>
                    );
                    if (list.length === 0) return <div key={ymd} className="min-h-[58px] p-0.5 md:min-h-[86px] md:p-1.5">{num}</div>;
                    const on = ymd === pickedDate;
                    return (
                      <button
                        key={ymd}
                        type="button"
                        onClick={() => { setPicked(ymd); setMonthView(month); }}
                        aria-pressed={on}
                        aria-label={`${dayLabel(ymd)} ${list.map(s => `${partyTimeText(s.party)} ${partyAgeText(s.party)} ${canApply(s) ? "신청 가능" : s.status === "full" ? "마감" : "지난 회차"}`).join(", ")}`}
                        data-date={ymd}
                        className={`flex min-h-[58px] flex-col gap-0.5 rounded-xl border-2 p-0.5 transition-colors max-[359px]:px-0 md:min-h-[86px] md:gap-1 md:p-1.5 ${on ? "border-brand-pick" : "border-transparent hover:border-gray-300"}`}
                      >
                        {num}
                        {list.map(s => (
                          <span key={s.party.id} className={`block w-full overflow-hidden whitespace-nowrap rounded-md py-1 text-center text-[11px] font-bold leading-none tracking-tight max-[359px]:text-[10px] max-[359px]:tracking-tighter md:text-[13px] ${canApply(s) ? "bg-brand-point text-black" : "bg-gray-200 text-gray-500"}`}>
                            {partyAgeText(s.party).replace("만 ", "").replace("세", "") || (canApply(s) ? "모집" : "마감")}
                            <span className="hidden md:inline">세</span>
                          </span>
                        ))}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1.5 pb-1 text-[12px] text-gray-600 md:text-[13px]">
                  <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded bg-brand-point" aria-hidden />신청 가능</span>
                  <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded bg-gray-200" aria-hidden />마감</span>
                  <span>숫자는 참가 나이(만)예요</span>
                </div>
                {!monthHasSession && upcoming.length > 0 && (
                  <p className="px-1.5 pb-1 pt-1 text-[14px] text-gray-600">
                    {first.getMonth() + 1}월에는 {age !== null ? "나이에 맞는 " : ""}회차가 없어요.{" "}
                    <button type="button" onClick={resetPick} className="font-bold text-brand-point-ink underline underline-offset-2">가까운 회차 보기</button>
                  </p>
                )}
              </div>

              {/* 고른 회차 — 같은 날 회차가 여러 개면 모두 */}
              <div aria-live="polite" className="space-y-4" data-testid="picked-sessions">
                {pickedSessions.length > 0 ? pickedSessions.map(s => (
                  <SessionBox key={s.party.id} session={s} now={now} showTime={pickedSessions.length > 1} onOpen={saveReturn} />
                )) : (
                  <div className="rounded-2xl border border-gray-200 px-5 py-10 text-center">
                    <p className="text-[15px] font-bold text-gray-700 break-keep">{age !== null ? `만 ${age}세가 참가할 수 있는 회차가 아직 없어요.` : "지금 신청할 수 있는 일정이 없어요."}</p>
                    {age !== null && (
                      <button type="button" onClick={() => { setAgeChoice(null); resetPick(); }} className="mt-4 h-11 rounded-full border border-gray-300 px-5 text-[14px] font-bold hover:border-brand-black">전체 나이 보기</button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** 고른 회차 상자 — 날짜, 나이, 인원, 장소, 참가비, 환불 안내, 신청 버튼(참가 화면으로) */
function SessionBox({ session, now, showTime, onOpen }: { session: Session; now: Date | null; showTime: boolean; onOpen: () => void }) {
  const { party: p, status } = session;
  const open = canApply(session);
  const badge = BADGE[status];
  const place = partyPlaceText(p);
  const label = `${dayLabel(p.calendarDate)}${showTime && partyTimeText(p) ? ` ${partyTimeText(p)}` : ""} 회차`;
  const rows: [string, React.ReactNode][] = [
    ["나이", partyTargetText(p)],
    ["인원", partyHasOptions(p)
      ? (p.sessions ?? []).map(x => `${x.name} ${x.startTime} 남 ${x.maleStock}·여 ${x.femaleStock}명`).join(" / ")
      : `남 ${p.maleStock}명 · 여 ${p.femaleStock}명`],
    ["장소", <>{place && <span className="block">{place}</span>}<span className={place ? "block text-[13px] font-medium text-gray-500" : ""}>{p.location}</span></>],
    ["참가비", <span key="fee" className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {partyFees(p).map(f => (
        <span key={f.label} className="whitespace-nowrap">
          {f.label !== "참가비" && <span className="mr-1 text-[13px] text-gray-500">{f.label}</span>}
          <span className="text-[17px] font-black tabular-nums">₩{f.amount.toLocaleString()}</span>{f.suffix}
        </span>
      ))}
      {partyHasDiscount(p) && !partyHasOptions(p) && <DiscountBadge rate={p.discountRate ?? 0} />}
    </span>],
  ];
  return (
    <article className="rounded-2xl border border-gray-200 p-4 shadow-[0_6px_24px_rgba(0,0,0,0.05)] md:p-5" data-testid="session-box">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-full px-3 py-1 text-[13px] font-bold leading-snug ${badge.cls}`}>{badge.label}</span>
        {open && session.maleFull && <span className="rounded-full bg-gray-200 px-3 py-1 text-[13px] font-bold leading-snug text-gray-700">남성 마감</span>}
        {open && session.femaleFull && <span className="rounded-full bg-gray-200 px-3 py-1 text-[13px] font-bold leading-snug text-gray-700">여성 마감</span>}
      </div>
      <h3 className="mt-2 text-[24px] font-black leading-tight tracking-tight">{partyWhenText(p) || partyShortDate(p)}</h3>
      <p className="mt-0.5 text-[15px] font-bold text-gray-700 break-keep">{partyKindText(p)}</p>
      <dl className="mt-3 space-y-1.5 border-t border-gray-200 pt-3 text-[15px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline gap-3">
            <dt className="w-[46px] flex-shrink-0 text-[13px] font-medium text-gray-500">{k}</dt>
            <dd className="min-w-0 flex-1 font-bold leading-snug break-keep">{v}</dd>
          </div>
        ))}
      </dl>
      {open && <RefundNotice calendarDate={p.calendarDate} now={now} className="mt-3" />}
      <Link
        href={`/party/${p.id}`}
        onClick={onOpen}
        className={`mt-4 flex h-[52px] w-full items-center justify-center gap-1.5 rounded-xl text-[16px] font-bold transition-colors ${open ? "bg-brand-black text-white hover:bg-brand-point hover:text-black" : "border border-gray-300 text-gray-700 hover:border-brand-black"}`}
        data-testid="session-apply"
      >
        {open ? `${label} 신청하기` : `${label} 보기`} <ArrowRight size={18} aria-hidden />
      </Link>
    </article>
  );
}
