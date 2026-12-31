<?php
/**
 * 회원 본인 예약 목록 조회 (마이페이지).
 *
 * GET ?email=<x> → Booking[]
 *   { id, partyId, status, paymentId?, total?, createdAt, updatedAt, optionId?, optionName?, sessionIds?, sessionTimes?, refundRequestAmount?(취소 요청 중), depositUnconfirmed?(무통장 입금 확인 전) }
 *
 * 본인 데이터만 — email 파라미터가 세션 이메일과 일치해야 함.
 *
 * 예약 데이터는 /api/data/bookings_<md5(email)>.json 파일 단위로 저장.
 *  - 결제 성공 시 payments/success.php 가 추가
 *  - 회원/관리자 취소 시 status='cancelled' 로 표시 (삭제 X)
 */

declare(strict_types=1);
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/auth/_session.php';
jsonHeaders();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') jsonFail('method not allowed', 405);

$email = normalizeEmail((string)($_GET['email'] ?? ''));
if ($email === '') jsonOut([]);
requireUser($email);

$file = dataDir() . '/bookings_' . md5($email) . '.json';
if (!file_exists($file)) jsonOut([]);

$d = json_decode((string)file_get_contents($file), true);
if (!is_array($d)) jsonOut([]);

// 파티 정보 — 참가 구성 예약의 회차 시각은 파티의 현재 회차 기준 (못 찾으면 예약 사본)
$partyMap = [];
foreach ((array)json_decode((string)@file_get_contents(dataDir() . '/parties.json'), true) as $p) {
    if (is_array($p) && isset($p['id'])) $partyMap[(string)$p['id']] = $p;
}

// 최신순 정렬
usort($d, fn($a, $b) => strcmp((string)($b['createdAt'] ?? ''), (string)($a['createdAt'] ?? '')));

// 정규화 — 응답에 노출할 필드만 (Booking 타입 from AuthContext)
$out = [];
foreach ($d as $b) {
    if (!is_array($b)) continue;
    $out[] = [
        'id'        => (string)($b['id']         ?? ''),
        'partyId'   => (string)($b['partyId']    ?? ''),
        'status'    => (string)($b['status']     ?? ''),
        'paymentId' => $b['paymentId'] ?? null,
        'total'     => isset($b['total']) ? (int)$b['total'] : 0,
        'createdAt' => (string)($b['createdAt']  ?? ''),
        'updatedAt' => (string)($b['updatedAt']  ?? ''),
    ];
    // 파티 취소로 취소된 예약 — 마이페이지 "파티 취소 · 전액 환불" / 무통장 "환불 송금 예정·송금 완료" 표시용 (docs/specs/party-recruit-close-cancel.md 3장)
    //  참가 거절(participation_declined)로 취소된 예약도 같은 값으로 표시한다 (docs/specs/party-cancel-toss-manual-refund.md 7-3)
    if (in_array((string)($b['cancelReason'] ?? ''), ['party_cancelled', 'participation_declined'], true)) {
        $row = &$out[count($out) - 1];
        $row['cancelReason']  = (string)$b['cancelReason'];
        $row['paymentMethod'] = (string)($b['paymentMethod'] ?? '') === 'vbank' ? 'vbank' : 'card';
        if (is_array($b['manualRefund'] ?? null)) {
            $row['manualRefundStatus'] = (string)($b['manualRefund']['status'] ?? '') === 'done' ? 'done' : 'pending';
        }
        unset($row);
    }
    // 취소 요청 중 — 요청할 때 저장한 환불 예정 금액과 결제수단 (마이페이지 안내용, docs/specs/apply-flow-copy-cleanup.md B-2)
    //  금액은 cancel-request.php 가 저장한 값 그대로. 저장값이 없는 옛 예약은 금액을 보내지 않는다
    if ((string)($b['status'] ?? '') === 'cancel_requested') {
        $row = &$out[count($out) - 1];
        $row['paymentMethod'] = (string)($b['paymentMethod'] ?? '') === 'vbank' ? 'vbank' : 'card';
        if (isset($b['refundRequestAmount']) && is_numeric($b['refundRequestAmount'])) {
            $row['refundRequestAmount'] = (int)$b['refundRequestAmount'];
        }
        unset($row);
    }
    // 무통장인데 입금 확인 기록이 없음 — 취소 화면(요청 전)과 마이페이지(취소 요청 중)가 환불 금액 대신 안내 문구를 보여준다
    if (!in_array((string)($b['status'] ?? ''), ['cancelled', 'refund_completed'], true) && bookingDepositUnconfirmed($b)) {
        $out[count($out) - 1]['depositUnconfirmed'] = true;
    }
    // 참가 구성 예약 — 결제 시점 사본 (항목 이름·포함 회차·회차 시작 시각)
    if (!empty($b['optionId'])) {
        $row = &$out[count($out) - 1];
        $row['optionId']     = (string)$b['optionId'];
        $row['optionName']   = (string)($b['optionName'] ?? '');
        $row['sessionIds']   = array_values(array_map('strval', (array)($b['sessionIds'] ?? [])));
        $row['sessionTimes'] = bookingSessionTimes($b, $partyMap[(string)($b['partyId'] ?? '')] ?? null);
        unset($row);
    }
}
echo json_encode($out, JSON_UNESCAPED_UNICODE);
