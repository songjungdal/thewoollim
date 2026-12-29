import type { Metadata } from "next";
import HomeClient from "./HomeClient";
import JsonLd from "./components/JsonLd";
import { getBuildTimeParties } from "./lib/buildParties";
import { pageMetadata, absoluteUrl, SITE_ORIGIN, SITE_NAME } from "./lib/seo";
import { partyStartedBy } from "./lib/partySeo";

/*
 * 메인 페이지 (서버 컴포넌트 — next build 때 한 번 실행돼 정적 HTML 을 만든다).
 *  - 배포 당시 앞으로 열릴 파티를 넘겨 자바스크립트를 쓰지 않는 검색엔진용 목록(noscript)에만 넣는다.
 *    화면의 달력은 "일정을 불러오는 중"으로 시작해 최신 일정을 받은 뒤에 그린다 (배포 당시 일정이 먼저 보이지 않게).
 */

// 메인 제목·설명 — 다른 문구 안은 PR 설명에 정리 (선택 시 이 두 줄만 바꾸면 된다)
const HOME_TITLE = "어울림 | 로테이션 소개팅 매칭파티·솔로파티";
const HOME_DESCRIPTION =
  "어울림은 본인인증을 마친 회원끼리 1:1로 대화하는 로테이션 소개팅 매칭파티와 솔로파티를 엽니다. 짧은 시간에 여러 분을 직접 만나 보세요. 파티 일정 확인과 신청은 어울림에서.";

export const metadata: Metadata = pageMetadata({
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  path: "/",
});

const ORGANIZATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: SITE_NAME,
  alternateName: "THEWOOLLIM",
  url: absoluteUrl("/"),
  logo: `${SITE_ORIGIN}/images/logo_black.png`,
  description: HOME_DESCRIPTION,
  sameAs: [
    "https://www.instagram.com/thewoollim_official/",
    "https://pf.kakao.com/_racXX",
  ],
};

export default async function Page() {
  const parties = await getBuildTimeParties();
  // 취소됐거나 이미 시작한 파티는 넣지 않는다
  const now = new Date();
  const initialParties = parties?.filter(p => !p.cancelledAt && !partyStartedBy(p, now)).sort((a, b) => a.calendarDate.localeCompare(b.calendarDate));
  return (
    <>
      <JsonLd data={ORGANIZATION_JSON_LD} />
      <HomeClient initialParties={initialParties} />
    </>
  );
}
