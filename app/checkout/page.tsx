"use client";

import { partyDisplayTitle } from "../lib/partyTitle";
import { Suspense, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CreditCard, ShieldCheck, Tag, Check, FileText, ExternalLink } from "lucide-react";
import Header from "../components/Header";
import Footer from "../components/Footer";
import { useAuth, calcCouponDiscount } from "../context/AuthContext";
import { useParties, PARTIES_NOT_LOADED } from "../lib/useParties";
import { linePriceFor, partyHasOptions, partyOptionById, recruitClosedForLine, recruitClosingSoon, withLiveCounts, partyTypeOf, PARTY_TYPE_LABELS, VBANK_ACCOUNT_LINE } from "../lib/data";
import { tidyDateText, vbankNextText } from "../lib/bookingView";
import { useMinuteNow } from "../lib/useMinuteNow";
import { track } from "../lib/analytics";
import PhotoGateModal from "../components/PhotoGateModal";
import { fetchVerificationState, isPhotoGateCode, photoGateCode, type PhotoGateCode } from "../lib/verification";

// ── Toss Payments v2 SDK 타입 선언 ────────────────────────────────────────
declare global {
  interface Window {
    TossPayments?: (clientKey: string) => {
      widgets: (opts: { customerKey: string }) => TossWidgets;
    };
  }
}

type TossWidgets = {
  setAmount: (a: { currency: string; value: number }) => Promise<void>;
  renderPaymentMethods: (opts: { selector: string; variantKey?: string }) => Promise<unknown>;
  renderAgreement: (opts: { selector: string; variantKey?: string }) => Promise<unknown>;
  requestPayment: (opts: {
    orderId: string;
    orderName: string;
    successUrl: string;
    failUrl: string;
    customerEmail?: string;
    customerName?: string;
  }) => Promise<void>;
};

const TOSS_CLIENT_KEY = process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY || "";

// 이메일 → customerKey (Toss v2 위젯 식별자, 50자 이하 영숫자)
function emailToCustomerKey(email: string): string {
  if (!email) return "ANONYMOUS";
  const b64 = typeof window !== "undefined" ? window.btoa(email) : email;
  return ("wlim_" + b64.replace(/[^a-zA-Z0-9]/g, "")).slice(0, 50);
}

function CheckoutContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { mounted, isLoggedIn, userEmail, profile, appliedCoupon, bookings, refreshBookings, cart, refreshCart, partyCounts } = useAuth();
  const PARTIES = useParties();
  const now = useMinuteNow();

  // Toss redirect 실패 시 ?error=... 로 돌아옴 — 사용자에게 안내
  const errorMsg = searchParams.get("error") || "";

  const singleId = searchParams.get("id");
  const multiIds = searchParams.get("ids");
  const partyIds = multiIds ? multiIds.split(",").filter(Boolean) : singleId ? [singleId] : [];

  const qtyByPartyId = partyIds.reduce<Record<string, number>>((acc, id) => {
    acc[id] = (acc[id] ?? 0) + 1;
    return acc;
  }, {});
  const uniquePartyIds = Object.keys(qtyByPartyId);
  const parties = uniquePartyIds
    .map(id => PARTIES.find(p => p.id === id))
    .filter(Boolean) as typeof PARTIES;

  const totalQty = partyIds.length;

  const [paying, setPaying]       = useState(false);
  const widgetsRef                = useRef<TossWidgets | null>(null);
  // 결제 수단: 'toss'(신용카드/간편결제) | 'vbank'(무통장 입금)
  const [payMethod, setPayMethod] = useState<"toss" | "vbank">("toss");
  // 무통장 입금 접수 완료 안내 모달
  const [vbankModal, setVbankModal] = useState<{ amount: number } | null>(null);
  // 사진 심사 안내창 — 결제 화면 진입 때·결제 요청이 사진 심사로 거절됐을 때 (docs/specs/photo-job-verification.md 2-1)
  const [photoGate, setPhotoGate] = useState<{ code: PhotoGateCode; reason: string | null } | null>(null);
  const checkoutPath = multiIds ? `/checkout/?ids=${multiIds}` : `/checkout/?id=${singleId}`;
  const showPhotoGate = async (serverCode?: PhotoGateCode) => {
    const vs = await fetchVerificationState();
    const code = serverCode ?? photoGateCode(vs);
    if (code) setPhotoGate({ code, reason: vs?.photo.rejectReason ?? null });
  };

  // 결제 대상 파티 안에 적용된 쿠폰만 유효 — 쿠폰 적용 불가 파티에 걸린 쿠폰은 보내지 않고 정가로 계산 (서버도 거절)
  const couponApplicable = !!appliedCoupon && uniquePartyIds.includes(appliedCoupon.partyId)
    && !PARTIES.find(p => p.id === appliedCoupon.partyId)?.couponDisabled;
  const effectiveCoupon  = couponApplicable ? appliedCoupon : null;

  const computeRowPrice = (partyId: string, originalPrice: number) =>
    effectiveCoupon?.partyId === partyId
      ? Math.max(0, originalPrice - calcCouponDiscount(effectiveCoupon, originalPrice))
      : originalPrice;

  // 솔로파티 참가 구성 — 장바구니에 담긴 항목 (파티당 한 줄). 결제 요청에 optionIds 로 보낸다
  const optionIds: Record<string, string> = {};
  parties.forEach(p => {
    const oid = cart.find(c => c.partyId === p.id)?.optionId;
    if (partyHasOptions(p) && oid && partyOptionById(p, oid)) optionIds[p.id] = oid;
  });
  // 참가 구성 파티인데 항목이 없거나 바뀐 경우 — 결제 불가 (상세에서 다시 고르도록 안내)
  const missingOptionParties = parties.filter(p => partyHasOptions(p) && !optionIds[p.id]);
  // 모집 마감(시작 30분 전·관리자 마감·정원)·취소된 파티 — 결제 불가, 1분마다 다시 판정 (docs/specs/party-recruit-close-cancel.md 3장)
  const lineClosed = (p: typeof PARTIES[number]) => now
    ? recruitClosedForLine(withLiveCounts(p, partyCounts[p.id]), optionIds[p.id] ?? cart.find(c => c.partyId === p.id)?.optionId, now)
    : { closed: false, cancelled: false };
  const closedParties = parties.filter(p => lineClosed(p).closed);
  // 결제 서버가 409 RECRUIT_CLOSED 로 거절 — 안내창을 띄우고 장바구니를 다시 읽는다 (명세 4장)
  const handleRecruitClosed = async (message?: string) => {
    alert(`${message || "모집이 마감된 파티가 있습니다."}\n마감된 파티를 장바구니에서 빼주세요.`);
    await refreshCart();
  };

  // 회원 성별 기반 단가 — priceMale/priceFemale 우선, 미설정 시 price 폴백. 참가 구성 파티는 고른 항목의 내 성별 가격
  const unitPrice = (p: typeof PARTIES[number]) => linePriceFor(p, profile?.gender, optionIds[p.id]) ?? 0;
  const originalTotal = parties.reduce((s, p) => s + unitPrice(p) * (qtyByPartyId[p.id] ?? 1), 0);
  const totalAmount   = parties.reduce((s, p) => s + computeRowPrice(p.id, unitPrice(p) * (qtyByPartyId[p.id] ?? 1)), 0);
  const totalDiscount = originalTotal - totalAmount;

  useEffect(() => {
    if (mounted && !isLoggedIn) {
      const currentUrl = multiIds ? `/checkout/?ids=${multiIds}` : `/checkout/?id=${singleId}`;
      router.push(`/login?redirect=${encodeURIComponent(currentUrl)}`);
    }
  }, [mounted, isLoggedIn, router, singleId, multiIds]);

  // 방문자 측정 — 결제 화면을 열 때 한 번 (결제 실패로 돌아온 화면은 파티 번호가 없어 세지 않는다)
  const checkoutKey = mounted && isLoggedIn && parties.length > 0 ? uniquePartyIds.join(",") : "";
  useEffect(() => { if (checkoutKey) track("begin_checkout", { party_id: checkoutKey }); }, [checkoutKey]);

  // 결제 화면 진입 — 사진 승인 전이면 안내창 (서버도 결제 요청 때 다시 검사)
  useEffect(() => {
    if (!mounted || !isLoggedIn) return;
    let cancelled = false;
    fetchVerificationState().then(vs => {
      const code = photoGateCode(vs);
      if (!cancelled && code) setPhotoGate({ code, reason: vs?.photo.rejectReason ?? null });
    });
    return () => { cancelled = true; };
  }, [mounted, isLoggedIn]);

  // ── Toss v2 위젯 초기화 — #payment-method 패널이 DOM 에 존재할 때만 실행 ──
  useEffect(() => {
    if (payMethod !== "toss") return;
    if (!mounted || !isLoggedIn) return;
    if (parties.length === 0 || totalAmount <= 0) return;
    if (!TOSS_CLIENT_KEY) { console.warn("[checkout] TOSS_CLIENT_KEY 누락 — .env 확인 필요"); return; }
    if (!userEmail) return;
    if (widgetsRef.current) return; // 이미 초기화됨
    if (typeof document !== "undefined" && !document.querySelector("#payment-method")) return;

    let cancelled = false;
    (async () => {
      let tries = 0;
      while (!window.TossPayments && tries < 50) {
        await new Promise(r => setTimeout(r, 100));
        tries++;
      }
      if (cancelled) return;
      if (!window.TossPayments) { console.error("[checkout] TossPayments SDK 로드 실패 (5s 타임아웃)"); return; }

      try {
        const tossPayments = window.TossPayments(TOSS_CLIENT_KEY);
        const customerKey  = emailToCustomerKey(userEmail);
        const w            = tossPayments.widgets({ customerKey });
        widgetsRef.current = w;

        await w.setAmount({ currency: "KRW", value: totalAmount });
        await w.renderPaymentMethods({ selector: "#payment-method", variantKey: "DEFAULT" });
        await w.renderAgreement({ selector: "#agreement", variantKey: "AGREEMENT" });
        console.log("[checkout] Toss 위젯 렌더 완료");
      } catch (e) {
        console.error("[checkout] Toss 위젯 초기화 실패:", e);
        widgetsRef.current = null;
      }
    })();

    return () => { cancelled = true; };
  }, [payMethod, mounted, isLoggedIn, parties.length, userEmail, totalAmount]);

  // ── 결제 금액 변경 시 위젯 동기화 (쿠폰 적용/해제 등) ─────────────────
  useEffect(() => {
    if (!widgetsRef.current || totalAmount <= 0) return;
    widgetsRef.current.setAmount({ currency: "KRW", value: totalAmount }).catch(() => {});
  }, [totalAmount]);

  if (!mounted || !isLoggedIn) {
    return (
      <div className="min-h-screen bg-brand-lightgray flex items-center justify-center">
        <div className="font-bold text-lg">Loading...</div>
      </div>
    );
  }

  // 파티 목록을 아직 받기 전 — "찾을 수 없습니다"로 오해하지 않도록 불러오는 중으로 둔다 (결제 실패 안내는 그대로 아래에서)
  if (PARTIES === PARTIES_NOT_LOADED && partyIds.length > 0 && !errorMsg) {
    return (
      <div className="min-h-screen bg-brand-lightgray flex items-center justify-center">
        <div className="font-bold text-lg">Loading...</div>
      </div>
    );
  }

  if (parties.length === 0) {
    return (
      <div className="flex flex-col min-h-screen">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4 py-24">
          <div className="text-center">
            {/* 결제 실패 redirect(?error=...)는 파티 id 없이 돌아오므로 이 화면에서 실패 사유를 안내 */}
            {errorMsg ? (
              <p className="mb-4 bg-red-50 border-2 border-red-200 rounded-xl p-4 text-sm md:text-base text-red-700 font-bold">
                결제 실패: {errorMsg}
              </p>
            ) : (
              <p className="text-xl font-bold mb-4">결제할 회차가 없어요.</p>
            )}
            <Link href="/#schedule" className="inline-flex min-h-12 items-center rounded-xl bg-brand-black px-8 font-bold text-white no-underline transition-colors hover:bg-brand-point hover:text-black">일정 보기</Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // 무통장 신청 뒤 안내 — 매칭파티와 솔로파티를 함께 결제하면 종류별로 나눠 적는다
  const vbankTypes = [...new Set(parties.map(partyTypeOf))];
  const vbankNextTexts = vbankTypes.map(t => (vbankTypes.length > 1 ? `${PARTY_TYPE_LABELS[t]}: ` : "") + vbankNextText(parties.find(p => partyTypeOf(p) === t)));

  // 토스 결제창·상점관리자에 남는 주문 이름 — 저장된 제목 그대로 (docs/specs/apply-flow-copy-cleanup.md C-3)
  const orderName = totalQty === 1
    ? parties[0].title
    : `${parties[0].title} 외 ${totalQty - 1}건`;

  const handlePayment = async () => {
    console.log("[checkout] handlePayment 호출", { paying, userEmail, gender: profile?.gender, totalAmount, partyCount: partyIds.length });
    if (paying)           { console.warn("[checkout] paying=true 이미 진행 중 — 중단"); return; }
    if (!userEmail)       { console.warn("[checkout] userEmail 없음 — 중단"); alert("로그인이 필요합니다."); router.push("/login"); return; }
    if (!profile?.gender) { console.warn("[checkout] 프로필 성별 미설정 — 중단"); alert("프로필 카드에서 성별을 먼저 등록해주세요."); router.push("/profile-setup/"); return; }
    if (closedParties.length > 0) { alert(`모집이 마감된 파티가 있습니다: ${closedParties.map(partyDisplayTitle).join(", ")}\n마감된 파티를 장바구니에서 빼주세요.`); return; }
    if (missingOptionParties.length > 0) { alert(`참가 항목을 선택해주세요.\n파티 상세에서 항목을 다시 골라 장바구니에 담아주세요.\n\n· ${missingOptionParties.map(partyDisplayTitle).join(", ")}`); return; }
    if (totalAmount <= 0) { console.error("[checkout] totalAmount=0 — 결제 금액 비정상", { partyIds, totalAmount }); alert("결제 금액이 비정상입니다. 장바구니를 다시 확인해주세요."); return; }

    // 중복 신청 차단 — 결제완료/확정 상태의 booking 이 cart 의 partyId 와 겹치면 안 됨
    const duplicateBookings = bookings.filter(b =>
      partyIds.includes(b.partyId) && b.status !== "cancelled"
    );
    if (duplicateBookings.length > 0) {
      const dupTitles = Array.from(new Set(
        duplicateBookings.map(b => { const p = parties.find(x => x.id === b.partyId); return p ? partyDisplayTitle(p) : `파티 #${b.partyId}`; })
      )).join(", ");
      console.warn("[checkout] 중복 신청 차단:", duplicateBookings);
      alert(`이미 신청이 완료된 파티입니다.\n마이페이지에서 예약 현황을 확인해주세요.\n\n· ${dupTitles}`);
      return;
    }

    // ── 무통장 입금: vbank-submit 호출 → 접수 + 안내 모달 (v7.0) ──────────
    //    예약은 'vbank_pending'(입금 확인 중)으로 생성되며, 인원 카운트는 미반영.
    //    (관리자 [결제확인] 시점에 +1) — 중복 차단/장바구니 정리는 서버에서 동일 처리.
    if (payMethod === "vbank") {
      setPaying(true);
      console.log("[checkout] vbank-submit 호출 시작");
      try {
        const res = await fetch("/api/payments/vbank-submit.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            partyIds,
            optionIds,
            couponCode:    effectiveCoupon?.code ?? "",
            couponPartyId: effectiveCoupon?.partyId ?? "",
          }),
        });
        const data = await res.json();
        console.log("[checkout] vbank-submit 응답:", data);
        if (res.status === 401 || data?.error === "unauthorized") {
          alert("로그인이 만료되었습니다. 다시 로그인 후 진행해주세요.");
          const back = multiIds ? `/checkout/?ids=${multiIds}` : `/checkout/?id=${singleId}`;
          router.push(`/login?redirect=${encodeURIComponent(back)}`);
          return;
        }
        if (!data?.ok) {
          setPaying(false);
          if (isPhotoGateCode(data?.code)) { await showPhotoGate(data.code); return; }
          if (data?.code === "RECRUIT_CLOSED") { await handleRecruitClosed(data.error); return; }
          alert(data?.error || "무통장 입금 신청에 실패했습니다.");
          return;
        }
        await refreshBookings();           // 마이페이지에 '입금 확인 중' 즉시 반영
        setVbankModal({ amount: data.amount ?? totalAmount });
      } catch {
        alert("네트워크 오류로 신청에 실패했습니다. 잠시 후 다시 시도해주세요.");
        setPaying(false);
      }
      return;
    }

    // ── 신용카드 (Toss Payments v2 위젯) ─────────────────────────────────
    setPaying(true);
    console.log("[checkout] pending.php 호출 시작");
    try {
      // 1) 백엔드에 pending order 등록 → orderId 발급
      const pendingRes = await fetch("/api/payments/pending.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include", // 세션 쿠키(WOOLLIM_USER) 전송 — requireUser() 인증에 필요
        body: JSON.stringify({
          email:         userEmail,
          partyIds,
          optionIds,
          couponCode:    effectiveCoupon?.code ?? "",
          couponPartyId: effectiveCoupon?.partyId ?? "",
          total:         totalAmount,
          gender:        profile.gender,
          orderName,
        }),
      });
      const pending = await pendingRes.json();
      console.log("[checkout] pending.php 응답:", pending);
      if (!pending?.ok || !pending?.orderId) {
        if (pendingRes.status === 401 || pending?.error === "unauthorized") {
          alert("로그인이 만료되었습니다. 다시 로그인 후 결제를 진행해주세요.");
          const back = multiIds ? `/checkout/?ids=${multiIds}` : `/checkout/?id=${singleId}`;
          router.push(`/login?redirect=${encodeURIComponent(back)}`);
          return;
        }
        setPaying(false);
        if (isPhotoGateCode(pending?.code)) { await showPhotoGate(pending.code); return; }
        if (pending?.code === "RECRUIT_CLOSED") { await handleRecruitClosed(pending.error); return; }
        alert(pending?.error || "주문 정보 등록에 실패했습니다.");
        return;
      }

      // 2) Toss v2 위젯 — 결제 인증창 호출 (성공/실패 시 redirect)
      const widgets = widgetsRef.current;
      if (!widgets) {
        alert("결제 모듈이 아직 준비되지 않았습니다. 잠시 후 다시 시도해주세요.");
        setPaying(false);
        return;
      }
      const origin = window.location.origin;
      console.log("[checkout] Toss requestPayment 호출", { orderId: pending.orderId, orderName, totalAmount });
      await widgets.requestPayment({
        orderId:       pending.orderId,
        orderName,
        successUrl:    `${origin}/api/payments/success.php`,
        failUrl:       `${origin}/api/payments/fail.php`,
        customerEmail: userEmail,
        customerName:  profile?.name || undefined,
      });
      // requestPayment 성공 시 redirect — 이 라인 도달 X
    } catch (error: unknown) {
      const e = error as { code?: string; name?: string; message?: string };
      // 사용자 취소는 조용히 복귀
      if (e?.code === "USER_CANCEL" || e?.code === "USER_CANCEL_PAYMENT") {
        setPaying(false);
        return;
      }
      console.error("[checkout] Toss SDK error:", error);
      const code = e?.code || e?.name || "UNKNOWN";
      // 필수 약관 미동의 — 에러코드/영문 노출 없이 안내 문구만 표시
      if (code === "NEED_AGREEMENT_WITH_REQUIRED_TERMS") {
        alert("[필수] 결제 서비스 이용 약관, 개인정보 처리 동의해주세요.");
        setPaying(false);
        return;
      }
      const msg = e?.message || "결제 요청에 실패했습니다.";
      alert(`결제 오류 [${code}]\n${msg}`);
      setPaying(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-brand-lightgray">
      <Header />
      <main className="flex-1 py-10 md:py-16 px-4 md:px-6">
        <div className="max-w-2xl mx-auto">

          {/* 결제 진입점은 항상 마이페이지 장바구니이므로 단일 경로 — #cart 앵커로 카트 섹션 직행 */}
          <Link
            href="/mypage#cart"
            className="inline-flex items-center gap-2 text-gray-500 hover:text-brand-black -mt-3 py-3 mb-4 md:mt-0 md:py-0 md:mb-7 font-bold transition-colors text-sm md:text-base"
          >
            <ArrowLeft size={16} /> 장바구니로 돌아가기
          </Link>

          <h1 className="text-2xl md:text-4xl font-black tracking-tight mb-8 md:mb-10">결제하기</h1>

          {errorMsg && (
            <div className="mb-5 bg-red-50 border-2 border-red-200 rounded-xl p-4 text-sm md:text-base text-red-700 font-bold">
              결제 실패: {errorMsg}
            </div>
          )}

          {/* Order Summary */}
          <div className="bg-white rounded-2xl md:rounded-3xl p-5 md:p-8 border border-gray-100 mb-5">
            <div className="flex items-baseline justify-between mb-5 md:mb-6">
              <h2 className="font-black text-lg md:text-xl">주문 요약</h2>
              {totalQty > 1 && (
                <span className="text-xs md:text-sm font-black text-brand-point-ink bg-brand-point/10 px-2.5 py-1 rounded-full">
                  {totalQty}건
                </span>
              )}
            </div>

            <div className="space-y-4 md:space-y-5">
              {parties.map(party => {
                const qty        = qtyByPartyId[party.id] ?? 1;
                const unit       = unitPrice(party);  // 성별 기반 단가
                const lineTotal  = unit * qty;
                const couponHere = effectiveCoupon?.partyId === party.id;
                const rowPrice   = computeRowPrice(party.id, lineTotal);
                return (
                  <div key={party.id} className="bg-gray-50/70 rounded-xl md:rounded-2xl p-4 md:p-5 border border-gray-100">
                    <div className="flex items-start justify-between gap-3 mb-3 md:mb-4">
                      <h3 className="font-black text-base md:text-lg leading-snug min-w-0">
                        {lineClosed(party).closed && (
                          <span className="mr-1.5 align-middle inline-flex text-xs font-black text-white bg-gray-900 px-2 py-0.5 rounded-full whitespace-nowrap" data-testid="checkout-closed">
                            {lineClosed(party).cancelled ? "취소된 파티" : "모집 마감"}
                          </span>
                        )}
                        {partyDisplayTitle(party)}
                        {/* 솔로파티 참가 구성 — 고른 항목 이름 */}
                        {optionIds[party.id] && (
                          <span className="ml-1.5 align-middle inline-flex text-xs font-black text-brand-point-ink bg-brand-point/10 px-2 py-0.5 rounded-full whitespace-nowrap" data-testid="option-name">
                            {partyOptionById(party, optionIds[party.id])?.name}
                          </span>
                        )}
                      </h3>
                      {qty > 1 && (
                        <span className="flex-shrink-0 inline-flex items-center text-xs font-black text-brand-point-ink bg-brand-point/10 px-2 py-1 rounded-full whitespace-nowrap">
                          × {qty}
                        </span>
                      )}
                    </div>

                    <dl className="space-y-2 md:space-y-2.5 text-sm md:text-base">
                      {[
                        { label: "일시", value: tidyDateText(party.dateString) },
                        { label: "장소", value: party.location },
                        { label: "대상", value: party.target },
                      ].map(row => (
                        <div key={row.label} className="flex justify-between gap-3 md:gap-4">
                          <dt className="text-gray-500 font-medium flex-shrink-0 w-12">{row.label}</dt>
                          <dd className="min-w-0 font-bold text-right text-gray-800 break-keep md:break-normal">{row.value}</dd>
                        </div>
                      ))}
                      <div className="flex justify-between gap-4 items-baseline pt-2 border-t border-gray-200/70">
                        <dt className="text-gray-500 font-medium flex-shrink-0 w-12">금액</dt>
                        <dd className="text-right">
                          <div className="flex flex-col items-end gap-0.5">
                            {qty > 1 && (
                              <span className="text-xs text-gray-500 font-medium tabular-nums">
                                ₩{unit.toLocaleString()} × {qty}
                              </span>
                            )}
                            {couponHere ? (
                              <>
                                <s className="text-gray-500 font-medium text-xs md:text-sm tabular-nums">₩{lineTotal.toLocaleString()}</s>
                                <div className="flex items-baseline gap-2">
                                  <span className="text-xs font-black text-brand-point-ink bg-brand-point/10 px-1.5 py-0.5 rounded">할인 적용</span>
                                  <span className="font-black text-base md:text-lg text-brand-point-ink tabular-nums">₩{rowPrice.toLocaleString()}</span>
                                </div>
                              </>
                            ) : (
                              <span className="font-black text-base md:text-lg tabular-nums">₩{lineTotal.toLocaleString()}</span>
                            )}
                          </div>
                        </dd>
                      </div>
                    </dl>

                    {couponHere && (
                      <div className="mt-3 md:mt-3.5 flex items-center gap-2 bg-brand-point/10 border border-brand-point/30 rounded-lg px-3 py-2 text-xs md:text-sm">
                        <Check size={14} className="text-brand-point-ink flex-shrink-0" />
                        <span className="font-black truncate">{effectiveCoupon!.code}</span>
                        <span className="font-bold text-brand-point-ink whitespace-nowrap">
                          {effectiveCoupon!.discount_type === "percent"
                            ? `${effectiveCoupon!.amount}% 할인`
                            : `- ₩${effectiveCoupon!.amount.toLocaleString()}`}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!effectiveCoupon && (
              <div className="mt-4 md:mt-5 flex items-start gap-2 text-xs md:text-sm bg-brand-lightgray border border-gray-100 rounded-lg p-3 text-gray-500 font-medium leading-relaxed">
                <Tag size={13} className="text-brand-point-ink flex-shrink-0 mt-0.5" />
                <span>
                  쿠폰은 <Link href="/mypage" className="py-3 text-brand-point-ink underline font-bold">마이페이지 장바구니</Link>에서 파티별로 적용할 수 있어요.
                </span>
              </div>
            )}

            <div className="mt-6 md:mt-7 pt-5 md:pt-6 border-t-2 border-gray-100 space-y-2.5 md:space-y-3">
              <div className="flex justify-between items-center gap-4 text-sm md:text-base">
                <span className="text-gray-500 font-medium">상품 금액</span>
                <span className="font-bold tabular-nums">₩{originalTotal.toLocaleString()}</span>
              </div>
              {totalDiscount > 0 && (
                <div className="flex justify-between items-center gap-4 text-sm md:text-base">
                  <span className="text-brand-point-ink font-bold">쿠폰 할인 ({effectiveCoupon?.code})</span>
                  <span className="text-brand-point-ink font-black tabular-nums">- ₩{totalDiscount.toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-4 pt-3 mt-1 border-t border-gray-100">
                <span className="font-black text-base md:text-lg">최종 결제금액</span>
                <span className="font-black text-2xl md:text-3xl text-brand-point-ink tabular-nums">₩{totalAmount.toLocaleString()}</span>
              </div>
            </div>
          </div>

          {/* ── 결제 수단 선택 (v7.0) — 신용카드/간편결제 / 무통장 입금 ─────── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 md:gap-3 mb-3">
            {([
              { key: "toss",  title: "신용카드/간편결제", desc: "토스페이먼츠 결제" },
              { key: "vbank", title: "무통장 입금",       desc: "계좌이체 후 입금 확인" },
            ] as const).map(opt => {
              const active = payMethod === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPayMethod(opt.key)}
                  className={`text-left rounded-2xl border-2 p-4 md:p-5 transition-all ${
                    active
                      ? "border-brand-point bg-brand-point/5 shadow-md"
                      : "border-gray-200 bg-white hover:border-gray-300"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${active ? "border-brand-point" : "border-gray-300"}`}>
                      {active && <span className="w-2 h-2 rounded-full bg-brand-point" />}
                    </span>
                    <span className="font-black text-sm md:text-base text-brand-black">{opt.title}</span>
                  </div>
                  <p className="text-[13px] md:text-xs text-gray-500 font-medium pl-6">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          {/* ── 신용카드/간편결제 — 토스페이먼츠 v2 위젯 렌더 영역 ──────────────
               탭 전환 시 이 div 를 언마운트하면 widgetsRef 는 남아있는데 SDK 가 그린
               DOM 만 사라져, 재전환 시 renderPaymentMethods 가 재실행되지 않고
               빈 화면으로 남는다. 그래서 언마운트 대신 display:none 으로만 숨긴다. ── */}
          <div
            className={`bg-white rounded-2xl md:rounded-3xl p-5 md:p-6 border-2 border-brand-point/30 mb-3 ${payMethod === "toss" ? "" : "hidden"}`}
          >
            <div id="payment-method" />
            <div id="agreement" className="mt-2" />
          </div>

          {/* ── 무통장 입금 안내 패널 — 무통장 선택 시 노출 ─────────────────── */}
          {payMethod === "vbank" && (
            <div className="bg-white rounded-2xl md:rounded-3xl p-5 md:p-6 border-2 border-[#F6B26B]/60 mb-3">
              <div className="flex items-center gap-2 mb-3">
                <CreditCard size={18} className="text-danger" />
                <span className="font-black text-base md:text-lg text-brand-black">무통장 입금 안내</span>
              </div>
              <div className="text-sm md:text-base font-bold text-brand-black space-y-1.5">
                <div className="flex justify-between gap-3">
                  <span className="text-gray-500 font-medium">입금 계좌</span>
                  <span className="font-bold text-black text-right">{VBANK_ACCOUNT_LINE}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-gray-500 font-medium">입금 금액</span>
                  <span className="font-bold text-black tabular-nums">₩{totalAmount.toLocaleString()}</span>
                </div>
              </div>
              <p className="text-[13px] md:text-sm text-gray-500 font-medium leading-relaxed mt-3 break-keep">
                &apos;입금 신청하기&apos;를 누르면 참가 신청이 접수되고, 위 계좌로 입금해 주시면 운영팀 확인 후 확정돼요.
                신청 후 2시간 이내 미입금 시 자동 취소될 수 있어요.
              </p>
            </div>
          )}

          {/* ── 어울림 자체 환불 규정 — 결제 전 명확한 정책 고지 ──────────── */}
          <Link
            href="/refund"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-start justify-between gap-2 w-full bg-brand-point/5 border border-brand-point/20 rounded-xl px-4 py-3 mb-3 text-sm font-bold text-gray-700 hover:bg-brand-point/10 hover:border-brand-point/40 transition-colors"
          >
            <span className="flex items-start gap-2 min-w-0">
              <FileText size={15} className="text-brand-point-ink flex-shrink-0 mt-0.5" />
              <span className="break-keep">서비스 제공 기간 및 환불 규정 확인하기</span>
            </span>
            <ExternalLink size={13} className="text-gray-500 flex-shrink-0 mt-0.5" />
          </Link>

          {/* ── 결제 버튼 — 신용카드/무통장 공통 노출 ───────────────────────── */}
          {(() => {
            const amountValid   = totalAmount > 0;
            const partyIdsValid = partyIds.length > 0;
            const optionsValid  = missingOptionParties.length === 0;   // 참가 구성 파티는 항목이 있어야 결제
            const recruitValid  = closedParties.length === 0;          // 모집 마감·취소된 파티가 있으면 결제 불가
            const canPay        = amountValid && partyIdsValid && optionsValid && recruitValid && !paying;
            const reason        =
              !recruitValid  ? `모집이 마감된 파티가 있어요 (${closedParties.map(partyDisplayTitle).join(", ")}). 마감된 파티를 장바구니에서 빼주세요.` :
              !optionsValid  ? `참가 항목을 선택해주세요 (${missingOptionParties.map(partyDisplayTitle).join(", ")}). 파티 상세에서 항목을 골라 다시 담아주세요.` :
              !amountValid   ? "결제 금액이 올바르지 않아요." :
              !partyIdsValid ? "주문 항목이 비어 있어요." :
              "";
            const label = payMethod === "vbank"
              ? <>₩{totalAmount.toLocaleString()} 입금 신청하기</>
              : <>₩{totalAmount.toLocaleString()} 결제하기</>;

            return (
              <>
                {!canPay && reason && (
                  <p className="text-center text-[13px] md:text-xs text-gray-500 font-medium mb-3 leading-relaxed">
                    {reason}
                  </p>
                )}
                <button
                  type="button"
                  onClick={handlePayment}
                  disabled={!canPay}
                  className="w-full bg-brand-black text-white py-5 rounded-2xl font-black text-base md:text-xl hover:bg-brand-point hover:text-black transition-all shadow-xl hover:shadow-brand-point/30 flex items-center justify-center gap-3 disabled:bg-gray-300 disabled:cursor-not-allowed disabled:shadow-none"
                >
                  <CreditCard size={22} />
                  {paying ? "신청 처리 중..." : label}
                </button>
              </>
            );
          })()}

          <p className="text-center text-xs text-gray-500 font-medium mt-4 flex items-center justify-center gap-1.5">
            <ShieldCheck size={13} /> SSL 암호화 방식으로 안전하게 처리해요.
          </p>

        </div>
      </main>
      <Footer />

      {/* 사진 승인 전에는 결제할 수 없으므로 닫으면 마이페이지로 */}
      <PhotoGateModal code={photoGate?.code ?? null} rejectReason={photoGate?.reason} from={checkoutPath}
        inCart={parties.length > 0 && parties.every(p => cart.some(c => c.partyId === p.id))}
        closingSoon={!!now && parties.some(p => recruitClosingSoon(withLiveCounts(p, partyCounts[p.id]), optionIds[p.id], now))}
        onClose={() => { setPhotoGate(null); router.push("/mypage/"); }} />

      {/* ── 무통장 입금 접수 완료 안내 모달 (v7.0) ─────────────────────────── */}
      <AnimatePresence>
        {vbankModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 20 }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
              className="bg-white rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto md:max-h-none md:overflow-visible"
            >
              <div className="flex items-center gap-2 mb-4">
                <Check size={22} className="text-brand-point-ink" />
                <h3 className="font-black text-lg md:text-xl text-brand-black">참가 신청이 접수되었어요</h3>
              </div>
              <p className="text-sm md:text-base text-gray-700 font-medium leading-relaxed break-keep mb-4">
                아래 계좌로 입금해 주세요.
              </p>
              <div className="rounded-2xl border-2 border-[#F6B26B] bg-[#F6B26B]/10 p-4 md:p-5 space-y-1.5 mb-4">
                <div className="flex justify-between gap-3 text-sm md:text-base font-bold text-brand-black">
                  <span className="text-gray-500 font-medium">입금 계좌</span>
                  <span className="text-danger text-right">{VBANK_ACCOUNT_LINE}</span>
                </div>
                <div className="flex justify-between gap-3 text-sm md:text-base font-bold text-brand-black">
                  <span className="text-gray-500 font-medium">입금 금액</span>
                  <span className="text-danger tabular-nums">₩{vbankModal.amount.toLocaleString()}</span>
                </div>
              </div>
              <ul className="text-xs md:text-sm text-gray-600 font-medium leading-relaxed break-keep space-y-2 mb-6 list-disc pl-4">
                <li>마감 임박인 파티는 입금한 순서대로 마감될 수 있어요.</li>
                {vbankNextTexts.map(t => <li key={t}>{t}</li>)}
                <li>원활한 파티 진행(성비 조율 및 좌석 확정)을 위해 신청 후 2시간 이내 미입금 시 신청이 자동 취소될 수 있어요.</li>
              </ul>
              <button
                type="button"
                onClick={() => { setVbankModal(null); router.push("/mypage"); }}
                className="w-full bg-brand-black text-white py-4 rounded-2xl font-black text-base hover:bg-brand-point hover:text-black transition-all"
              >
                내 예약 현황 보기
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-brand-lightgray flex items-center justify-center">
        <div className="font-bold text-lg">Loading...</div>
      </div>
    }>
      <CheckoutContent />
    </Suspense>
  );
}
