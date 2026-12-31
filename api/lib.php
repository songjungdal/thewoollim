<?php
/**
 * 어울림 공통 유틸리티.
 *
 * 모든 PHP 엔드포인트의 시작에서 require_once.
 * 세션 관리는 모듈별 분리:
 *   - 관리자 세션 → api/admin/_session.php (WOOLLIM_ADMIN 쿠키)
 *   - 회원 세션  → api/auth/_session.php  (WOOLLIM_USER  쿠키)  ← 다음 phase
 */

declare(strict_types=1);

// ─── 타임존 ────────────────────────────────────────────────────────
//   서버 OS(UTC) 무관 — 모든 PHP date(), strtotime() 등에 KST 적용.
//   db.php 가 require 되지 않는 엔드포인트(send-sms 등)도 동일 보장.
date_default_timezone_set('Asia/Seoul');

// ─── HTTP 응답 ────────────────────────────────────────────────────
function jsonHeaders(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    header('Pragma: no-cache');
}

function jsonBody(): array {
    $raw = file_get_contents('php://input');
    if (!is_string($raw) || $raw === '') return [];
    $d = json_decode($raw, true);
    return is_array($d) ? $d : [];
}

function jsonOut($data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function jsonFail(string $error, int $status = 400, array $extra = []): void {
    jsonOut(array_merge(['ok' => false, 'error' => $error], $extra), $status);
}

// ─── 입력 검증 ────────────────────────────────────────────────────

/**
 * 휴대폰 번호 자동 하이픈 포맷팅.
 *  '01012345678'  → '010-1234-5678'
 *  '0212345678'   → '02-1234-5678'  (서울)
 *  '0311234567'   → '031-123-4567'  (지역 7자리)
 *  '03112345678'  → '031-1234-5678' (지역 8자리)
 *  잘못된 입력 → 입력값 그대로 반환
 */
function formatPhone(string $raw): string {
    $d = preg_replace('/\D+/', '', $raw);
    if ($d === null || $d === '') return $raw;
    $len = strlen($d);

    // 휴대폰 010/011/016/017/018/019
    if (preg_match('/^01[016789]/', $d)) {
        if ($len === 10) return substr($d,0,3).'-'.substr($d,3,3).'-'.substr($d,6,4);
        if ($len === 11) return substr($d,0,3).'-'.substr($d,3,4).'-'.substr($d,7,4);
    }
    // 서울 02
    if (str_starts_with($d, '02')) {
        if ($len === 9)  return '02-'.substr($d,2,3).'-'.substr($d,5,4);
        if ($len === 10) return '02-'.substr($d,2,4).'-'.substr($d,6,4);
    }
    // 그 외 지역번호 (031, 032 …)
    if ($len === 10) return substr($d,0,3).'-'.substr($d,3,3).'-'.substr($d,6,4);
    if ($len === 11) return substr($d,0,3).'-'.substr($d,3,4).'-'.substr($d,7,4);

    return $raw; // 알 수 없는 패턴은 원본 유지
}

function normalizeEmail(string $email): string {
    return strtolower(trim($email));
}

/** 테스트 회원 번호 상한 — a1~a{N}(남성), b1~b{N}(여성). 범위를 바꿀 때는 이 값과 app/lib/testUsers.ts 만 고친다. */
const TEST_USER_MAX = 20;

/**
 * 테스트 회원 식별.
 *  패턴: a1@naver.com ~ a20@naver.com / b1@naver.com ~ b20@naver.com (번호 앞 0 은 인정하지 않음)
 *  → 프로필 핵심 5종 잠금 해제 (관리자 권한 부여 — 테스트 편의)
 *  → 모든 알림 문자 발송 제외 (isSmsExcludedAccount), 임시 비밀번호 문자 대상 제외
 *  클라이언트 동일 로직: app/lib/testUsers.ts
 */
function isTestUser(string $email): bool {
    $e = normalizeEmail($email);
    if (!preg_match('/^[ab]([1-9]\d*)@naver\.com$/', $e, $m)) return false;
    return (int)$m[1] <= TEST_USER_MAX;
}

/** 테스트 회원 이메일 전체 목록 — a1~a{N}, b1~b{N} 순서 */
function testUserEmails(): array {
    $out = [];
    foreach (['a', 'b'] as $p) {
        for ($i = 1; $i <= TEST_USER_MAX; $i++) $out[] = "{$p}{$i}@naver.com";
    }
    return $out;
}

/**
 * 알림 문자 발송 제외 대상 — 관리자 role, 관리자 도메인(@woollim.local), 테스트 회원.
 *  신청 접수·참가 확정·취소·프로필 안내 문자와 cron(D-1·2시간 전·프로필 24시간) 이 모두 이 규칙을 쓴다.
 */
function isSmsExcludedAccount(string $email, string $role): bool {
    if ($role === 'admin') return true;
    if (str_ends_with(normalizeEmail($email), '@woollim.local')) return true;
    return isTestUser($email);
}

// ─── 회원·참가자 표시 헬퍼 ─────────────────────────────────────────

/**
 * 한글 이름 → 성씨 + 마스킹.
 *  '홍길동'  → '홍**'
 *  '이재용'  → '이**'
 *  '김지'    → '김*'
 *  '남궁민'  → '남궁*'   (성씨 두 글자 화이트리스트)
 *  영문 입력 → 첫 글자 + 나머지 마스킹
 */
function maskName(string $name): string {
    $name = trim($name);
    if ($name === '') return '';

    $TWO_CHAR_SURNAMES = ['남궁','황보','선우','독고','서문','동방','사공','제갈','어금'];
    foreach ($TWO_CHAR_SURNAMES as $sn) {
        if (str_starts_with($name, $sn)) {
            $rest = mb_substr($name, mb_strlen($sn));
            return $sn . str_repeat('*', max(1, mb_strlen($rest)));
        }
    }
    $first = mb_substr($name, 0, 1);
    $rest  = mb_substr($name, 1);
    if ($rest === '') return $first . '*';
    return $first . str_repeat('*', mb_strlen($rest));
}

/**
 * 'YYYY-MM-DD' 또는 DateTime → 만 나이 → 연령대 라벨.
 *  ~24세 → '20대 초반'
 *  25~27 → '20대 중반'
 *  28~29 → '20대 후반'
 *  30~32 → '30대 초반'
 *  ...
 *  비유효 → ''
 */
function ageBand(string $birthDate): string {
    $age = calcAgeFromBirthDate($birthDate);
    if ($age <= 0) return '';

    $decade = intdiv($age, 10) * 10;
    $within = $age - $decade;
    $stage  = $within <= 4 ? '초반' : ($within <= 7 ? '중반' : '후반');
    return $decade . '대 ' . $stage;
}

function calcAgeFromBirthDate(string $birthDate): int {
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $birthDate, $m)) return 0;
    $by = (int)$m[1]; $bm = (int)$m[2]; $bd = (int)$m[3];
    $now = new DateTimeImmutable('today');
    $age = (int)$now->format('Y') - $by;
    if ((int)$now->format('n') < $bm
        || ((int)$now->format('n') === $bm && (int)$now->format('j') < $bd)) {
        $age--;
    }
    return max(0, $age);
}

// ─── 파일 락 헬퍼 (party_counts 등 atomic 읽기/쓰기) ───────────────

/**
 * 파일을 LOCK_EX 로 잠그고 callback($current) 의 반환값을 다시 씀.
 *  $callback 가 null 을 반환하면 쓰기 skip (읽기 전용 트랜잭션).
 */
function withFileLock(string $path, callable $callback) {
    $fp = fopen($path, 'c+');
    if (!$fp) throw new RuntimeException("cannot open $path");

    flock($fp, LOCK_EX);
    try {
        $raw = stream_get_contents($fp);
        $cur = $raw ? json_decode($raw, true) : [];
        if (!is_array($cur)) $cur = [];

        $next = $callback($cur);

        if ($next !== null) {
            ftruncate($fp, 0);
            rewind($fp);
            fwrite($fp, json_encode($next, JSON_UNESCAPED_UNICODE));
            fflush($fp);
        }
        return $next;
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

// ─── 성별별 참가비 ────────────────────────────────────────────────
//   priceMale / priceFemale 우선, 미설정 또는 0 이면 price 폴백.
//   클라이언트(priceForGender) 와 동일 규칙 — 결제 금액 검증 일치.
//   참가 항목(options)이 있는 솔로파티는 고른 항목의 남/여 가격. 항목이 없거나 잘못된 optionId 면 null
//   → 호출한 쪽에서 결제를 거절한다 (docs/specs/party-options-solo.md 6장).
//   그 밖의 파티는 성별 가격에 할인율(discountRate)을 적용한 금액 — 결제 금액의 할인은 이 함수 한 곳에서만 한다
//   (docs/specs/party-discount-rate.md). 참가 항목 가격에는 할인율을 쓰지 않는다.
function priceForGender(array $party, string $gender, ?string $optionId = null): ?int {
    if (partyHasOptions($party)) {
        $opt = partyOptionById($party, (string)$optionId);
        if ($opt === null) return null;
        return $gender === '남성' ? (int)$opt['priceMale'] : (int)$opt['priceFemale'];
    }
    $male   = (int)($party['priceMale']   ?? 0);
    $female = (int)($party['priceFemale'] ?? 0);
    if ($gender === '남성' && $male > 0)       $base = $male;
    elseif ($gender === '여성' && $female > 0) $base = $female;
    else                                       $base = (int)($party['price'] ?? 0);
    return discountedPrice($base, partyDiscountRate($party));
}

// ─── 파티 할인율 ──────────────────────────────────────────────────
//   parties.json 의 discountRate — 0~90 정수만 쓰고 그 밖의 값(없음 포함)은 0 (할인 없음).
//   공개 목록 API(parties.php)도 이 값을 내려 화면(app/lib/data.ts discountedPrice)이 같은 금액을 계산한다.
function partyDiscountRate(array $party): int {
    $v = $party['discountRate'] ?? 0;
    $r = is_int($v) ? $v : (is_string($v) && preg_match('/^\d{1,2}$/', $v) ? (int)$v : 0);
    return ($r >= 0 && $r <= 90) ? $r : 0;
}

// 할인가 — 천원 미만 내림 (69,000원 20% → 55,000원). 할인율이 1~90 정수가 아니면 가격 그대로.
//   화면 app/lib/data.ts discountedPrice 와 같은 규칙.
function discountedPrice(int $price, $rate): int {
    if (!is_int($rate) || $rate < 1 || $rate > 90) return $price;
    return intdiv($price * (100 - $rate), 100000) * 1000;
}

// ─── 파티별 성별 정원 ──────────────────────────────────────────────
// 결제 마감 기준 — parties.json 의 maleStock / femaleStock. 값이 없거나 0 이하면 12.
//   사용처: payments/pending.php · vbank-submit.php (결제창 열기 전 사전 검사),
//           payments/success.php (토스 승인 뒤 atomic 검사), admin/bookings.php (confirm_vbank).
function partyStockLimit(array $party, string $genderKey): int {
    $stock = (int)($party[$genderKey === 'male' ? 'maleStock' : 'femaleStock'] ?? 0);
    return $stock > 0 ? $stock : 12;
}

// ─── 파티 남은 자리 (남/여) — 메인 파티 카드의 마감 판정(app/lib/data.ts partyStockStatus)과 같은 규칙 ───
//   $countsRow = 참가확정 인원(readConfirmedCounts)의 그 파티 값 { male, female, sessions?: { <sid>: { male, female } } }
//   - 일반 파티: 정원 - 신청 인원
//   - 참가 구성 솔로파티: 항목마다 포함 회차 중 가장 적은 남은 자리, 그중 가장 큰 값(마감되지 않은 항목 기준)
//   사용처: api/_hero.php (메인 히어로 모집중·마감임박 판정)
function partyRemainingSeats(array $party, array $countsRow): array {
    if (partyHasOptions($party)) {
        $sess = [];
        foreach ((array)$party['sessions'] as $s) {
            if (!is_array($s)) continue;
            $sid = (string)($s['id'] ?? '');
            $sess[$sid] = [
                'male'   => max(0, sessionStockLimit($s, 'male')   - (int)($countsRow['sessions'][$sid]['male']   ?? 0)),
                'female' => max(0, sessionStockLimit($s, 'female') - (int)($countsRow['sessions'][$sid]['female'] ?? 0)),
            ];
        }
        $left = ['male' => 0, 'female' => 0];
        foreach ((array)$party['options'] as $o) {
            $ids = is_array($o) ? array_map('strval', (array)($o['sessionIds'] ?? [])) : [];
            if (!$ids) continue;
            foreach (['male', 'female'] as $g) {
                $min = PHP_INT_MAX;
                foreach ($ids as $id) $min = min($min, $sess[$id][$g] ?? 0); // 사라진 회차 = 마감
                $left[$g] = max($left[$g], $min);
            }
        }
        return $left;
    }
    return [
        'male'   => max(0, partyStockLimit($party, 'male')   - (int)($countsRow['male']   ?? 0)),
        'female' => max(0, partyStockLimit($party, 'female') - (int)($countsRow['female'] ?? 0)),
    ];
}

// 결제 전 사전 검사 — 참가확정 인원 + 1 이 상한을 넘는 partyId 목록. (잠금 없는 읽기: 최종 판정은 success.php / confirm_vbank)
function partiesOverStock(array $partyIds, array $partyMap, string $genderKey): array {
    $counts = readConfirmedCounts();
    $over = [];
    foreach ($partyIds as $pid) {
        $cur = (int)($counts[$pid][$genderKey] ?? 0);
        if ($cur + 1 > partyStockLimit($partyMap[$pid] ?? [], $genderKey)) $over[] = $pid;
    }
    return $over;
}

// ─── 모집 마감 판정 (docs/specs/party-recruit-close-cancel.md 2장) ─────────────
// 화면 app/lib/data.ts partyRecruitState 와 같은 규칙 (AGENTS.md 6장). 모든 시각은 한국 시간.
//   parties.json 파티 항목: recruitMode "auto"(없으면)|"closed"|"open", recruitModeBy·recruitModeAt,
//   cancelledAt·cancelledBy·cancelReason (cancelledAt 이 있으면 취소된 파티)
const RECRUIT_CLOSE_BEFORE_MIN = 30;   // 자동 마감 — 시작 몇 분 전 (화면 RECRUIT_CLOSE_BEFORE_MIN 과 같은 값)
// 모집 상태·파티 취소 정보 — 전용 동작(admin/parties.php recruit·cancel_party)으로만 바뀌고, 파티 수정 저장으로는 바뀌지 않는다
const PARTY_RECRUIT_CANCEL_FIELDS = ['recruitMode', 'recruitModeBy', 'recruitModeAt', 'cancelledAt', 'cancelledBy', 'cancelReason', 'cancelSms'];

/** "YYYY-MM-DD" + "HH:MM" → 그 한국 시각의 타임스탬프. 형식이 맞지 않으면 null */
function kstTimestamp(string $date, string $hhmm): ?int {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return null;
    if (!preg_match('/^(\d{1,2}):(\d{2})$/', trim($hhmm), $m)) return null;
    $dt = DateTimeImmutable::createFromFormat('!Y-m-d H:i', sprintf('%s %02d:%s', $date, (int)$m[1], $m[2]), new DateTimeZone('Asia/Seoul'));
    return $dt ? $dt->getTimestamp() : null;
}

/** 파티 시작 = calendarDate + dateString 의 HH:MM (없으면 그날 23:59:59). 날짜가 없으면 0 */
function partyStartTs(array $party): int {
    $cd = (string)($party['calendarDate'] ?? '');
    if (preg_match('/(\d{1,2}):(\d{2})/', (string)($party['dateString'] ?? ''), $m)) {
        $ts = kstTimestamp($cd, $m[1] . ':' . $m[2]);
        if ($ts !== null) return $ts;
    }
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $cd)) return 0;
    $dt = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $cd . ' 23:59:59', new DateTimeZone('Asia/Seoul'));
    return $dt ? $dt->getTimestamp() : 0;
}

function normalizeRecruitMode($v): string {
    return $v === 'closed' || $v === 'open' ? $v : 'auto';
}

function partyIsCancelled(array $party): bool {
    return !empty($party['cancelledAt']);
}

/** 항목 하나의 판정 — 2(시작 지남)·3(관리자 마감)·4(마감 해제)·5(30분 전) */
function recruitJudgeItem(int $startTs, string $mode, int $now): array {
    $closeTs = $startTs - RECRUIT_CLOSE_BEFORE_MIN * 60;
    $state = $now >= $startTs ? 'ended'
        : ($mode === 'closed' ? 'closed_admin'
        : ($mode === 'open' ? 'open_forced'
        : ($now >= $closeTs ? 'closed_auto' : 'open')));
    return ['state' => $state, 'closed' => !in_array($state, ['open', 'open_forced'], true), 'startTs' => $startTs, 'closeTs' => $closeTs];
}

/**
 * 파티 모집 상태 (명세 2-3, 위에서부터 먼저 맞는 것)
 *   cancelled → ended → closed_admin → open_forced → closed_auto → full → open
 *  - 참가 구성 솔로파티: 항목마다 "포함 회차 중 가장 이른 회차 시작"으로 판정, 모든 항목이 마감이면 파티 전체가 마감
 *  - $countsRow(참가확정 인원의 그 파티 값)를 주면 정원 마감(full)도 본다 — 마감 해제를 해도 자리가 없으면 마감.
 *    결제 서버는 정원을 기존 검사(partiesOverStock 등)로 따로 보므로 $countsRow 없이 부른다.
 * 반환: ['state','closed','startTs','closeTs','options' => [optionId => 같은 모양], 'sessions' => [[id,name,startTs,closeTs]...]]
 */
function partyRecruitState(array $party, int $now, ?array $countsRow = null): array {
    $mode = normalizeRecruitMode($party['recruitMode'] ?? null);
    $partyStart = partyStartTs($party);
    $hasOptions = partyHasOptions($party);
    $sessions = [];
    if ($hasOptions) {
        foreach ((array)$party['sessions'] as $s) {
            if (!is_array($s)) continue;
            $ts = kstTimestamp((string)($party['calendarDate'] ?? ''), (string)($s['startTime'] ?? ''));
            if ($ts === null) continue;
            $sessions[] = ['id' => (string)($s['id'] ?? ''), 'name' => (string)($s['name'] ?? ''), 'startTs' => $ts, 'closeTs' => $ts - RECRUIT_CLOSE_BEFORE_MIN * 60];
        }
    }
    if (partyIsCancelled($party)) {
        $base = ['state' => 'cancelled', 'closed' => true, 'startTs' => $partyStart, 'closeTs' => $partyStart - RECRUIT_CLOSE_BEFORE_MIN * 60];
        $opts = [];
        if ($hasOptions) foreach ((array)$party['options'] as $o) if (is_array($o)) $opts[(string)($o['id'] ?? '')] = $base;
        return $base + ['options' => $opts, 'sessions' => $sessions];
    }
    $full = false;
    if ($countsRow !== null) {
        $left = partyRemainingSeats($party, $countsRow);
        $full = $left['male'] <= 0 && $left['female'] <= 0;
    }
    if (!$hasOptions) {
        $r = recruitJudgeItem($partyStart, $mode, $now);
        if (!$r['closed'] && $full) $r = ['state' => 'full', 'closed' => true] + $r;
        return $r + ['options' => [], 'sessions' => $sessions];
    }
    $startById = [];
    foreach ($sessions as $s) $startById[$s['id']] = $s['startTs'];
    $opts = [];
    foreach ((array)$party['options'] as $o) {
        if (!is_array($o)) continue;
        $starts = [];
        foreach ((array)($o['sessionIds'] ?? []) as $sid) {
            if (isset($startById[(string)$sid])) $starts[] = $startById[(string)$sid];
        }
        $opts[(string)($o['id'] ?? '')] = recruitJudgeItem($starts ? min($starts) : $partyStart, $mode, $now);
    }
    if (!$opts) return recruitJudgeItem($partyStart, $mode, $now) + ['options' => [], 'sessions' => $sessions];
    // 파티 대표 시각 — 아직 신청할 수 있는 항목 중 가장 늦게 마감되는 것(없으면 전체 중 가장 늦은 것)
    $pick = function (array $list): array {
        $best = null;
        foreach ($list as $i) if ($best === null || $i['closeTs'] > $best['closeTs']) $best = $i;
        return $best;
    };
    $openItems = array_filter($opts, fn($i) => !$i['closed']);
    if ($openItems) {
        $rep = $pick($openItems);
        $state = $full ? 'full' : ($mode === 'open' ? 'open_forced' : 'open');
        return ['state' => $state, 'closed' => $full] + $rep + ['options' => $opts, 'sessions' => $sessions];
    }
    $allEnded = !array_filter($opts, fn($i) => $i['state'] !== 'ended');
    $state = $allEnded ? 'ended' : ($mode === 'closed' ? 'closed_admin' : 'closed_auto');
    return ['state' => $state, 'closed' => true] + $pick($opts) + ['options' => $opts, 'sessions' => $sessions];
}

/**
 * 결제 서버 검사 (명세 4장) — 이 파티(참가 구성은 고른 항목)가 지금 신청을 받지 않으면 true.
 * 취소·모집종료·관리자 마감·30분 전 자동 마감. 정원은 결제 서버의 기존 검사가 따로 본다.
 */
function partyRecruitClosedFor(array $party, string $optionId, int $now): bool {
    $r = partyRecruitState($party, $now);
    if ($optionId !== '' && isset($r['options'][$optionId])) return (bool)$r['options'][$optionId]['closed'];
    return (bool)$r['closed'];
}

/**
 * 결제 요청(pending.php · vbank-submit.php)의 파티 중 신청을 받지 않는 파티 제목 목록 — 비어 있지 않으면 409 RECRUIT_CLOSED.
 *   $optionIdsIn: 요청의 optionIds (partyId => optionId). 없는 파티는 건너뛴다(결제 서버의 기존 404 처리).
 */
function recruitClosedTitles(array $partyIds, array $partyMap, array $optionIdsIn, int $now): array {
    $titles = [];
    foreach ($partyIds as $pid) {
        if (!isset($partyMap[$pid]) || !is_array($partyMap[$pid])) continue;
        $oid = $optionIdsIn[$pid] ?? '';
        if (partyRecruitClosedFor($partyMap[$pid], is_scalar($oid) ? (string)$oid : '', $now)) {
            $titles[] = (string)($partyMap[$pid]['title'] ?? "파티 #$pid");
        }
    }
    return $titles;
}

/**
 * 장바구니에 지금 신청할 수 있는 회차가 하나라도 있는지 — 사진 승인 문자 문구를 고를 때 쓴다 (결제 가능 여부는 결제 서버가 다시 판단).
 *  이미 신청한 파티, 모집 마감·취소, 고른 참가 항목이 없거나 바뀐 줄, 내 성별 정원이 찬 줄은 뺀다.
 */
function cartHasOpenParty(string $email, string $gender, int $now): bool {
    $read = function (string $file): array {
        $d = is_file($file) ? json_decode((string)file_get_contents($file), true) : null;
        return is_array($d) ? $d : [];
    };
    $dir = dataDir();
    $key = md5(normalizeEmail($email));
    $cart = $read("$dir/cart_$key.json");
    if (!$cart) return false;
    $partyMap = [];
    foreach ($read("$dir/parties.json") as $p) if (is_array($p) && isset($p['id'])) $partyMap[(string)$p['id']] = $p;
    $booked = [];
    foreach ($read("$dir/bookings_$key.json") as $b) {
        if (is_array($b) && (string)($b['status'] ?? '') !== 'cancelled') $booked[(string)($b['partyId'] ?? '')] = true;
    }
    $genderKey = $gender === '남성' ? 'male' : 'female';
    $counts = readConfirmedCounts();
    foreach ($cart as $line) {
        $pid = is_array($line) ? (string)($line['partyId'] ?? '') : '';
        if (!isset($partyMap[$pid]) || isset($booked[$pid])) continue;
        $party = $partyMap[$pid];
        $oid = (string)($line['optionId'] ?? '');
        if (partyRecruitClosedFor($party, $oid, $now)) continue;
        if (partyHasOptions($party)) {
            $option = partyOptionById($party, $oid);
            if ($option === null || optionSessionsOverStock($party, $option, (array)($counts[$pid] ?? []), $genderKey)) continue;
        } elseif (partiesOverStock([$pid], $partyMap, $genderKey)) continue;
        return true;
    }
    return false;
}

/** 모집 마감 거절 응답 (명세 4장) — 409 { ok:false, code:"RECRUIT_CLOSED", error } */
function failRecruitClosed(array $titles): void {
    jsonFail('모집이 마감된 파티가 있습니다: ' . implode(', ', array_unique($titles)), 409, ['code' => 'RECRUIT_CLOSED']);
}

// ─── 참가 구성 (회차 sessions · 참가 항목 options) — 솔로파티 전용 ─────────────
// 명세: docs/specs/party-options-solo.md. options 가 없는 파티는 지금과 똑같이 동작한다.
//   회차   : { id:"s1", name, startTime:"HH:MM", maleStock, femaleStock }  1~5개, 시작 시각 순서
//   항목   : { id:"o1", name, sessionIds:[...], priceMale, priceFemale }   1~6개
//   인원   : party_counts.json[파티]['sessions'][회차id]['male'|'female'] — 항목에 포함된 회차마다 +1
//   예약   : optionId · optionName · sessionIds · sessionTimes 를 결제 시점 사본으로 저장
const PARTY_SESSIONS_MAX = 5;
const PARTY_OPTIONS_MAX  = 6;
const PARTY_OPTION_NAME_MAX = 20;
const PARTY_SESSION_STOCK_MAX = 100;
const PARTY_OPTION_PRICE_MAX = 10000000;

function partyHasOptions(array $party): bool {
    return partyTypeOf($party) === 'solo'
        && !empty($party['options']) && is_array($party['options'])
        && !empty($party['sessions']) && is_array($party['sessions']);
}

function partyOptionById(array $party, string $optionId): ?array {
    if ($optionId === '' || !partyHasOptions($party)) return null;
    foreach ($party['options'] as $o) {
        if (is_array($o) && (string)($o['id'] ?? '') === $optionId) return $o;
    }
    return null;
}

function partySessionById(array $party, string $sessionId): ?array {
    foreach ((array)($party['sessions'] ?? []) as $s) {
        if (is_array($s) && (string)($s['id'] ?? '') === $sessionId) return $s;
    }
    return null;
}

/** 항목에 포함된 회차를 시작 시각 순서로 (파티 sessions 순서 = 시작 시각 순서) */
function partyOptionSessions(array $party, array $option): array {
    $ids = array_map('strval', (array)($option['sessionIds'] ?? []));
    $out = [];
    foreach ((array)($party['sessions'] ?? []) as $s) {
        if (is_array($s) && in_array((string)($s['id'] ?? ''), $ids, true)) $out[] = $s;
    }
    return $out;
}

/** 예약에 남길 결제 시점 사본 — optionId · optionName · sessionIds · sessionTimes */
function bookingOptionSnapshot(array $party, array $option): array {
    $sessions = partyOptionSessions($party, $option);
    return [
        'optionId'     => (string)$option['id'],
        'optionName'   => (string)$option['name'],
        'sessionIds'   => array_map(fn($s) => (string)$s['id'], $sessions),
        'sessionTimes' => array_map(fn($s) => (string)$s['startTime'], $sessions),
    ];
}

/**
 * 예약의 회차 시작 시각 목록 ("HH:MM", 이른 순) — 명세 5-3.
 * 예약의 sessionIds 로 파티의 **현재** 회차를 찾아 그 시각을 쓰고, 못 찾을 때만 예약 사본(sessionTimes)을 쓴다.
 * (관리자가 신청자가 있는 회차 시각을 바꾸면 안내 문자·2시간 전 안내·마이페이지가 바뀐 시각을 따른다)
 * 항목 예약이 아니면 [].
 */
function bookingSessionTimes(array $booking, ?array $party = null): array {
    $sids  = array_values(array_map('strval', (array)($booking['sessionIds'] ?? [])));
    $saved = array_values(array_map('strval', (array)($booking['sessionTimes'] ?? [])));
    $times = [];
    foreach ($sids as $i => $sid) {
        $s = $party !== null ? partySessionById($party, $sid) : null;
        $t = $s !== null ? (string)($s['startTime'] ?? '') : (string)($saved[$i] ?? '');
        if ($t !== '') $times[] = $t;
    }
    if (!$sids) $times = $saved;   // 예전 형식 방어 — sessionIds 없이 시각만 있는 경우
    sort($times, SORT_STRING);
    return $times;
}

/** 예약의 처음 참석 회차 시작 시각 ("HH:MM") — 항목 예약이 아니면 '' (bookingSessionTimes 규칙) */
function bookingFirstSessionTime(array $booking, ?array $party = null): string {
    $times = bookingSessionTimes($booking, $party);
    return $times[0] ?? '';
}

/** 회차 정원 (1 이상, 없으면 0 → 항상 마감으로 본다) */
function sessionStockLimit(array $session, string $genderKey): int {
    return max(0, (int)($session[$genderKey === 'male' ? 'maleStock' : 'femaleStock'] ?? 0));
}

/**
 * 항목에 포함된 회차 중 "현재 인원 + $add" 가 정원을 넘는 회차 id 목록.
 * $countsRow = party_counts.json 의 그 파티 항목. 회차가 파티에서 사라졌으면 마감으로 본다.
 */
function optionSessionsOverStock(array $party, array $option, array $countsRow, string $genderKey, int $add = 1): array {
    $over = [];
    foreach (array_map('strval', (array)($option['sessionIds'] ?? [])) as $sid) {
        $s = partySessionById($party, $sid);
        $cur = (int)($countsRow['sessions'][$sid][$genderKey] ?? 0);
        if ($s === null || $cur + $add > sessionStockLimit($s, $genderKey)) $over[] = $sid;
    }
    return $over;
}

/**
 * 인원 증감 — 파티 신청 인원(male/female)과 회차별 인원을 함께. 0 미만으로 내려가지 않는다.
 * 파일 잠금은 호출한 쪽에서 잡는다 (success.php · admin/bookings.php 의 flock 블록 안에서 호출).
 */
function countsAdjust(array &$counts, string $partyId, string $genderKey, array $sessionIds, int $delta): void {
    if (!isset($counts[$partyId]) || !is_array($counts[$partyId])) $counts[$partyId] = ['male' => 0, 'female' => 0];
    $row = &$counts[$partyId];
    foreach (['male', 'female'] as $g) $row[$g] = (int)($row[$g] ?? 0);
    $row[$genderKey] = max(0, $row[$genderKey] + $delta);
    foreach (array_map('strval', $sessionIds) as $sid) {
        if ($sid === '') continue;
        if (!isset($row['sessions'][$sid]) || !is_array($row['sessions'][$sid])) $row['sessions'][$sid] = ['male' => 0, 'female' => 0];
        $cur = (int)($row['sessions'][$sid][$genderKey] ?? 0);
        $row['sessions'][$sid][$genderKey] = max(0, $cur + $delta);
    }
    unset($row);
}

// ─── 참가확정 인원 — 정원·마감·남은 자리·화면 인원 표시의 기준 ─────────────────
// 관리자가 [참가확정]을 누른 예약만 자리를 차지한다. 결제만 끝난 예약(결제완료(프로필 대기)·확정 대기 중)과
// 무통장 입금 확인 중 예약은 세지 않으므로, 확정 전 결제자가 많아도 확정 인원이 정원 미만이면 추가 결제를 받는다.
//   파일: party_confirmed_counts.json — 형식은 party_counts.json 과 같다 { <partyId>: { male, female, sessions?: { <sid>: { male, female } } } }
//   party_counts.json(결제·입금 확인 인원)은 예전처럼 기록만 하고 정원 판단·공개 인원 표시에는 쓰지 않는다.
//   +1: admin/bookings.php approve (정원 검사 후) / -1: admin/bookings.php cancel·cancel_full_refund, admin/test-users.php 삭제
//   파일이 없거나 깨졌으면(처음 배포 뒤 등) 예약 파일로 다시 센다 — rebuildConfirmedCounts().

function confirmedCountsPath(): string {
    return dataDir() . '/party_confirmed_counts.json';
}

/**
 * 자리를 차지하는 예약인지.
 *  - 참가확정(confirmed)·모임종료(completed): 차지
 *  - 취소요청(cancel_requested)·환불완료(refund_completed): 관리자 [취소] 전까지 취소요청 직전 상태를 따른다
 *    (인원은 관리자 [취소] 때만 줄어드는 기존 운영 규칙). 직전 상태는 cancel-request.php 가 seatHeld 로 남긴다.
 *    seatHeld 가 없는 예전 취소요청은 예전 결제 인원 규칙(무통장 입금 확인 전만 제외)으로 본다.
 *  - 그 밖(결제완료·확정 대기 중·입금 확인 중·취소): 차지하지 않음
 */
function bookingHoldsSeat(array $b): bool {
    $st = (string)($b['status'] ?? '');
    if ($st === 'confirmed' || $st === 'completed') return true;
    if ($st === 'cancel_requested' || $st === 'refund_completed') {
        if (array_key_exists('seatHeld', $b)) return (bool)$b['seatHeld'];
        return !(($b['paymentMethod'] ?? '') === 'vbank' && empty($b['vbankPaidAt']));
    }
    return false;
}

/** 무통장 예약인데 관리자 [결제확인] 기록(vbankPaidAt)이 없는지 — 취소 요청 안내 문구용. 이미 입금했을 수도 있어 금액은 바꾸지 않는다 */
function bookingDepositUnconfirmed(array $b): bool {
    return (string)($b['paymentMethod'] ?? '') === 'vbank' && empty($b['vbankPaidAt']);
}

/** 예약 파일 전체로 참가확정 인원을 다시 센다 — bookingHoldsSeat 인 예약만, 참가 구성 예약은 저장된 회차마다 */
function rebuildConfirmedCounts(): array {
    $counts = [];
    foreach (glob(dataDir() . '/bookings_*.json') ?: [] as $f) {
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

/**
 * 참가확정 인원 파일을 잠근 채 $fn(array &$counts, bool $rebuilt): bool 을 실행한다. true 를 돌려주면 저장한다.
 * 파일이 없거나 비어 있거나 깨졌으면 예약 파일로 다시 센 값을 넘긴다($rebuilt = true, 이때는 항상 저장).
 *   $rebuilt 이면 지금 예약 파일 상태가 이미 반영돼 있다 — 예약을 먼저 바꾼 뒤 부르는 쪽(취소)은 증감하지 않는다.
 * 반환: $fn 실행 뒤의 인원. 파일을 열 수 없으면 RuntimeException.
 */
function withConfirmedCounts(callable $fn): array {
    $fp = @fopen(confirmedCountsPath(), 'c+');
    if (!$fp) throw new RuntimeException('cannot open party_confirmed_counts.json');
    flock($fp, LOCK_EX);
    try {
        $raw = (string)stream_get_contents($fp);
        $counts = trim($raw) !== '' ? json_decode($raw, true) : null;
        $rebuilt = !is_array($counts);
        if ($rebuilt) $counts = rebuildConfirmedCounts();
        $changed = (bool)$fn($counts, $rebuilt);
        if ($rebuilt || $changed) {
            ftruncate($fp, 0); rewind($fp);
            fwrite($fp, json_encode($counts, JSON_FORCE_OBJECT));
            fflush($fp);
        }
        return $counts;
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

/** 참가확정 인원 읽기 — 잠그지 않고 읽고, 파일이 없거나 깨졌을 때만 잠가서 다시 센다. 그래도 못 읽으면 빈 배열 */
function readConfirmedCounts(): array {
    $raw = @file_get_contents(confirmedCountsPath());
    if (is_string($raw) && trim($raw) !== '') {
        $c = json_decode($raw, true);
        if (is_array($c)) return $c;
    }
    try {
        return withConfirmedCounts(fn(array &$c, bool $rebuilt): bool => false);
    } catch (Throwable $e) {
        error_log('[confirmed counts] ' . $e->getMessage());
        return [];
    }
}

/**
 * 결제 전 항목 확인 — 성공 시 ['option'=>..., 'price'=>int], 실패 시 회원에게 보여줄 문구(string).
 * 항목이 없는 파티는 ['option'=>null, 'price'=>기존 성별 가격].
 */
function resolvePartyOption(array $party, string $gender, string $optionId) {
    if (!partyHasOptions($party)) return ['option' => null, 'price' => (int)priceForGender($party, $gender)];
    $title = (string)($party['title'] ?? '파티');
    if ($optionId === '') return "참가 항목을 선택해주세요. ($title)";
    $opt = partyOptionById($party, $optionId);
    if ($opt === null) return "선택한 참가 항목을 찾을 수 없습니다. 다시 선택해주세요. ($title)";
    return ['option' => $opt, 'price' => (int)priceForGender($party, $gender, $optionId)];
}

/**
 * 파티별 신청자 집계 — 취소되지 않은 예약 기준 (입금 대기 무통장 포함).
 * 반환: [partyId => ['total'=>n, 'options'=>[oid=>n], 'sessions'=>[sid=>['male'=>n,'female'=>n]]]]
 * $partyIds 가 비어 있으면 모든 파티. 관리자 저장 검사(6-1)와 관리자 화면 표시에 쓴다.
 */
function partyApplicantStats(array $partyIds = []): array {
    $want = array_flip(array_map('strval', $partyIds));
    $stats = [];
    foreach (glob(dataDir() . '/bookings_*.json') ?: [] as $f) {
        $list = json_decode((string)@file_get_contents($f), true);
        if (!is_array($list)) continue;
        foreach ($list as $b) {
            if (!is_array($b) || (string)($b['status'] ?? '') === 'cancelled') continue;
            $pid = (string)($b['partyId'] ?? '');
            if ($pid === '' || ($want && !isset($want[$pid]))) continue;
            $st = &$stats[$pid];
            if ($st === null) $st = ['total' => 0, 'options' => [], 'sessions' => []];
            $st['total']++;
            $oid = (string)($b['optionId'] ?? '');
            if ($oid !== '') $st['options'][$oid] = ($st['options'][$oid] ?? 0) + 1;
            $g = (string)($b['gender'] ?? '') === '남성' ? 'male' : 'female';
            foreach (array_map('strval', (array)($b['sessionIds'] ?? [])) as $sid) {
                if (!isset($st['sessions'][$sid])) $st['sessions'][$sid] = ['male' => 0, 'female' => 0];
                $st['sessions'][$sid][$g]++;
            }
            unset($st);
        }
    }
    return $stats;
}

/** "일시" 글자 속 시각을 첫 회차 시작 시각으로 (시각이 없으면 뒤에 붙인다) */
function dateStringWithTime(string $dateString, string $time): string {
    $dateString = trim($dateString);
    if (preg_match('/\d{1,2}:\d{2}/', $dateString)) return (string)preg_replace('/\d{1,2}:\d{2}/', $time, $dateString, 1);
    return $dateString === '' ? $time : "$dateString $time";
}

/**
 * 관리자 저장 — 회차·항목 검사·정리 (6-1). 규칙을 어기면 RuntimeException(회원·관리자에게 보여줄 문구).
 *  - $in   : 요청의 party (sessions / options 키를 본다. 새 회차·항목은 임시 id 를 써도 되고, 서버가 새 id 를 붙인다)
 *  - $prev : 저장되어 있던 파티 (create 면 null)
 *  - $clean: sanitizeParty 결과 — 여기에 sessions/options/대표 가격·정원/일시를 반영해 돌려준다
 * 요청에 sessions·options 키가 모두 없으면 기존 값을 그대로 둔다. 매칭파티면 회차·항목을 지운다.
 * 신청자가 있는 회차·항목을 지우거나(단일 가격·매칭파티 전환 포함), 항목의 포함 회차를 바꾸거나,
 * 회차 정원을 참가확정 인원보다 적게 바꾸면 거절한다.
 */
function sanitizePartyOptions(array $in, ?array $prev, array $clean): array {
    $prevSessions = is_array($prev['sessions'] ?? null) ? $prev['sessions'] : [];
    $prevOptions  = is_array($prev['options']  ?? null) ? $prev['options']  : [];
    $hasKeys = array_key_exists('sessions', $in) || array_key_exists('options', $in);
    $clean['sessionSeq'] = (int)($prev['sessionSeq'] ?? 0);
    $clean['optionSeq']  = (int)($prev['optionSeq']  ?? 0);

    $isSolo = ($clean['partyType'] ?? 'matching') === 'solo';
    if ($isSolo && array_key_exists('sessions', $in) !== array_key_exists('options', $in)) {
        throw new RuntimeException('회차와 참가 항목을 함께 보내야 합니다.');
    }
    $wantOptions = $isSolo && $hasKeys && is_array($in['options'] ?? null) && count($in['options']) > 0;
    if ($isSolo && !$hasKeys) {
        // 요청에 없으면 기존 구성을 그대로 둔다
        if ($prevOptions) { $clean['sessions'] = $prevSessions; $clean['options'] = $prevOptions; }
        return $prevOptions ? syncOptionSummary($clean) : dropZeroOptionSeq($clean);
    }

    $stats = null;
    $seatSessions = [];   // 회차별 참가확정 인원 — 정원 축소 검사용
    if ($prev !== null && $prevOptions) {
        $stats = partyApplicantStats([(string)$prev['id']])[(string)$prev['id']] ?? ['total' => 0, 'options' => [], 'sessions' => []];
        $seatRow = readConfirmedCounts()[(string)$prev['id']] ?? null;
        if (is_array($seatRow) && is_array($seatRow['sessions'] ?? null)) $seatSessions = $seatRow['sessions'];
    }

    if (!$wantOptions) {
        // 참가 구성을 지운다 (단일 가격 또는 매칭파티) — 신청자가 있는 항목이 있으면 거절
        if ($stats && array_sum($stats['options']) > 0) {
            throw new RuntimeException('신청자가 있는 참가 구성은 지울 수 없습니다. (신청자 ' . array_sum($stats['options']) . '명)');
        }
        return dropZeroOptionSeq($clean);
    }

    $sessIn = is_array($in['sessions'] ?? null) ? array_values($in['sessions']) : [];
    $optIn  = array_values($in['options']);
    if (count($sessIn) < 1 || count($sessIn) > PARTY_SESSIONS_MAX) throw new RuntimeException('회차는 1~' . PARTY_SESSIONS_MAX . '개까지 등록할 수 있습니다.');
    if (count($optIn) < 1 || count($optIn) > PARTY_OPTIONS_MAX)    throw new RuntimeException('참가 항목은 1~' . PARTY_OPTIONS_MAX . '개까지 등록할 수 있습니다.');

    $prevSessIds = array_map(fn($s) => (string)($s['id'] ?? ''), $prevSessions);
    $prevOptById = [];
    foreach ($prevOptions as $o) if (is_array($o)) $prevOptById[(string)($o['id'] ?? '')] = $o;

    // 회차
    $idMap = []; $sessions = []; $names = [];
    foreach ($sessIn as $i => $s) {
        if (!is_array($s)) throw new RuntimeException('회차 정보가 올바르지 않습니다.');
        $n = $i + 1;
        $name = trim(preg_replace('/[\x00-\x1F\x7F]/u', '', (string)($s['name'] ?? '')));
        if ($name === '') throw new RuntimeException("회차 {$n}의 이름을 입력해주세요.");
        if (mb_strlen($name) > PARTY_OPTION_NAME_MAX) throw new RuntimeException("회차 이름은 " . PARTY_OPTION_NAME_MAX . "자 이하로 입력해주세요. ({$name})");
        if (isset($names[$name])) throw new RuntimeException("회차 이름이 겹칩니다: {$name}");
        $names[$name] = true;
        $time = trim((string)($s['startTime'] ?? ''));
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time)) throw new RuntimeException("{$name}의 시작 시각을 HH:MM 형식(예: 19:00)으로 입력해주세요.");
        $ms = $s['maleStock'] ?? null; $fs = $s['femaleStock'] ?? null;
        foreach ([['남', $ms], ['여', $fs]] as [$g, $v]) {
            if (!is_numeric($v) || (int)$v != $v || (int)$v < 1 || (int)$v > PARTY_SESSION_STOCK_MAX) {
                throw new RuntimeException("{$name}의 {$g} 정원은 1~" . PARTY_SESSION_STOCK_MAX . "명으로 입력해주세요.");
            }
        }
        $key = (string)($s['id'] ?? '');
        if ($key !== '' && in_array($key, $prevSessIds, true) && !isset($idMap[$key])) {
            $id = $key;
        } else {
            $clean['sessionSeq']++;
            $id = 's' . $clean['sessionSeq'];
            while (in_array($id, $prevSessIds, true)) { $clean['sessionSeq']++; $id = 's' . $clean['sessionSeq']; }
        }
        if ($key !== '') $idMap[$key] = $id;
        $sessions[] = ['id' => $id, 'name' => $name, 'startTime' => $time, 'maleStock' => (int)$ms, 'femaleStock' => (int)$fs];
    }
    usort($sessions, fn($a, $b) => strcmp($a['startTime'], $b['startTime']));
    $finalSessIds = array_map(fn($s) => $s['id'], $sessions);

    // 항목
    $options = []; $names = []; $usedOptIds = [];
    $prevOptIds = array_keys($prevOptById);
    foreach ($optIn as $i => $o) {
        if (!is_array($o)) throw new RuntimeException('참가 항목 정보가 올바르지 않습니다.');
        $n = $i + 1;
        $name = trim(preg_replace('/[\x00-\x1F\x7F]/u', '', (string)($o['name'] ?? '')));
        if ($name === '') throw new RuntimeException("참가 항목 {$n}의 이름을 입력해주세요.");
        if (mb_strlen($name) > PARTY_OPTION_NAME_MAX) throw new RuntimeException("참가 항목 이름은 " . PARTY_OPTION_NAME_MAX . "자 이하로 입력해주세요. ({$name})");
        if (isset($names[$name])) throw new RuntimeException("참가 항목 이름이 겹칩니다: {$name}");
        $names[$name] = true;
        $sids = [];
        foreach ((array)($o['sessionIds'] ?? []) as $k) {
            $k = (string)$k;
            $mapped = $idMap[$k] ?? null;
            if ($mapped === null) throw new RuntimeException("{$name}에 없는 회차가 포함되어 있습니다.");
            if (!in_array($mapped, $sids, true)) $sids[] = $mapped;
        }
        if (!$sids) throw new RuntimeException("{$name}에 포함할 회차를 1개 이상 선택해주세요.");
        usort($sids, fn($a, $b) => array_search($a, $finalSessIds, true) <=> array_search($b, $finalSessIds, true));
        $pm = $o['priceMale'] ?? null; $pf = $o['priceFemale'] ?? null;
        foreach ([['남', $pm], ['여', $pf]] as [$g, $v]) {
            if (!is_numeric($v) || (int)$v != $v || (int)$v < 1 || (int)$v > PARTY_OPTION_PRICE_MAX) {
                throw new RuntimeException("{$name}의 {$g} 가격은 1원 이상으로 입력해주세요.");
            }
        }
        $key = (string)($o['id'] ?? '');
        if ($key !== '' && isset($prevOptById[$key]) && !isset($usedOptIds[$key])) {
            $id = $key;
        } else {
            $clean['optionSeq']++;
            $id = 'o' . $clean['optionSeq'];
            while (in_array($id, $prevOptIds, true)) { $clean['optionSeq']++; $id = 'o' . $clean['optionSeq']; }
        }
        $usedOptIds[$id] = true;
        $options[] = ['id' => $id, 'name' => $name, 'sessionIds' => $sids, 'priceMale' => (int)$pm, 'priceFemale' => (int)$pf];
    }

    // 신청자가 있을 때 막는 수정
    if ($stats) {
        $optApplicants = $stats['options'];
        foreach ($prevOptById as $oid => $po) {
            $cnt = (int)($optApplicants[$oid] ?? 0);
            if ($cnt <= 0) continue;
            $now = null;
            foreach ($options as $o) if ($o['id'] === $oid) { $now = $o; break; }
            $pname = (string)($po['name'] ?? $oid);
            if ($now === null) throw new RuntimeException("신청자가 있는 참가 항목은 삭제할 수 없습니다: {$pname} (신청자 {$cnt}명)");
            $a = array_map('strval', (array)($po['sessionIds'] ?? [])); sort($a);
            $b = $now['sessionIds']; sort($b);
            if ($a !== $b) throw new RuntimeException("신청자가 있는 참가 항목의 포함 회차는 바꿀 수 없습니다: {$pname} (신청자 {$cnt}명)");
        }
        foreach ($prevSessions as $ps) {
            $sid = (string)($ps['id'] ?? '');
            $sc = $stats['sessions'][$sid] ?? ['male' => 0, 'female' => 0];
            if ($sc['male'] + $sc['female'] <= 0) continue;
            $now = null;
            foreach ($sessions as $s) if ($s['id'] === $sid) { $now = $s; break; }
            $pname = (string)($ps['name'] ?? $sid);
            if ($now === null) throw new RuntimeException("신청자가 있는 회차는 삭제할 수 없습니다: {$pname} (신청자 " . ($sc['male'] + $sc['female']) . "명)");
            // 정원은 참가확정 인원보다 적게만 못 줄인다 — 확정 전 결제자는 정원을 넘을 수 있다 (화면 app/lib/partyOptions.ts validateOptionsDraft 와 같은 규칙)
            $seat = $seatSessions[$sid] ?? [];
            $sm = (int)($seat['male'] ?? 0); $sf = (int)($seat['female'] ?? 0);
            if ($now['maleStock'] < $sm)   throw new RuntimeException("{$now['name']}의 남 정원을 현재 참가확정 인원({$sm}명)보다 적게 바꿀 수 없습니다.");
            if ($now['femaleStock'] < $sf) throw new RuntimeException("{$now['name']}의 여 정원을 현재 참가확정 인원({$sf}명)보다 적게 바꿀 수 없습니다.");
        }
    }

    $clean['sessions'] = $sessions;
    $clean['options']  = $options;
    return syncOptionSummary($clean);
}

/** id 번호(sessionSeq/optionSeq)는 한 번 쓰면 계속 남겨 지운 회차·항목의 id 를 다시 쓰지 않는다. 쓴 적 없으면 필드를 두지 않는다. */
function dropZeroOptionSeq(array $clean): array {
    if ((int)($clean['sessionSeq'] ?? 0) <= 0) unset($clean['sessionSeq']);
    if ((int)($clean['optionSeq']  ?? 0) <= 0) unset($clean['optionSeq']);
    return $clean;
}

/** 참가 구성이 있는 파티의 대표 가격(항목 최솟값)·대표 정원(회차 최댓값)·일시(첫 회차 시각)를 맞춘다 (5-1) */
function syncOptionSummary(array $clean): array {
    $pm = array_map(fn($o) => (int)$o['priceMale'], $clean['options']);
    $pf = array_map(fn($o) => (int)$o['priceFemale'], $clean['options']);
    $clean['priceMale']   = min($pm);
    $clean['priceFemale'] = min($pf);
    $clean['price']       = min(min($pm), min($pf));
    $clean['maleStock']   = max(array_map(fn($s) => (int)$s['maleStock'], $clean['sessions']));
    $clean['femaleStock'] = max(array_map(fn($s) => (int)$s['femaleStock'], $clean['sessions']));
    $clean['dateString']  = dateStringWithTime((string)($clean['dateString'] ?? ''), (string)$clean['sessions'][0]['startTime']);
    return $clean;
}

// ─── 파티 종류 (매칭파티 / 솔로파티) ───────────────────────────────
// 저장값은 영문 코드. 값이 없거나 허용 목록 밖이면 matching (기존 파티는 데이터 변환 없이 매칭파티).
//   화면 쪽 같은 정의: app/lib/data.ts (PARTY_TYPES, partyTypeOf)
const PARTY_TYPE_LABELS = ['matching' => '매칭파티', 'solo' => '솔로파티'];

function partyTypeOf(array $party): string {
    $t = (string)($party['partyType'] ?? '');
    return isset(PARTY_TYPE_LABELS[$t]) ? $t : 'matching';
}

function partyTypeLabel(array $party): string {
    return PARTY_TYPE_LABELS[partyTypeOf($party)];
}

// ─── 상세페이지 안내 (detail) 검증 ──────────────────────────────────
// 구조·기본 내용: app/lib/partyDetailTemplates.ts. 입력 제한은 같은 파일의 DETAIL_LIMITS 와 일치해야 한다.
const PARTY_DETAIL_IMAGE_SLOTS = ['beforeApply', 'afterApply', 'beforeTimeline', 'beforeNotice', 'afterNotice'];
const PARTY_DETAIL_IMAGE_SLOT_LABELS = [
    'beforeApply'    => '사진 ① 참가 신청 방법 위',
    'afterApply'     => '사진 ② 참가 신청 방법 아래',
    'beforeTimeline' => '사진 ③ 진행 안내 위',
    'beforeNotice'   => '사진 ④ 필수 확인 사항 위',
    'afterNotice'    => '사진 ⑤ 필수 확인 사항 아래',
];

// 제어문자 제거 — 줄바꿈 허용 필드($multiline)는 줄바꿈만 남기고, 한 줄 필드는 공백으로 바꾼다.
function cleanDetailText($v, bool $multiline): string {
    $s = str_replace(["\r\n", "\r"], "\n", (string)$v);
    $s = (string)preg_replace('/[\x00-\x09\x0B-\x1F\x7F]/u', '', $s);
    if (!$multiline) $s = str_replace("\n", ' ', $s);
    return trim($s);
}

// 길이 초과 시 RuntimeException(한국어 사유) — 관리자 저장 요청에서 jsonFail 로 전달된다.
function detailTextField(array $src, string $key, int $max, bool $multiline, string $label): string {
    $s = cleanDetailText($src[$key] ?? '', $multiline);
    if (mb_strlen($s) > $max) throw new RuntimeException("{$label}은(는) {$max}자 이하로 입력해주세요. (현재 " . mb_strlen($s) . "자)");
    return $s;
}

// 사진 한 장 — /uploads/parties/파일명 또는 /images/파일명 만 허용 (외부 주소 불가). '.', '..' 같은 이름도 막는다.
function detailImageField($img, string $label, int $n): array {
    if (!is_array($img)) throw new RuntimeException("{$label}: 사진 형식이 올바르지 않습니다.");
    $url = trim((string)($img['url'] ?? ''));
    if (!preg_match('#^/(uploads/parties|images)/[A-Za-z0-9._-]+$#', $url) || preg_match('#/\.+$#', $url)) {
        throw new RuntimeException("{$label}: 허용되지 않은 사진 주소입니다.");
    }
    return ['url' => $url, 'alt' => detailTextField($img, 'alt', 100, false, "{$label} {$n}번째 사진 대체 텍스트")];
}

/**
 * 소개글(about) — 소제목·본문·사진 묶음 0~10개 (docs/specs/party-solo-guide.md 7-1).
 * 영역 제목 40자, 소제목 40자, 본문 2,000자(줄바꿈 유지, 글자로만 다룸), 묶음당 사진 10장. 셋 다 빈 묶음은 거절.
 */
function sanitizePartyAbout($ab): array {
    $ab = is_array($ab) ? $ab : [];
    $secIn = is_array($ab['sections'] ?? null) ? array_values($ab['sections']) : [];
    if (count($secIn) > 10) throw new RuntimeException('소개 묶음은 10개까지 넣을 수 있습니다.');
    $sections = [];
    foreach ($secIn as $i => $sec) {
        $n = $i + 1;
        if (!is_array($sec)) throw new RuntimeException("소개 묶음 {$n} 형식이 올바르지 않습니다.");
        $imgsIn = is_array($sec['images'] ?? null) ? array_values($sec['images']) : [];
        if (count($imgsIn) > 10) throw new RuntimeException("소개 묶음 {$n}: 사진은 10장까지 넣을 수 있습니다.");
        $images = [];
        foreach ($imgsIn as $j => $img) $images[] = detailImageField($img, "소개 묶음 {$n}", $j + 1);
        $row = [
            'heading' => detailTextField($sec, 'heading', 40,   false, "소개 묶음 {$n} 소제목"),
            'body'    => detailTextField($sec, 'body',    2000, true,  "소개 묶음 {$n} 본문"),
            'images'  => $images,
        ];
        if ($row['heading'] === '' && $row['body'] === '' && !$images) {
            throw new RuntimeException("소개 묶음 {$n}에 소제목·본문·사진 중 하나 이상을 입력해주세요.");
        }
        $sections[] = $row;
    }
    return ['title' => detailTextField($ab, 'title', 40, false, '소개글 제목'), 'sections' => $sections];
}

/**
 * 참가 신청 방법 (detail.apply) — 제목 40자, 단계 0~8개(제목 60·설명 500·참고 박스 300자, 제목·설명 필수).
 * docs/specs/party-guide-edit.md 3-1. 단계 0개면 상세페이지에서 영역을 숨긴다.
 */
function sanitizePartyApply(array $a): array {
    $in = is_array($a['steps'] ?? null) ? array_values($a['steps']) : [];
    if (count($in) > 8) throw new RuntimeException('참가 신청 방법 단계는 8개까지 입력할 수 있습니다.');
    $steps = [];
    foreach ($in as $i => $st) {
        $n = $i + 1;
        if (!is_array($st)) throw new RuntimeException("참가 신청 방법 {$n}단계 형식이 올바르지 않습니다.");
        $row = [
            'title' => detailTextField($st, 'title', 60,  false, "참가 신청 방법 {$n}단계 제목"),
            'desc'  => detailTextField($st, 'desc',  500, true,  "참가 신청 방법 {$n}단계 설명"),
            'note'  => detailTextField($st, 'note',  300, true,  "참가 신청 방법 {$n}단계 참고 박스"),
        ];
        if ($row['title'] === '' || $row['desc'] === '') throw new RuntimeException("참가 신청 방법 {$n}단계의 제목과 설명을 입력해주세요.");
        $steps[] = $row;
    }
    return ['title' => detailTextField($a, 'title', 40, false, '참가 신청 방법 제목'), 'steps' => $steps];
}

/**
 * 필수 확인 사항 (detail.notice) — 제목 40자, 머리말 200자, 항목 0~10개(제목 60·설명 500·경고 200자, 제목·설명 필수).
 */
function sanitizePartyNotice(array $nt): array {
    $in = is_array($nt['items'] ?? null) ? array_values($nt['items']) : [];
    if (count($in) > 10) throw new RuntimeException('필수 확인 사항은 10개까지 입력할 수 있습니다.');
    $items = [];
    foreach ($in as $i => $it) {
        $n = $i + 1;
        if (!is_array($it)) throw new RuntimeException("필수 확인 사항 {$n}번 형식이 올바르지 않습니다.");
        $row = [
            'title' => detailTextField($it, 'title', 60,  false, "필수 확인 사항 {$n}번 제목"),
            'desc'  => detailTextField($it, 'desc',  500, true,  "필수 확인 사항 {$n}번 설명"),
            'warn'  => detailTextField($it, 'warn',  200, true,  "필수 확인 사항 {$n}번 경고"),
        ];
        if ($row['title'] === '' || $row['desc'] === '') throw new RuntimeException("필수 확인 사항 {$n}번의 제목과 설명을 입력해주세요.");
        $items[] = $row;
    }
    return [
        'title' => detailTextField($nt, 'title', 40,  false, '필수 확인 사항 제목'),
        'intro' => detailTextField($nt, 'intro', 200, false, '필수 확인 사항 머리말'),
        'items' => $items,
    ];
}

/**
 * 관리자 입력 detail 정규화 + 입력 제한 검사. 알려진 필드만 남긴다.
 * 넘치거나 허용되지 않은 값이면 RuntimeException (저장 거절).
 */
function sanitizePartyDetail($d): array {
    if (!is_array($d)) throw new RuntimeException('상세페이지 안내 형식이 올바르지 않습니다.');
    $tl   = is_array($d['timeline'] ?? null)  ? $d['timeline']  : [];
    $du   = is_array($d['durations'] ?? null) ? $d['durations'] : [];
    $imgs = is_array($d['images'] ?? null)    ? $d['images']    : [];

    // numbered: 번호 형식(기본, 값 없음 = true) / false = 자유 형식(제목·문구만). docs/specs/party-guide-edit.md 4장
    $numbered = !array_key_exists('numbered', $tl) || $tl['numbered'] !== false;
    $stepsIn = is_array($tl['steps'] ?? null) ? array_values($tl['steps']) : [];
    if (count($stepsIn) > 10) throw new RuntimeException('진행 단계는 10개까지 입력할 수 있습니다.');
    $steps = [];
    foreach ($stepsIn as $i => $st) {
        if (!is_array($st)) throw new RuntimeException('진행 단계 형식이 올바르지 않습니다.');
        $n = $i + 1;
        $step = [
            'title' => detailTextField($st, 'title', 60,  false, "단계 {$n} 제목"),
            'time'  => detailTextField($st, 'time',  20,  false, "단계 {$n} 소요시간"),
            'desc'  => detailTextField($st, 'desc',  500, true,  "단계 {$n} 설명"),
            'note'  => detailTextField($st, 'note',  200, true,  "단계 {$n} 참고 문구"),
        ];
        if ($numbered) {
            if ($step['title'] === '') throw new RuntimeException("단계 {$n}의 제목을 입력해주세요.");
            if ($step['desc'] === '')  throw new RuntimeException("단계 {$n}의 설명을 입력해주세요.");
        } elseif ($step['title'] === '' && $step['desc'] === '') {
            throw new RuntimeException("진행 안내 {$n}번째 블록에 제목이나 문구를 입력해주세요.");
        }
        $steps[] = $step;
    }

    $rowsIn = is_array($du['rows'] ?? null) ? array_values($du['rows']) : [];
    if (count($rowsIn) > 6) throw new RuntimeException('소요 시간 안내는 6줄까지 입력할 수 있습니다.');
    $rows = [];
    foreach ($rowsIn as $i => $r) {
        if (!is_array($r)) throw new RuntimeException('소요 시간 안내 형식이 올바르지 않습니다.');
        $n = $i + 1;
        $rows[] = [
            'label' => detailTextField($r, 'label', 30, false, "소요 시간 {$n}번째 줄 구분"),
            'total' => detailTextField($r, 'total', 30, false, "소요 시간 {$n}번째 줄 시간"),
        ];
    }

    $images = [];
    foreach (PARTY_DETAIL_IMAGE_SLOTS as $slot) {
        $list = is_array($imgs[$slot] ?? null) ? array_values($imgs[$slot]) : [];
        $label = PARTY_DETAIL_IMAGE_SLOT_LABELS[$slot];
        if (count($list) > 10) throw new RuntimeException("{$label}: 사진은 10장까지 넣을 수 있습니다.");
        $out = [];
        foreach ($list as $i => $img) $out[] = detailImageField($img, $label, $i + 1);
        $images[$slot] = $out;
    }

    $out = [
        'timeline'  => [
            'title' => detailTextField($tl, 'title', 60,  false, '진행 안내 제목'),
            'intro' => detailTextField($tl, 'intro', 200, false, '소개 문구'),
            'steps' => $steps,
        ],
        'durations' => [
            'title' => detailTextField($du, 'title', 60, false, '소요 시간 안내 제목'),
            'rows'  => $rows,
        ],
        'images'    => $images,
    ];
    // 자유 형식만 저장한다 — 값이 없으면 번호 형식(지금 모양). 예전 파티를 그대로 다시 저장해도 detail 이 바뀌지 않도록
    if (!$numbered) $out['timeline']['numbered'] = false;
    // 참가 신청 방법·필수 확인 사항 — 요청에 있을 때만 저장 (없으면 화면은 종류별 기본 문구)
    // 신청 전 꼭 확인해주세요 — 요청에 있을 때만 저장 (없으면 종류별 기본 문구). 본문의 **글자** 만 굵게, 나머지는 글자 그대로
    if (is_array($d['beforeApply'] ?? null)) {
        $out['beforeApply'] = [
            'title' => detailTextField($d['beforeApply'], 'title', 40,  false, '신청 전 확인 박스 제목'),
            'body'  => detailTextField($d['beforeApply'], 'body',  500, true,  '신청 전 확인 박스 본문'),
        ];
    }
    if (is_array($d['apply'] ?? null))  $out['apply']  = sanitizePartyApply($d['apply']);
    if (is_array($d['notice'] ?? null)) $out['notice'] = sanitizePartyNotice($d['notice']);
    // 소개글은 묶음이 있을 때만 저장한다 — 없던 예전 파티를 그대로 다시 저장해도 detail 이 바뀌지 않도록 (묶음 0개 = about 없음)
    $about = sanitizePartyAbout($d['about'] ?? null);
    if ($about['sections']) $out['about'] = $about;
    return $out;
}

// 관리자 활동 기록용 요약 — detail 전체 대신 개수만 남긴다.
function partyDetailCounts(array $detail): string {
    $steps  = count($detail['timeline']['steps'] ?? []);
    $photos = 0;
    foreach (PARTY_DETAIL_IMAGE_SLOTS as $slot) $photos += count($detail['images'][$slot] ?? []);
    $about = (array)($detail['about']['sections'] ?? []);
    foreach ($about as $sec) $photos += count($sec['images'] ?? []);
    return "단계 {$steps}개, " . ($about ? '소개 묶음 ' . count($about) . '개, ' : '') . "사진 {$photos}장";
}

// ─── 쿠폰 할인 계산 ────────────────────────────────────────────────
//   amount  : KRW 정액 차감 (lineTotal 초과 안 함)
//   percent : lineTotal × (amount/100), max_discount 가 양수면 그 한도로 캡, 0원 미만 방지.
//   서버측 단일 진실 — pending.php / success.php 가 모두 이 함수로 계산.
function calcCouponDiscount(array $coupon, int $lineTotal): int {
    if ($lineTotal <= 0) return 0;
    $type   = (string)($coupon['discount_type'] ?? 'amount');
    $amount = max(0, (int)($coupon['amount'] ?? 0));

    if ($type === 'percent') {
        $discount = (int)floor($lineTotal * $amount / 100);
        $maxDisc  = max(0, (int)($coupon['max_discount'] ?? 0));
        if ($maxDisc > 0) $discount = min($discount, $maxDisc);
        return min($discount, $lineTotal);
    }
    return min($amount, $lineTotal);
}

// ─── 쿠폰 성별 대상 제한 ────────────────────────────────────────────
//   maleAllowed / femaleAllowed 가 명시적으로 false 인 경우만 차단.
//   필드 자체가 없는 기존(구버전) 쿠폰 데이터는 항상 허용 — 하위호환 유지.
//   서버측 단일 진실 — coupons-validate.php / pending.php / success.php /
//   vbank-submit.php 가 모두 이 함수로 판정.
function couponAllowsGender(array $coupon, string $gender): bool {
    if ($gender === '남성') return !array_key_exists('maleAllowed', $coupon)   || !empty($coupon['maleAllowed']);
    if ($gender === '여성') return !array_key_exists('femaleAllowed', $coupon) || !empty($coupon['femaleAllowed']);
    return true;
}

// ─── 쿠폰 사용 횟수 (max_count 검증용) ──────────────────────────────
function countCouponUsages(array $usages, string $code): int {
    $code = strtoupper($code);
    $n = 0;
    foreach ($usages as $u) {
        if (strtoupper((string)($u['code'] ?? '')) === $code) $n++;
    }
    return $n;
}

// ─── 취소 시기별 환불 금액 (app/lib/refund.ts 와 같은 규정) ─────────────────
//   파티 자정까지 남은 일수: 5일 이상 100% / 4일 80% / 3일 50% / 그 외(2일 전~당일·지난 파티) 0%.
//   환불액은 원 단위 이하 버림. $atTs 시점(기본: 지금)의 날짜로 계산한다.
//   파티 날짜("YYYY-MM-DD")를 알 수 없으면 null.
function refundQuote(int $paidAmount, string $calendarDate, ?int $atTs = null): ?array {
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $calendarDate, $m)) return null;
    $atTs ??= time();
    $partyMid = mktime(0, 0, 0, (int)$m[2], (int)$m[3], (int)$m[1]);
    $dayMid   = mktime(0, 0, 0, (int)date('n', $atTs), (int)date('j', $atTs), (int)date('Y', $atTs));
    $days = (int)floor(($partyMid - $dayMid) / 86400);
    $rate = $days >= 5 ? 1.0 : ($days === 4 ? 0.8 : ($days === 3 ? 0.5 : 0.0));
    return ['days' => $days, 'rate' => $rate, 'amount' => (int)floor(max(0, $paidAmount) * $rate)];
}

// parties.json 에서 파티 날짜(calendarDate)를 찾는다. 없으면 "".
function partyCalendarDate(string $partyId): string {
    $parties = json_decode((string)@file_get_contents(dataDir() . '/parties.json'), true);
    foreach ((array)$parties as $p) {
        if (is_array($p) && isset($p['id']) && (string)$p['id'] === $partyId) return (string)($p['calendarDate'] ?? '');
    }
    return '';
}

// ─── 쿠폰 적용 불가 파티 (parties.json 의 couponDisabled, 매칭·솔로 공통) ─────────
//   안내 문구는 api/coupon-messages.json 한 곳에만 둔다 — 프론트(app/lib/data.ts COUPON_DISABLED_MESSAGE)도
//   같은 파일을 빌드 때 읽어 쓴다. 파일을 못 읽는 비상시에만 아래 대체 문구를 쓴다.
function couponDisabledMessage(): string {
    static $msg = null;
    if ($msg === null) {
        $j = json_decode((string)@file_get_contents(__DIR__ . '/coupon-messages.json'), true);
        $msg = (is_array($j) && is_string($j['couponDisabled'] ?? null)) ? $j['couponDisabled'] : '쿠폰을 사용할 수 없는 파티입니다.';
    }
    return $msg;
}

function partyCouponDisabled(array $party): bool {
    return !empty($party['couponDisabled']);
}

// ─── 쿠폰 사용 이력 해제 (취소/환불 시 "사용 안 한 것처럼" 복원) ──────────────
//   coupon_usages.json 에서 해당 code+email 사용 기록을 제거.
//   - 동일 사용자 재사용 차단 검사(coupons-validate.php/pending.php/success.php/
//     vbank-submit.php)와 max_count 집계(countCouponUsages)가 모두 이 파일을
//     그때그때 다시 읽어 판정하므로, 기록만 지우면 재사용 가능 여부·잔여 발급
//     수량·관리자 화면의 "사용 N건" 표시까지 자동으로 원복됨(다른 로직 수정 불필요).
//   - 한 사용자는 같은 코드를 1회만 쓸 수 있어(중복 사용 차단) 매칭 건은 최대 1개.
function releaseCouponUsage(string $code, string $email): void {
    if ($code === '' || $email === '') return;
    $file = dataDir() . '/coupon_usages.json';
    if (!file_exists($file)) return;
    $fp = fopen($file, 'c+');
    if (!$fp) return;
    flock($fp, LOCK_EX);
    $raw = stream_get_contents($fp);
    $usages = $raw ? json_decode($raw, true) : [];
    if (!is_array($usages)) $usages = [];
    $next = array_values(array_filter($usages, function ($u) use ($code, $email) {
        if (!is_array($u)) return true;
        $sameCode  = strtoupper((string)($u['code']  ?? '')) === strtoupper($code);
        $sameEmail = strtolower((string)($u['email'] ?? '')) === strtolower($email);
        return !($sameCode && $sameEmail);
    }));
    ftruncate($fp, 0); rewind($fp); fwrite($fp, json_encode($next, JSON_UNESCAPED_UNICODE));
    fflush($fp); flock($fp, LOCK_UN); fclose($fp);
}

// ─── 데이터 디렉토리 경로 ──────────────────────────────────────────
//   운영 데이터(예약·장바구니·쿠폰·로그 등)는 웹 루트 밖 폴더에 둔다 — 브라우저로 직접 열리지 않게.
//   1) 웹 루트 밖 폴더(privateDataDir)가 준비돼 있으면 그곳
//   2) 아니면 예전 위치 api/data (옮기기 전 호환). 이때는 웹 접근 차단 .htaccess 를 만들어 둔다
//      (Apache 가 .htaccess 를 따를 때만 효과 — 옮기는 것이 근본 해결).
//   모든 PHP 는 데이터 경로를 이 함수로만 얻는다 (__DIR__ . '/../data' 직접 사용 금지).

/** 웹 루트 (= api/ 의 상위 폴더) */
function webRootDir(): string {
    return dirname(__DIR__);
}

/**
 * 웹 루트 밖 데이터 폴더. 조건을 모두 만족할 때만 경로를, 아니면 null.
 *  - 위치: 환경변수 THEWOOLLIM_DATA_DIR(서버가 지정한 경우) 또는 웹 루트와 같은 층의 "<웹 루트 이름>-data"
 *    (예: 웹 루트가 /var/www/thewoollim 이면 /var/www/thewoollim-data)
 *  - 실제 폴더이고, PHP 가 쓸 수 있고, 웹 루트 안이 아니어야 한다
 *  - parties.json 이 있어야 한다 — 기존 데이터를 옮기기 전에 빈 폴더로 바뀌어 예약이 사라져 보이는 사고 방지
 */
function privateDataDir(): ?string {
    static $resolved = false, $dir = null;
    if ($resolved) return $dir;
    $resolved = true;
    $root = realpath(webRootDir());
    $env  = getenv('THEWOOLLIM_DATA_DIR');
    $candidates = array_filter([
        is_string($env) && $env !== '' ? $env : null,
        dirname(webRootDir()) . '/' . basename(webRootDir()) . '-data',
    ]);
    foreach ($candidates as $c) {
        // @: open_basedir 로 웹 루트 밖 접근이 막힌 서버에서 경고가 API 응답(JSON)에 섞이지 않게
        $real = @realpath($c);
        if ($real === false || !@is_dir($real) || !@is_writable($real)) continue;
        if ($root !== false && ($real === $root || str_starts_with($real . '/', $root . '/'))) continue;  // 웹 루트 안이면 쓰지 않음
        if (!@is_file($real . '/parties.json')) {
            error_log('[dataDir] 웹 루트 밖 폴더에 parties.json 이 없어 사용하지 않음: ' . $real);
            continue;
        }
        return $dir = $real;
    }
    return null;
}

/** 폴더에 웹 접근 차단 .htaccess 가 없으면 만든다 (있으면 건드리지 않음) */
function denyWebAccess(string $dir): void {
    $ht = $dir . '/.htaccess';
    if (!is_dir($dir) || is_file($ht) || !is_writable($dir)) return;
    @file_put_contents($ht, "# 운영 데이터·세션 — 웹으로 직접 열지 않는다 (api/lib.php denyWebAccess)\n"
        . "Options -Indexes\n<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n"
        . "<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n");
}

function dataDir(): string {
    static $dir = null;
    if ($dir !== null) return $dir;

    // 세션 폴더도 웹 루트 안에 있으므로 차단 파일을 둔다
    denyWebAccess(__DIR__ . '/auth/sessions');
    denyWebAccess(__DIR__ . '/admin/sessions');

    $private = privateDataDir();
    if ($private !== null) return $dir = $private;

    // 예전 위치 — /var/www/thewoollim/api/data
    $candidates = [
        __DIR__ . '/data',
        dirname(__DIR__) . '/data',
    ];
    $dir = $candidates[0];
    foreach ($candidates as $p) {
        if (is_dir($p)) { $dir = $p; break; }
    }
    denyWebAccess($dir);
    return $dir;
}
