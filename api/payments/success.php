<?php
/**
 * Toss 결제 성공 redirect 핸들러.
 *
 * Toss → /api/payments/success.php?paymentKey=...&orderId=...&amount=...
 *
 * 흐름:
 *  1) pending order 파일 로드 (orderId 기반)
 *  2) Toss로 받은 amount === pending.expectedAmount 검증 (위변조 방어)
 *  3) Toss confirm API 호출 (시크릿 키 Basic auth)
 *  4) 결제 승인 성공 시:
 *     - 파티별 정원(maleStock/femaleStock) 검사 — 참가확정 인원(lib.php readConfirmedCounts)이 정원을 채웠으면
 *       토스 결제 전액 자동 취소 후 실패 redirect. 확정 전 결제자 수는 보지 않는다 (관리자 [참가확정] 때 자리를 센다)
 *       (참가 구성이 있는 솔로파티는 고른 항목에 포함된 회차마다 정원 검사·증가. 항목이 사라졌거나 바뀌었으면 자동 취소)
 *       (파티 없음·쿠폰 검증 실패 등 승인 뒤 실패도 같은 autoCancelAndFail() 로 자동 취소)
 *       (관리자가 취소한 파티도 같은 방식으로 자동 취소. 모집 마감(30분 전·관리자 마감)은 검사하지 않는다)
 *     - party_counts(결제 인원 기록) atomic +1
 *     - 쿠폰 atomic consume
 *     - booking 생성 (status: 솔로파티는 pending_approval, 매칭파티는 프로필 완성도에 따라 paid_pending_profile / pending_approval — 예약마다)
 *  5) /payment/success/?ids=...&total=... 로 redirect
 *
 * 실패: /checkout?error=... 로 redirect.
 */

declare(strict_types=1);
require_once __DIR__ . '/../lib.php';   // priceForGender / calcCouponDiscount / countCouponUsages
require_once __DIR__ . '/../db.php';
header('Cache-Control: no-store, no-cache, must-revalidate');

$paymentKey = trim((string)($_GET['paymentKey'] ?? ''));
$orderId    = trim((string)($_GET['orderId']    ?? ''));
$amount     = (int)         ($_GET['amount']    ?? 0);

function redirectFail(string $msg): void {
    header('Location: https://thewoollim.com/checkout/?error=' . urlencode($msg));
    exit;
}

/**
 * 토스 승인 뒤 실패 → 토스 결제 전액 자동 취소 + 기록 + 실패 redirect. (호출 전에 파일 잠금은 모두 풀어둘 것)
 *  - 취소 호출은 admin/bookings.php(cancel_full_refund)와 같은 방식. ALREADY_CANCELED 는 성공으로 간주.
 *  - 쿠폰 사용 이력은 기록 전에 실패하므로 되돌릴 것이 없음.
 *  - pending 은 성공·실패와 무관하게 정리 (새로고침 시 재승인·예약 생성 방지).
 *  - 회원 안내: 성공 "{사유}. 결제는 자동 취소되었습니다"($okMsg 로 대체 가능),
 *               실패 "{사유}. 결제 취소 처리 중 문제가 발생해 운영팀이 확인 후 환불해드립니다. 고객센터로 문의해주세요"
 *
 * @param string $reason       회원에게 보여줄 실패 사유
 * @param string $cancelReason 토스 취소 사유
 * @param string $logTag       _counts_failure_alert.log 태그 (예: SOLD_OUT → SOLD_OUT_AUTO_CANCEL)
 * @param string $logDetail    로그에 덧붙일 내용
 */
function autoCancelAndFail(string $reason, string $cancelReason, string $logTag, string $logDetail = '', ?string $okMsg = null): void {
    global $paymentKey, $orderId, $amount, $cfg, $dataDir, $pendingFile, $pending;
    $email = (string)($pending['email'] ?? '');

    $cancelHttp = 0; $cancelBody = '';
    try {
        $ch = curl_init('https://api.tosspayments.com/v1/payments/' . urlencode($paymentKey) . '/cancel');
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => json_encode(['cancelReason' => $cancelReason, 'cancelAmount' => $amount]),
            CURLOPT_HTTPHEADER     => [
                'Authorization: Basic ' . base64_encode($cfg['secret_key'] . ':'),
                'Content-Type: application/json',
            ],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 20,
        ]);
        $cancelBody = (string)curl_exec($ch);
        $cancelHttp = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } catch (Throwable $e) {
        $cancelBody = $e->getMessage();
    }
    $cancelJson = json_decode($cancelBody, true) ?: [];
    $canceled = $cancelHttp === 200
        || ($cancelHttp === 400 && (string)($cancelJson['code'] ?? '') === 'ALREADY_CANCELED_PAYMENT');

    @unlink($pendingFile);

    if ($canceled) {
        @file_put_contents("$dataDir/_counts_failure_alert.log", sprintf(
            "[%s] %s_AUTO_CANCEL orderId=%s email=%s amount=%d http=%d %s\n",
            date('c'), $logTag, $orderId, $email, $amount, $cancelHttp, $logDetail
        ), FILE_APPEND);
        redirectFail($okMsg ?? "$reason. 결제는 자동 취소되었습니다");
    }
    @file_put_contents("$dataDir/_counts_failure_alert.log", sprintf(
        "[%s] CRITICAL %s_AUTO_CANCEL_FAILED orderId=%s paymentKey=%s email=%s amount=%d http=%d %s body=%s — 토스 결제 승인 상태, 예약 미생성. 수동 환불 필요.\n",
        date('c'), $logTag, $orderId, $paymentKey, $email, $amount, $cancelHttp, $logDetail, substr($cancelBody, 0, 400)
    ), FILE_APPEND);
    error_log("[payments/success] CRITICAL auto cancel failed ($logTag): orderId=$orderId");
    redirectFail("$reason. 결제 취소 처리 중 문제가 발생해 운영팀이 확인 후 환불해드립니다. 고객센터로 문의해주세요");
}

if ($paymentKey === '' || $orderId === '' || $amount <= 0) redirectFail('잘못된 결제 응답');
if (!preg_match('/^[A-Za-z0-9_\-]+$/', $orderId))           redirectFail('주문 식별자 오류');

$dataDir     = dataDir();
$pendingFile = $dataDir . '/pending/' . $orderId . '.json';
if (!file_exists($pendingFile)) redirectFail('주문을 찾을 수 없습니다');
$pending = json_decode((string)file_get_contents($pendingFile), true);
if (!is_array($pending))                redirectFail('주문 데이터 손상');
if ((int)($pending['expiresAt'] ?? 0) < time()) { @unlink($pendingFile); redirectFail('주문이 만료되었습니다'); }
if ((int)$pending['expectedAmount'] !== $amount) {
    @file_put_contents($dataDir . '/_toss_amount_mismatch.log', sprintf(
        "[%s] orderId=%s expected=%d got=%d\n",
        date('c'), $orderId, $pending['expectedAmount'], $amount
    ), FILE_APPEND);
    redirectFail('결제 금액이 일치하지 않습니다');
}

// ── 멱등성(idempotency) 체크 — 같은 orderId 의 booking 이 이미 있으면 즉시 redirect.
//    브라우저 reload / Toss 재콜백 등으로 success.php 가 두 번 실행돼도 중복 처리 방지.
{
    $idemEmail    = (string)($pending['email'] ?? '');
    $idemPartyIds = is_array($pending['partyIds'] ?? null)
        ? array_values(array_unique(array_map('strval', $pending['partyIds'])))
        : [];
    $idemFile = $dataDir . '/bookings_' . md5(strtolower(trim($idemEmail))) . '.json';
    if ($idemEmail !== '' && file_exists($idemFile)) {
        $idemBookings = json_decode((string)file_get_contents($idemFile), true);
        if (is_array($idemBookings)) {
            foreach ($idemBookings as $eb) {
                if (is_array($eb) && (string)($eb['tossOrderId'] ?? '') === $orderId) {
                    @unlink($pendingFile);
                    @file_put_contents("$dataDir/_toss_success.log", sprintf(
                        "[%s] IDEMPOTENT_REDIRECT orderId=%s amount=%d email=%s\n",
                        date('c'), $orderId, $amount, $idemEmail
                    ), FILE_APPEND);
                    $ids = implode(',', $idemPartyIds);
                    header('Location: https://thewoollim.com/payment/success/?ids=' . urlencode($ids) . '&total=' . $amount);
                    exit;
                }
            }
        }
    }
}

// ── Toss confirm API 호출 (Basic auth: SECRET_KEY + ":" → Base64)
$cfg = require __DIR__ . '/toss-config.php';
if (empty($cfg['secret_key']) || !str_starts_with((string)$cfg['secret_key'], 'test_') && !str_starts_with((string)$cfg['secret_key'], 'live_')) {
    @file_put_contents($dataDir . '/_toss_failures.log', sprintf(
        "[%s] config fail — secret_key 형식 비정상\n", date('c')
    ), FILE_APPEND);
    redirectFail('결제 시스템 설정 오류 (관리자 문의)');
}

$confirmBody = json_encode([
    'paymentKey' => $paymentKey,
    'orderId'    => $orderId,
    'amount'     => $amount,
]);

$ch = curl_init($cfg['confirm_url']);
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => $confirmBody,
    CURLOPT_HTTPHEADER     => [
        'Authorization: Basic ' . base64_encode($cfg['secret_key'] . ':'),
        'Content-Type: application/json',
    ],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_TIMEOUT        => 20,
]);
$tossBody  = curl_exec($ch);
$tossHttp  = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlErrno = curl_errno($ch);
$curlErr   = curl_error($ch);

// 네트워크 오류 — Toss 서버에 도달 못 함
if ($tossHttp === 0 || $curlErrno !== 0) {
    @file_put_contents($dataDir . '/_toss_failures.log', sprintf(
        "[%s] NETWORK orderId=%s curl_errno=%d curl_err=%s\n",
        date('c'), $orderId, $curlErrno, $curlErr
    ), FILE_APPEND);
    redirectFail('결제 서버 연결 실패 — 잠시 후 다시 시도해주세요');
}

// Toss 응답 파싱 — 에러 코드/메시지 추출
$tossJson    = is_string($tossBody) ? (json_decode($tossBody, true) ?: []) : [];
$tossCode    = isset($tossJson['code'])    ? (string)$tossJson['code']    : '';
$tossMessage = isset($tossJson['message']) ? (string)$tossJson['message'] : '';

// ALREADY_PROCESSED_PAYMENT — Toss 가 이미 결제를 확정한 상태.
// V2 widgets + docs sample keys 환경에서는 SDK 가 redirect 전 자동 확정 → 우리 confirm 호출 시
// 이 코드를 자주 반환. 위의 멱등성 체크에서 booking 미존재 확인됐으므로, 정상적으로 booking 생성.
$alreadyProcessed = ($tossHttp === 400 && $tossCode === 'ALREADY_PROCESSED_PAYMENT');
if ($tossHttp !== 200 && !$alreadyProcessed) {
    @file_put_contents($dataDir . '/_toss_failures.log', sprintf(
        "[%s] CONFIRM_FAIL orderId=%s http=%d code=%s msg=%s req=%s\n",
        date('c'), $orderId, $tossHttp, $tossCode, $tossMessage,
        $confirmBody
    ), FILE_APPEND);

    // 사용자에게 Toss 측 메시지 그대로 노출 (있으면)
    $userMsg = $tossMessage !== ''
        ? "결제 승인 실패 [{$tossCode}]: {$tossMessage}"
        : "결제 승인이 거절되었습니다 (HTTP {$tossHttp})";
    redirectFail($userMsg);
}
if ($alreadyProcessed) {
    @file_put_contents($dataDir . '/_toss_failures.log', sprintf(
        "[%s] ALREADY_PROCESSED orderId=%s — 정상 처리 진행 (booking 미존재)\n",
        date('c'), $orderId
    ), FILE_APPEND);
}

// ── booking 생성
$email     = $pending['email'];
$gender    = $pending['gender'];
$genderKey = $gender === '남성' ? 'male' : 'female';
$partyIds  = array_map('strval', $pending['partyIds']);
$couponCode    = (string)$pending['couponCode'];
$couponPartyId = (string)$pending['couponPartyId'];

// ── parties.json 로드 → partyMap (counts 검증 / 쿠폰 / booking row 모두에서 사용) ─
$partiesJson = file_exists("$dataDir/parties.json") ? json_decode(file_get_contents("$dataDir/parties.json"), true) : [];
$partyMap = [];
foreach ((array)$partiesJson as $p) {
    if (isset($p['id'])) $partyMap[(string)$p['id']] = $p;
}

$DEFAULT_COUNTS = [];

// ── 취소된 파티 — 결제창을 연 뒤 관리자가 파티를 취소했으면 승인된 결제를 전액 자동 취소한다.
//   모집 마감(30분 전·관리자 마감)은 검사하지 않는다 — 마감 전에 발급된 주문은 그대로 접수 (docs/specs/party-recruit-close-cancel.md 4장)
foreach (array_unique($partyIds) as $pid) {
    if (isset($partyMap[$pid]) && partyIsCancelled($partyMap[$pid])) {
        autoCancelAndFail('주최 측 사정으로 취소된 파티입니다', '파티 취소로 자동 취소', 'PARTY_CANCELLED', "partyId=$pid");
    }
}

// ── 참가 항목 확인 (참가 구성이 있는 솔로파티) — 결제 준비 때 고른 항목이 지금도 그 파티에 있는지
$pendingOptionIds = is_array($pending['optionIds'] ?? null) ? $pending['optionIds'] : [];
$pendingLines     = is_array($pending['lines'] ?? null) ? $pending['lines'] : [];
$resolvedOptions  = []; // partyId => option (항목이 있는 파티만)
foreach (array_unique($partyIds) as $pid) {
    if (!isset($partyMap[$pid])) continue; // 파티 없음은 아래 정원 검사 블록에서 기존대로 자동 취소
    $oid = (string)($pendingOptionIds[$pid] ?? '');
    if (!partyHasOptions($partyMap[$pid]) && $oid === '') continue;
    $opt = partyOptionById($partyMap[$pid], $oid);
    if ($opt === null) {
        autoCancelAndFail('참가 항목 정보가 바뀌어 결제를 진행할 수 없습니다', '참가 항목 변경으로 자동 취소', 'OPTION_CHANGED', "partyId=$pid optionId=$oid");
    }
    $resolvedOptions[$pid] = $opt;
}

// 정원 검증(참가확정 인원 기준) + 결제 인원 기록 (party_counts flock atomic)
// 회복력 강화: counts 파일 fopen 실패 시 결제는 이미 Toss 가 확정한 상태이므로,
// 결제 취소 대신 booking 만 생성하고 admin 수동 확인 큐에 기록 (사용자 중복 결제 방어).
$countsFile = "$dataDir/party_counts.json";
$fp = fopen($countsFile, 'c+');
$skipCounts = false;
$counts = [];
$effective = [];
if (!$fp) {
    // CRITICAL: 권한/디스크 등 이슈로 counts 파일 열기 실패.
    // 결제는 이미 Toss 확정 → 사용자에겐 성공 처리 + 관리자 알림 로그.
    $skipCounts = true;
    @file_put_contents("$dataDir/_counts_failure_alert.log", sprintf(
        "[%s] CRITICAL — fopen %s 실패. orderId=%s email=%s parties=%s — 인원 카운트 수동 보정 필요.\n",
        date('c'), $countsFile, $orderId, $email, implode(',', array_unique($partyIds))
    ), FILE_APPEND);
    error_log('[payments/success] CRITICAL counts fopen failed: ' . $countsFile);
} else {
    flock($fp, LOCK_EX);
    $raw = stream_get_contents($fp);
    $counts = $raw ? json_decode($raw, true) : [];
    if (!is_array($counts)) $counts = [];

    $reqCounts = [];
    foreach ($partyIds as $pid) $reqCounts[$pid] = ($reqCounts[$pid] ?? 0) + 1;
    // 정원 검사는 참가확정 인원 기준 — 결제만 끝난(확정 전) 인원은 세지 않는다. 결제 인원(party_counts)은 아래에서 +1 기록만
    $seatCounts = readConfirmedCounts();

    $soldOut = [];
    foreach ($reqCounts as $pid => $reqQty) {
        // partyId 가 parties.json 에 실재하는지 추가 검증 (다중 ids 모두)
        if (!isset($partyMap[$pid])) {
            flock($fp, LOCK_UN); fclose($fp);
            @file_put_contents("$dataDir/_counts_failure_alert.log", sprintf(
                "[%s] INVALID_PARTY orderId=%s email=%s missing_partyId=%s\n",
                date('c'), $orderId, $email, $pid
            ), FILE_APPEND);
            autoCancelAndFail("파티를 찾을 수 없습니다: $pid", '파티 정보 확인 불가로 자동 취소', 'INVALID_PARTY', "partyId=$pid");
        }
        $cur = $counts[$pid] ?? $DEFAULT_COUNTS[$pid] ?? ['male' => 0, 'female' => 0];
        $effective[$pid] = $cur;
        $seat = is_array($seatCounts[$pid] ?? null) ? $seatCounts[$pid] : ['male' => 0, 'female' => 0];
        if (isset($resolvedOptions[$pid])) {
            // 항목에 포함된 회차 중 하나라도 참가확정 인원으로 차 있으면 마감 (회차별 정원)
            $over = optionSessionsOverStock($partyMap[$pid], $resolvedOptions[$pid], $seat, $genderKey, $reqQty);
            if ($over) $soldOut[] = "$pid(" . implode('/', $over) . ')';
        } elseif ((int)($seat[$genderKey] ?? 0) + $reqQty > partyStockLimit($partyMap[$pid], $genderKey)) {
            $soldOut[] = $pid;
        }
    }
    if (!empty($soldOut)) {
        flock($fp, LOCK_UN); fclose($fp);
        // 토스 승인은 이미 끝난 상태 → 전액 자동 취소. 쿠폰 사용 처리는 이 분기 뒤에 있으므로 되돌릴 쿠폰 이력 없음.
        autoCancelAndFail('정원이 마감되었습니다', '정원 마감으로 자동 취소', 'SOLD_OUT',
            "gender=$gender soldOut=" . implode(',', $soldOut), '정원이 마감되어 결제가 자동 취소되었습니다');
    }
}

// 쿠폰 atomic consume — 사용 이력 기록 + max_count 한도 enforce
$couponDiscount = 0;
if ($couponCode !== '') {
    // 쿠폰 적용 불가 파티 — 결제 준비 뒤 관리자가 설정을 켠 경우. 할인된 금액으로 승인됐으므로 자동 취소하고,
    // 사용 기록 전이라 쿠폰은 소진되지 않는다. (안내 문구 끝의 마침표는 뒤에 붙는 안내와 겹치지 않게 뗀다)
    if (isset($partyMap[$couponPartyId]) && partyCouponDisabled($partyMap[$couponPartyId])) {
        if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
        autoCancelAndFail(rtrim(couponDisabledMessage(), '.'), '쿠폰 적용 불가 파티로 자동 취소', 'COUPON_PARTY_DISABLED', "coupon=$couponCode party=$couponPartyId");
    }
    $couponsFile = "$dataDir/coupons.json";
    $usagesFile  = "$dataDir/coupon_usages.json";
    $coupons = file_exists($couponsFile) ? json_decode(file_get_contents($couponsFile), true) : [];
    if (!is_array($coupons)) $coupons = [];
    $found = null;
    foreach ($coupons as $c) {
        if (strtoupper((string)($c['code'] ?? '')) === strtoupper($couponCode)) { $found = $c; break; }
    }
    if (!$found || empty($found['active']) ||
        (!empty($found['expiresAt']) && strtotime($found['expiresAt']) < strtotime(date('Y-m-d')))) {
        if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
        autoCancelAndFail('쿠폰이 유효하지 않습니다', '쿠폰 사용 불가로 자동 취소', 'COUPON_INVALID', "coupon=$couponCode");
    }
    if (!couponAllowsGender($found, $gender)) {
        if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
        $maleOk = !array_key_exists('maleAllowed', $found) || !empty($found['maleAllowed']);
        autoCancelAndFail(($maleOk ? '남성' : '여성') . ' 회원만 사용할 수 있는 쿠폰입니다', '쿠폰 사용 불가로 자동 취소', 'COUPON_GENDER', "coupon=$couponCode gender=$gender");
    }
    // 쿠폰 적용 대상 파티의 단가 기준으로 할인 금액 계산
    // 결제 준비(pending.php) 때 저장한 줄 가격 기준 — amount 검증 일치 보장 (예전 pending 은 성별 가격으로 다시 계산)
    $linePrice      = isset($pendingLines[$couponPartyId])
        ? (int)$pendingLines[$couponPartyId]
        : (int)priceForGender($partyMap[$couponPartyId] ?? [], $gender, (string)($pendingOptionIds[$couponPartyId] ?? ''));
    $couponDiscount = calcCouponDiscount($found, $linePrice);

    $cfp = fopen($usagesFile, 'c+');
    if (!$cfp) {
        // 쿠폰 사용 이력 파일을 열 수 없음 — 승인된 결제를 남기지 않도록 다른 승인 뒤 실패와 같이 자동 취소
        if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
        autoCancelAndFail('쿠폰 처리 중 오류가 발생했습니다', '쿠폰 처리 오류로 자동 취소', 'COUPON_FILE', "coupon=$couponCode file=coupon_usages.json");
    }
    flock($cfp, LOCK_EX);
    $craw = stream_get_contents($cfp);
    $usages = $craw ? json_decode($craw, true) : [];
    if (!is_array($usages)) $usages = [];

    // 1) 동일 사용자 중복 사용 차단
    foreach ($usages as $u) {
        if (strtoupper((string)($u['code'] ?? '')) === strtoupper($couponCode) &&
            strtolower((string)($u['email'] ?? '')) === strtolower($email)) {
            flock($cfp, LOCK_UN); fclose($cfp);
            if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
            autoCancelAndFail('이미 사용한 쿠폰입니다', '쿠폰 사용 불가로 자동 취소', 'COUPON_USED', "coupon=$couponCode");
        }
    }
    // 2) 총 발급 수량 한도 atomic enforce — 잠금 안에서 카운트 조회 후 비교
    $maxCount = max(0, (int)($found['max_count'] ?? 0));
    if ($maxCount > 0 && countCouponUsages($usages, $couponCode) >= $maxCount) {
        flock($cfp, LOCK_UN); fclose($cfp);
        if ($fp) { flock($fp, LOCK_UN); fclose($fp); }
        autoCancelAndFail('쿠폰 발급 수량이 모두 소진되었습니다', '쿠폰 사용 불가로 자동 취소', 'COUPON_EXHAUSTED', "coupon=$couponCode");
    }

    $usages[] = [
        'code'          => strtoupper($couponCode),
        'email'         => $email,
        'discount_type' => (string)($found['discount_type'] ?? 'amount'),
        'amount'        => (int)($found['amount'] ?? 0),
        'discount'      => $couponDiscount,
        'usedAt'        => date('c'),
    ];
    ftruncate($cfp, 0); rewind($cfp); fwrite($cfp, json_encode($usages, JSON_UNESCAPED_UNICODE));
    fflush($cfp); flock($cfp, LOCK_UN); fclose($cfp);
}

// 결제 인원(party_counts) 증가 + 저장 — counts 파일 정상 열린 경우만 (skipCounts 시 booking 만 생성). 참가확정 인원은 관리자 [참가확정] 때 +1
if (!$skipCounts && $fp) {
    // 파티 신청 인원 +1, 항목이 있으면 포함 회차마다 +1 (1부+2부 신청자는 s1·s2 각각 +1)
    $merged = $counts;
    foreach ($partyIds as $pid) {
        $sids = isset($resolvedOptions[$pid]) ? array_map('strval', (array)$resolvedOptions[$pid]['sessionIds']) : [];
        countsAdjust($merged, $pid, $genderKey, $sids, 1);
    }
    ftruncate($fp, 0); rewind($fp); fwrite($fp, json_encode($merged));
    fflush($fp); flock($fp, LOCK_UN); fclose($fp);
}

// booking row 생성 — partyMap 은 위에서 이미 로드됨

// 프로필 자동 분기 — 매칭파티 예약에만 쓴다. 솔로파티는 프로필 단계가 없어 바로 pending_approval
//   (docs/specs/party-solo-guide.md 4-1: 예약마다, 결제 시점 parties.json 의 파티 종류로 판단)
$profileComplete = false;
try {
    $pdo = getDB();
    $stmt = $pdo->prepare("SELECT name, gender, mbti, job FROM users WHERE LOWER(email) = LOWER(?) AND status = 'active' LIMIT 1");
    $stmt->execute([$email]);
    $u = $stmt->fetch();
    if ($u && trim((string)$u['name']) !== '' && trim((string)$u['gender']) !== ''
          && trim((string)$u['job']) !== '' && trim((string)$u['mbti']) !== '') {
        $profileComplete = true;
    }
} catch (Exception $e) {}
$matchingStatus = $profileComplete ? 'pending_approval' : 'paid_pending_profile';

$bookingsFile = "$dataDir/bookings_" . md5(strtolower(trim($email))) . '.json';
$bookings = file_exists($bookingsFile) ? json_decode(file_get_contents($bookingsFile), true) : [];
if (!is_array($bookings)) $bookings = [];

$now = date('c');
$couponApplied = false;
$newBookings = []; // 확정 대기중(pending_approval) 알림 문자 발송용 — 이번 요청에서 새로 생성된 booking만 추적
foreach ($partyIds as $pid) {
    // 결제 준비 때 저장한 줄 가격 (예전 pending 은 회원 성별 기반 가격 — pending.php 와 동일 규칙)
    $partyPrice  = isset($pendingLines[$pid])
        ? (int)$pendingLines[$pid]
        : (int)priceForGender($partyMap[$pid] ?? [], $gender, (string)($pendingOptionIds[$pid] ?? ''));
    $isCouponHit = ($couponCode !== '' && $pid === $couponPartyId && !$couponApplied);
    $rowDiscount = $isCouponHit ? $couponDiscount : 0;
    if ($isCouponHit) $couponApplied = true;
    $rowTotal = max(0, $partyPrice - $rowDiscount);
    $initialStatus = partyTypeOf($partyMap[$pid] ?? []) === 'solo' ? 'pending_approval' : $matchingStatus;
    $newBooking = [
        'id'          => bin2hex(random_bytes(8)),
        'partyId'     => $pid,
        'status'      => $initialStatus,
        'paymentId'   => $paymentKey,
        'tossOrderId' => $orderId,
        'total'       => $rowTotal,
        'gender'      => $gender,
        'couponCode'  => $isCouponHit ? strtoupper($couponCode) : null,
        'discount'    => $rowDiscount,
        'createdAt'   => $now,
        'updatedAt'   => $now,
    ];
    if (isset($resolvedOptions[$pid])) {
        // 결제 시점 사본 — 나중에 항목 이름·회차가 바뀌어도 이 예약은 결제 당시 내용으로 남는다
        $newBooking += bookingOptionSnapshot($partyMap[$pid], $resolvedOptions[$pid]);
    }
    if ($initialStatus === 'paid_pending_profile') {
        // 1차(즉시) 프로필작성 안내 발송 플래그 — 실제 발송은 파일 저장 이후 아래에서 수행
        $newBooking['profileNotifiedAt'] = $now;
    }
    $bookings[]    = $newBooking;
    $newBookings[] = $newBooking;
}
file_put_contents($bookingsFile, json_encode($bookings, JSON_UNESCAPED_UNICODE));

// 확정 대기중(pending_approval) 전환 DB 반영 성공 직후 → 알리고 신청접수 알림 문자 (그 상태의 예약만)
// (테스트/관리자 계정 제외, 실패해도 결제 흐름 무중단)
$pendingNew = array_values(array_filter($newBookings, fn($nb) => ($nb['status'] ?? '') === 'pending_approval'));
$profileNew = array_values(array_filter($newBookings, fn($nb) => ($nb['status'] ?? '') === 'paid_pending_profile'));
if ($pendingNew) {
    try {
        require_once __DIR__ . '/../_pending_sms.php';
        foreach ($pendingNew as $nb) { notifyPendingSms($email, $nb); }
    } catch (Throwable $e) {
        error_log('[payments/success pending sms] ' . $e->getMessage());
    }
}

// 결제완료(프로필 대기) 전환 DB 반영 성공 직후 → 알리고 프로필작성 안내 문자 (1차 즉시발송, 그 상태의 예약만)
// (테스트/관리자 계정 제외, 실패해도 결제 흐름 무중단)
if ($profileNew) {
    try {
        require_once __DIR__ . '/../_profile_notify_sms.php';
        foreach ($profileNew as $nb) { notifyProfileReminderSms($email, (string)($nb['id'] ?? ''), 'initial'); }
    } catch (Throwable $e) {
        error_log('[payments/success profile notify sms] ' . $e->getMessage());
    }
}

// ── 결제된 partyId 만 카트에서 정밀 제거 (atomic, flock) ─────────────
//    혹시라도 결제하지 않은 다른 항목은 그대로 보존.
$paidPartyIds = array_values(array_unique($partyIds));
$cartFile     = $dataDir . '/cart_' . md5(strtolower(trim($email))) . '.json';
if (file_exists($cartFile) && !empty($paidPartyIds)) {
    $cfp = fopen($cartFile, 'c+');
    if ($cfp) {
        flock($cfp, LOCK_EX);
        $craw = stream_get_contents($cfp);
        $current = $craw ? json_decode($craw, true) : [];
        if (!is_array($current)) $current = [];

        $paidSet = array_flip(array_map('strval', $paidPartyIds));
        $kept    = [];
        $removed = 0;
        foreach ($current as $item) {
            if (!is_array($item)) continue;
            $pid = (string)($item['partyId'] ?? '');
            if ($pid !== '' && isset($paidSet[$pid])) { $removed++; continue; }
            $kept[] = $item;
        }

        ftruncate($cfp, 0); rewind($cfp);
        fwrite($cfp, json_encode($kept, JSON_UNESCAPED_UNICODE));
        fflush($cfp); flock($cfp, LOCK_UN); fclose($cfp);

        @file_put_contents("$dataDir/_cart_cleanup.log", sprintf(
            "[%s] orderId=%s email=%s removed=%d kept=%d paidIds=%s\n",
            date('c'), $orderId, $email, $removed, count($kept), implode(',', $paidPartyIds)
        ), FILE_APPEND);
    }
}

// pending 파일 정리
@unlink($pendingFile);

@file_put_contents("$dataDir/_toss_success.log", sprintf(
    "[%s] APPROVED orderId=%s amount=%d email=%s parties=%s\n",
    date('c'), $orderId, $amount, $email, implode(',', array_unique($partyIds))
), FILE_APPEND);

$ids = implode(',', array_unique($partyIds));
header('Location: https://thewoollim.com/payment/success/?ids=' . urlencode($ids) . '&total=' . $amount);
exit;
