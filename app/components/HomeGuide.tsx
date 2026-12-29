"use client";

/**
 * 메인 달력 아래 — 진행 방식 4단계와 후기 3개 (docs/specs/homepage-improvement-2026-12.md PR 9).
 * 후기는 후기게시판에 실제로 올라온 글에서 가져온다. 문장은 고치지 않고 일부만 옮겼으면 "후기 일부"라고 적는다.
 * 회원이 글을 고치거나 지웠으면(게시판 글에 같은 문장이 없으면) 그 후기는 보이지 않는다.
 */
import { useEffect, useState } from "react";
import { MATCHING_TEMPLATE } from "../lib/partyDetailTemplates";

const HIGHLIGHTS: { q: string; id: number; excerpt: string }[] = [
  { q: "혼자 가도 되나요?", id: 21, excerpt: "혼자 가도 되나 싶어 망설였는데 혼자 오신 분들이 대부분이었습니다." },
  { q: "대화가 끊기면 어떡하죠?", id: 7, excerpt: "질문 카드에 '휴일 루틴', '선호하는 데이트' 같은 게 적혀 있어서 말문 막힐 때마다 그거 보고 수다 떠느라 오디오 빌 틈이 없었음!" },
  { q: "또래가 많나요?", id: 20, excerpt: "나이대가 안 맞아서 겉돌면 어쩌나 걱정했는데, 막상 가보니 저랑 비슷한 또래가 많아서 좋았습니다." },
];

type Row = { id: number; gender: string; age_group: string; content: string };

export default function HomeGuide() {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/reviews.php", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d?.ok && Array.isArray(d.reviews)) setRows(d.reviews); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const quotes = HIGHLIGHTS.flatMap(h => {
    const r = rows.find(x => Number(x.id) === h.id && x.content.includes(h.excerpt));
    return r ? [{ ...h, who: `${r.age_group} ${r.gender}`, partial: r.content.trim() !== h.excerpt }] : [];
  });

  return (
    <section aria-label="진행 방식과 후기" className="bg-brand-lightgray px-4 py-12 md:px-6 md:py-20">
      <div className="mx-auto max-w-[1120px]">
        <h2 className="text-[22px] font-black tracking-tight md:text-[30px]">소개팅은 이렇게 진행돼요</h2>
        <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="home-steps">
          {MATCHING_TEMPLATE.timeline.steps.map((s, i) => (
            <li key={s.title} className="rounded-2xl bg-white p-5">
              <span className="flex size-8 items-center justify-center rounded-full bg-brand-black text-[14px] font-black text-white">{i + 1}</span>
              <h3 className="mt-3 text-[16px] font-black break-keep md:text-[17px]">{s.title}</h3>
              <p className="mt-1.5 text-[14px] leading-relaxed text-gray-600 break-keep">{s.desc}</p>
            </li>
          ))}
        </ol>
        {quotes.length > 0 && (
          <>
            <h2 className="mt-12 text-[22px] font-black tracking-tight md:mt-16 md:text-[30px]">참가자 후기로 답해 드려요</h2>
            <div className="mt-5 grid gap-3 lg:grid-cols-3" data-testid="home-quotes">
              {quotes.map(h => (
                <figure key={h.id} className="flex flex-col rounded-2xl bg-brand-soft p-5">
                  <h3 className="text-[16px] font-black md:text-[17px]">{h.q}</h3>
                  <blockquote className="mt-2 flex-1 text-[15px] leading-relaxed text-gray-800 break-keep">“{h.excerpt}”</blockquote>
                  <figcaption className="mt-3 text-[13px] text-gray-600">{h.who}{h.partial ? " · 후기 일부" : ""}</figcaption>
                </figure>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
