<?php
/**
 * 손님 화면에서 테스트 회원(lib.php isTestUser)을 빼기 위한 공통 함수.
 * party-participants.php(명단)와 party-counts.php(보여주는 확정 인원)가 함께 쓴다.
 *
 *  - 빼는 것은 "보여주는 값"뿐이다. 정원·남은 자리·마감·결제 전 검사는 readConfirmedCounts() 를 그대로 쓴다.
 *  - 관리자나 테스트 회원으로 로그인한 브라우저에는 빼지 않고 모두 보여준다 (시험용).
 *  - 예약 파일과 인원 파일은 읽기만 한다.
 */

declare(strict_types=1);
require_once __DIR__ . '/lib.php';

/**
 * 이미 있는 세션의 값만 읽는다 — 새 세션·쿠키를 만들지 않고 잠금도 바로 푼다(공개 API 라 손님마다 세션 파일이 생기면 안 된다).
 * 쿠키가 없거나 세션 파일이 없으면 빈 배열. 이름·폴더는 auth/_session.php, admin/_session.php 와 같다.
 */
function peekSession(string $name, string $path): array {
    $id = $_COOKIE[$name] ?? '';
    if (!is_string($id) || !preg_match('/^[A-Za-z0-9,-]{22,256}$/', $id) || !is_file("$path/sess_$id")) return [];
    if (session_status() !== PHP_SESSION_NONE) return [];
    session_name($name);
    session_id($id);
    $ok = @session_start([
        'save_path' => $path, 'use_strict_mode' => '1', 'use_cookies' => '0',
        'cache_limiter' => '', 'gc_probability' => '0', 'read_and_close' => true,
    ]);
    $data = $ok && is_array($_SESSION ?? null) ? $_SESSION : [];
    $_SESSION = [];
    return $data;
}

/** 테스트 회원까지 모두 볼 수 있는 브라우저인지 — 관리자 또는 테스트 회원으로 로그인한 경우 */
function viewerSeesTestMembers(): bool {
    $admin = peekSession('WOOLLIM_ADMIN', __DIR__ . '/admin/sessions');
    if (($admin['admin'] ?? null) === true) return true;
    $user = peekSession('WOOLLIM_USER', __DIR__ . '/auth/sessions');
    return !empty($user['userId']) && isTestUser((string)($user['email'] ?? ''));
}

/** 테스트 회원이 차지한 참가확정 인원 — 형식은 readConfirmedCounts() 와 같다. 테스트 회원 예약만 읽는다 */
function testConfirmedCounts(): array {
    $counts = [];
    foreach (testUserEmails() as $email) {
        $f = dataDir() . '/bookings_' . md5(normalizeEmail($email)) . '.json';
        if (!is_file($f)) continue;
        $list = json_decode((string)@file_get_contents($f), true);
        if (!is_array($list)) continue;
        foreach ($list as $b) {
            if (!is_array($b) || !bookingHoldsSeat($b)) continue;
            $pid = (string)($b['partyId'] ?? '');
            if ($pid === '') continue;
            $g = (string)($b['gender'] ?? '') === '남성' ? 'male' : 'female';
            countsAdjust($counts, $pid, $g, array_map('strval', (array)($b['sessionIds'] ?? [])), 1);
        }
    }
    return $counts;
}
