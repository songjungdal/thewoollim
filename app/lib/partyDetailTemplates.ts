/**
 * 파티 상세페이지 안내(detail) — 구조, 기본 내용(템플릿), 입력 제한.
 *
 * - 파티에 detail 이 없으면 종류별 템플릿으로 보여준다 (기존 매칭파티는 따로 손대지 않아도 지금과 같게 보인다).
 * - 관리자가 저장하면 편집기 내용이 그 파티의 detail 로 저장되고, 이후에는 그 파티 전용 내용이 된다.
 * - 상세페이지 화면(app/party/[id]/PartyClientView.tsx)과 관리자 편집기가 같이 쓴다.
 * - 입력 제한·사진 주소 규칙은 서버(api/lib.php sanitizePartyDetail)에서도 같은 값으로 강제한다.
 */
import type { PartyType } from "./data";
import { PARTY_GUIDES, visibleNotices, guideTextToMarkup } from "./partyGuides";

export type PartyDetailImage = { url: string; alt: string };
export type PartyDetailStep = { title: string; time: string; desc: string; note: string };
export type PartyDetailDurationRow = { label: string; total: string };
/** 소개글 묶음 — 소제목·본문·사진 (docs/specs/party-solo-guide.md 7-1). 셋 중 하나 이상 있어야 한다 */
export type PartyAboutSection = { heading: string; body: string; images: PartyDetailImage[] };
export const DEFAULT_ABOUT_TITLE = "파티 소개";
/** 참가 신청 방법·필수 확인 사항 (docs/specs/party-guide-edit.md 3-1). 없으면 상세페이지는 종류별 기본 문구(partyGuides.ts) */
export type PartyApplyStep = { title: string; desc: string; note: string };
export type PartyNoticeItem = { title: string; desc: string; warn: string };
export type PartyApply = { title: string; steps: PartyApplyStep[] };
export type PartyNotice = { title: string; intro: string; items: PartyNoticeItem[] };
export const DEFAULT_APPLY_TITLE = "참가 신청 방법";
/** 신청 전 꼭 확인해주세요 박스 (docs/specs/party-box-sms.md 1-1). body 의 **글자** 만 굵게 */
export type PartyBeforeApply = { title: string; body: string };
export const DEFAULT_BEFORE_APPLY_TITLE = "신청 전 꼭 확인해주세요.";
export const DEFAULT_NOTICE_TITLE = "필수 확인 사항";

export const DETAIL_IMAGE_SLOTS = ["beforeApply", "afterApply", "beforeTimeline", "beforeNotice", "afterNotice"] as const;
export type DetailImageSlot = typeof DETAIL_IMAGE_SLOTS[number];
export const DETAIL_IMAGE_SLOT_LABELS: Record<DetailImageSlot, string> = {
  beforeApply:    "사진 ① 참가 신청 방법 위",
  afterApply:     "사진 ② 참가 신청 방법 아래",
  beforeTimeline: "사진 ③ 진행 안내 위",
  beforeNotice:   "사진 ④ 필수 확인 사항 위",
  afterNotice:    "사진 ⑤ 필수 확인 사항 아래",
};

export type PartyDetail = {
  timeline: { title: string; intro: string; steps: PartyDetailStep[]; numbered?: boolean };   // numbered 없음 = true(번호 형식)
  durations: { title: string; rows: PartyDetailDurationRow[] };
  images: Record<DetailImageSlot, PartyDetailImage[]>;
  about: { title: string; sections: PartyAboutSection[] };   // 묶음 0개면 상세페이지에 영역 자체가 없다
  beforeApply?: PartyBeforeApply;   // 저장된 경우만 — 본문이 비면 박스 숨김
  apply?: PartyApply;     // 저장된 경우만 — 단계 0개면 영역 숨김
  notice?: PartyNotice;   // 저장된 경우만 — 항목 0개면 영역 숨김
};

/** 입력 제한 — api/lib.php sanitizePartyDetail 과 같은 값 */
export const DETAIL_LIMITS = {
  timelineTitle: 60,
  intro: 200,
  steps: 10,
  stepTitle: 60,
  stepTime: 20,
  stepDesc: 500,
  stepNote: 200,
  durationsTitle: 60,
  durationRows: 6,
  durationLabel: 30,
  durationTotal: 30,
  imagesPerSlot: 10,
  imageAlt: 100,
  aboutTitle: 40,
  aboutSections: 10,
  aboutHeading: 40,
  aboutBody: 2000,
  aboutImages: 10,
  beforeApplyTitle: 40,
  beforeApplyBody: 500,
  applyTitle: 40,
  applySteps: 8,
  applyStepTitle: 60,
  applyStepDesc: 500,
  applyStepNote: 300,
  noticeTitle: 40,
  noticeIntro: 200,
  noticeItems: 10,
  noticeItemTitle: 60,
  noticeItemDesc: 500,
  noticeItemWarn: 200,
} as const;

/** 사진 주소 허용 규칙 — /uploads/parties/파일명 또는 /images/파일명 만 (외부 주소 불가) */
export const DETAIL_IMAGE_URL_RE = /^\/(uploads\/parties|images)\/[A-Za-z0-9._-]+$/;

/** 진행 안내 기본 제목 — 상세페이지 섹션 이름 "진행방식" (docs/specs/party-detail-relayout.md D-6) */
export const DEFAULT_TIMELINE_TITLE = "진행방식";
/** 예전 기본 제목 — 이 제목으로 저장된 파티도 상세페이지에는 "진행방식"으로 보인다 */
const LEGACY_TIMELINE_TITLE = "Party Timeline";
const DEFAULT_TIMELINE_INTRO  = "편안한 분위기 속에서, 자연스럽게 이어지는 인연의 시작";
const DEFAULT_DURATIONS_TITLE = "인원별 소요 시간 안내";

/**
 * 예전 기본 문구 → 지금 기본 문구. 회차를 저장하면 기본 문구도 함께 저장돼, 손대지 않은 회차에도 예전 문구가 남아 있다.
 * 한 글자도 고치지 않은 문구만 지금 문구로 보여준다. 관리자가 고친 문구는 그대로다. 저장된 데이터는 바꾸지 않는다 (docs/specs/apply-flow-copy-cleanup.md C-2).
 */
const LEGACY_STEP_TEXT: Record<string, string> = {
  "프라이빗한 만남을 위한 간단한 확인 후 입장이 진행됩니다. 웰컴 드링크와 함께 여유롭게 긴장을 풀고, 오늘의 만남을 편안하게 시작해 보세요.":
    "신분증으로 본인 확인을 한 뒤 입장해요. 웰컴 드링크와 함께 편하게 시작해 보세요.",
  "나의 취향과 가치관을 담은 프로필을 작성합니다. 부담 없이 서로를 이해하고 자연스럽게 대화를 시작할 수 있는 준비 시간입니다.":
    "행사장에서 취향과 가치관을 카드에 적어요. 결제한 뒤 홈페이지에서 쓰는 프로필 카드와는 달라요.",
  "나의 취향과 가치관을 담은 프로필을 작성해요. 부담 없이 서로를 이해하고 자연스럽게 대화를 시작할 수 있는 준비 시간이에요.":
    "행사장에서 취향과 가치관을 카드에 적어요. 결제한 뒤 홈페이지에서 쓰는 프로필 카드와는 달라요.",
  "모든 참가자와 한 분씩 돌아가며 1:1 대화를 나눕니다. 각 테마에 맞춰 큐레이션된 스페셜 페어링(티, 와인, 사케 등)이 대화의 즐거움을 더해줍니다.":
    "모든 이성 참가자와 한 분씩 돌아가며 1:1로 대화해요. 회차 테마에 맞는 티, 와인, 사케 등을 준비해요.",
  "대화 시간은 인원 구성에 따라 1인당 10~15분 내외로 유연하게 운영됩니다.":
    "대화 시간은 인원에 따라 한 분당 10~15분 정도예요.",
  "모든 대화가 끝난 후, 가장 인상 깊었던 분을 선택하는 시간입니다. 서로의 마음이 닿은 커플에게는 인연을 이어갈 수 있는 연락처를 조심스럽게 전달해 드립니다.":
    "휴대폰으로 마음에 드는 분을 최대 2명까지 골라요. 서로 선택하면 연락처를 전해 드려요.",
  // 참가 신청 방법 "프로필 카드 작성" (partyGuides.ts)
  "프로필 카드 작성을 완료해야 참가확정을 받으실 수 있습니다.":
    "결제한 뒤 홈페이지에서 작성해요. 작성해야 참가 확정을 받을 수 있어요.",
  "프로필 카드 작성을 완료해야 참가 확정을 받을 수 있어요.":
    "결제한 뒤 홈페이지에서 작성해요. 작성해야 참가 확정을 받을 수 있어요.",
};
const currentStepText = (t: string) => (Object.hasOwn(LEGACY_STEP_TEXT, t) ? LEGACY_STEP_TEXT[t] : t);

/** 매칭파티 기본 내용 — 예전 상세페이지에 고정된 문구·순서를 그대로 옮긴 것 (사진은 2026-10-27 교체) */
export const MATCHING_TEMPLATE: PartyDetail = {
  timeline: {
    title: DEFAULT_TIMELINE_TITLE,
    intro: DEFAULT_TIMELINE_INTRO,
    steps: [
      {
        title: "설레는 첫 만남과 입장",
        time: "10분",
        desc: "신분증으로 본인 확인을 한 뒤 입장해요. 웰컴 드링크와 함께 편하게 시작해 보세요.",
        note: "",
      },
      {
        title: "나를 표현하는 매칭 카드 작성",
        time: "10분",
        desc: "행사장에서 취향과 가치관을 카드에 적어요. 결제한 뒤 홈페이지에서 쓰는 프로필 카드와는 달라요.",
        note: "",
      },
      {
        title: "1:1 로테이션 대화",
        time: "",
        desc: "모든 이성 참가자와 한 분씩 돌아가며 1:1로 대화해요. 회차 테마에 맞는 티, 와인, 사케 등을 준비해요.",
        note: "대화 시간은 인원에 따라 한 분당 10~15분 정도예요.",
      },
      {
        title: "최종 매칭 및 종료",
        time: "20분",
        desc: "휴대폰으로 마음에 드는 분을 최대 2명까지 골라요. 서로 선택하면 연락처를 전해 드려요.",
        note: "",
      },
    ],
  },
  durations: {
    title: DEFAULT_DURATIONS_TITLE,
    rows: [
      { label: "6 : 6 파티",   total: "약 2시간" },
      { label: "8 : 8 파티",   total: "약 2시간 30분" },
      { label: "10 : 10 파티", total: "약 3시간" },
    ],
  },
  // 사진 — 운영 76번 파티 안내 사진과 같은 파일 (2026-10-27). 서버 업로드 파일은 지우지 않는다(docs/specs/party-type-solo.md C-4)
  images: {
    beforeApply:    [{ url: "/uploads/parties/p_d5c39fbd04bd_1793016309.jpg", alt: "어울림 소개" }],
    afterApply:     [{ url: "/uploads/parties/p_4d24b1a211bd_1793077706.jpg", alt: "어울림 파티 공간 안내" }],
    beforeTimeline: [],
    beforeNotice:   [
      { url: "/uploads/parties/p_246efd79d4b2_1793077795.jpg", alt: "프로필 카드" },
      { url: "/uploads/parties/p_c4ea8d72df1d_1793077795.jpg", alt: "파티 현장 사진" },
      { url: "/uploads/parties/p_13ea6b28fa4c_1793077795.jpg", alt: "파티 현장 사진" },
      { url: "/uploads/parties/p_55fcef7f09fc_1793077795.jpg", alt: "파티 현장 사진" },
    ],
    afterNotice:    [
      { url: "/uploads/parties/p_07798961ee00_1793077782.jpg", alt: "참가자 후기 안내" },
      { url: "/uploads/parties/p_db3daa512456_1793077782.jpg", alt: "어울림 SNS 안내" },
      { url: "/images/party_required_notice_bottom.png", alt: "필수 확인 사항 안내" },
    ],
  },
  about: { title: DEFAULT_ABOUT_TITLE, sections: [] },
};

/** 솔로파티 기본 내용 — 모두 비어 있음 (제목 필드 기본값만) */
export const SOLO_TEMPLATE: PartyDetail = {
  timeline: { title: DEFAULT_TIMELINE_TITLE, intro: "", steps: [], numbered: false },   // 솔로파티는 자유 형식이 기본
  durations: { title: DEFAULT_DURATIONS_TITLE, rows: [] },
  images: { beforeApply: [], afterApply: [], beforeTimeline: [], beforeNotice: [], afterNotice: [] },
  about: { title: DEFAULT_ABOUT_TITLE, sections: [] },
};

/** 신청 전 확인 박스 기본 문구 — 고정 문구의 굵은 글씨를 **…** 로 옮긴 것 */
export function defaultBeforeApply(type: PartyType): PartyBeforeApply {
  return { title: DEFAULT_BEFORE_APPLY_TITLE, body: guideTextToMarkup(PARTY_GUIDES[type].beforeApply) };
}

/** 참가 신청 방법 기본 문구 — 지금 고정 문구(partyGuides.ts) 그대로 */
export function defaultApply(type: PartyType): PartyApply {
  return { title: DEFAULT_APPLY_TITLE, steps: PARTY_GUIDES[type].steps.map(s => ({ title: s.title, desc: s.desc, note: s.note ?? "" })) };
}

/** 필수 확인 사항 기본 문구 — 솔로파티 "신청한 회차 시간 지키기"는 참가 구성(회차)이 있을 때만 */
export function defaultNotice(type: PartyType, hasSessions: boolean): PartyNotice {
  const g = PARTY_GUIDES[type];
  return { title: DEFAULT_NOTICE_TITLE, intro: g.noticeIntro, items: visibleNotices(g, hasSessions).map(n => ({ title: n.title, desc: n.desc, warn: n.warn ?? "" })) };
}

/** 종류별 기본 내용 (편집기에서 고칠 수 있도록 매번 새 복사본). 참가 신청 방법·필수 확인 사항 기본 문구 포함 */
export function templateFor(type: PartyType, hasSessions = false): PartyDetail {
  return { ...cloneDetail(type === "solo" ? SOLO_TEMPLATE : MATCHING_TEMPLATE), beforeApply: defaultBeforeApply(type), apply: defaultApply(type), notice: defaultNotice(type, hasSessions) };
}

/** 편집기에 채울 값 — 저장된 안내에 참가 신청 방법·필수 확인 사항이 없으면 기본 문구로 채운다 (화면은 이미 기본 문구로 보이고 있으므로) */
export function withGuideDefaults(d: PartyDetail, type: PartyType, hasSessions: boolean): PartyDetail {
  return { ...d, beforeApply: d.beforeApply ?? defaultBeforeApply(type), apply: d.apply ?? defaultApply(type), notice: d.notice ?? defaultNotice(type, hasSessions) };
}

/**
 * 저장할 값 — 기본 문구와 똑같은 참가 신청 방법·필수 확인 사항은 빼고, 번호 형식(true)은 numbered 를 뺀다.
 * 편집하지 않은 파티를 그대로 다시 저장해도 저장 값과 화면이 바뀌지 않게 하기 위해서다(빠진 값은 종류별 기본 문구로 보인다).
 */
export function compactDetailForSave(d: PartyDetail, type: PartyType): PartyDetail {
  const out: PartyDetail = cloneDetail(d);
  if (out.timeline.numbered !== false) delete out.timeline.numbered;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (out.beforeApply && same(out.beforeApply, defaultBeforeApply(type))) delete out.beforeApply;
  if (out.apply && same(out.apply, defaultApply(type))) delete out.apply;
  // 필수 확인 사항은 회차 항목 포함/미포함 기본 문구 둘 다 "기본 문구"로 본다 — 빠지면 화면이 참가 구성 여부에 맞춰 기본 문구를 고른다
  if (out.notice && (same(out.notice, defaultNotice(type, true)) || same(out.notice, defaultNotice(type, false)))) delete out.notice;
  return out;
}

/** 상세페이지에 보일 진행 안내 제목 — 비어 있거나 예전 기본값("Party Timeline")이면 "진행방식", 관리자가 직접 쓴 제목은 그대로 */
export function timelineTitleOf(title: string): string {
  const t = title.trim();
  return !t || t === LEGACY_TIMELINE_TITLE ? DEFAULT_TIMELINE_TITLE : title;
}

export function cloneDetail(d: PartyDetail): PartyDetail {
  return JSON.parse(JSON.stringify(d)) as PartyDetail;
}

/** API 응답 등 외부 값을 PartyDetail 모양으로 맞춘다. 모양이 아니면 null. */
export function normalizeDetail(raw: unknown): PartyDetail | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const tl = obj(r.timeline);
  const du = obj(r.durations);
  const im = obj(r.images);
  const ab = obj(r.about);
  const imageList = (v: unknown) => arr(v)
    .map(x => ({ url: str(obj(x).url), alt: str(obj(x).alt) }))
    .filter(x => DETAIL_IMAGE_URL_RE.test(x.url));
  const images = {} as Record<DetailImageSlot, PartyDetailImage[]>;
  for (const slot of DETAIL_IMAGE_SLOTS) {
    images[slot] = imageList(im[slot]);
  }
  return {
    timeline: {
      title: str(tl.title),
      intro: str(tl.intro),
      ...(tl.numbered === false ? { numbered: false } : {}),
      steps: arr(tl.steps).map(x => {
        const s = obj(x);
        return { title: str(s.title), time: str(s.time), desc: currentStepText(str(s.desc)), note: currentStepText(str(s.note)) };
      }),
    },
    durations: {
      title: str(du.title),
      rows: arr(du.rows).map(x => ({ label: str(obj(x).label), total: str(obj(x).total) })),
    },
    images,
    // 신청 전 확인 박스·참가 신청 방법·필수 확인 사항 — 저장된 경우만
    ...(r.beforeApply && typeof r.beforeApply === "object" ? { beforeApply: {
      title: str(obj(r.beforeApply).title), body: str(obj(r.beforeApply).body),
    } } : {}),
    ...(r.apply && typeof r.apply === "object" ? { apply: {
      title: str(obj(r.apply).title),
      steps: arr(obj(r.apply).steps).map(x => ({ title: str(obj(x).title), desc: currentStepText(str(obj(x).desc)), note: str(obj(x).note) })),
    } } : {}),
    ...(r.notice && typeof r.notice === "object" ? { notice: {
      title: str(obj(r.notice).title),
      intro: str(obj(r.notice).intro),
      items: arr(obj(r.notice).items).map(x => ({ title: str(obj(x).title), desc: str(obj(x).desc), warn: str(obj(x).warn) })),
    } } : {}),
    // 소개글 — 없던 예전 파티는 묶음 0개
    about: {
      title: str(ab.title),
      sections: arr(ab.sections).map(x => {
        const s = obj(x);
        return { heading: str(s.heading), body: str(s.body), images: imageList(s.images) };
      }),
    },
  };
}

/** 사진 총 장수 (안내·기록용) */
export function detailPhotoCount(d: PartyDetail): number {
  return DETAIL_IMAGE_SLOTS.reduce((n, slot) => n + d.images[slot].length, 0)
    + d.about.sections.reduce((n, s) => n + s.images.length, 0);
}
