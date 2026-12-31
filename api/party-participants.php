<?php
/**
 * 특정 파티의 참가 확정자 명단 (공개, 익명화).
 *
 * GET ?partyId=<id> → {
 *   ok: true,
 *   male:   [{id, maskedName, ageBand, mbti, job, jobVerified?}, ...],
 *   female: [...]
 * }
 *
 * 노출 규칙:
 *  - status ∈ ['confirmed', 'pending_approval', 'paid_pending_profile'] 만 노출
 *    (cancelled = 취소 → 제외. paid_pending_profile 은 mbti/job 이 비어있는 채로 노출되며,
 *     프로필 작성 완료로 pending_approval 전환 시 프론트 30초 폴링으로 자동 반영됨)
 *  - paymentId 가 'test-' 로 시작하면 제외 (테스트 데이터 필터)
 *  - 테스트 회원(isTestUser) 제외. 관리자나 테스트 회원으로 로그인한 브라우저에는 모두 보여준다 (_test_view.php)
 *  - 이름은 성(첫 글자)만 남기고 나머지 글자 수만큼 "*" (김민준 → 김**, 한 글자 이름도 "김*") — participantMaskedName().
 *    원본 이름은 응답에 넣지 않는다 (docs/specs/party-detail-relayout.md D-4). 생년월일은 ageBand() 으로 변환
 *  - 직업·MBTI 는 그대로 노출 (관리자 폼에서 입력한 공개 의도). 단 솔로파티는 프로필 카드를 받지 않으므로
 *    mbti·job 을 빈 값으로 내려준다 (docs/specs/party-solo-guide.md 4-2)
 *  - 직업 인증 회원(매칭파티만): jobVerified=true, job 은 관리자가 승인 때 정한 표시 직업. 프로필 직업 글자가 승인 때와
 *    달라지면 배지를 빼고 회원이 입력한 직업 그대로 (docs/specs/photo-job-verification.md 2-4)
 *  - 탈퇴 회원: 진행 예정/진행 중 파티(행사일 미경과)는 기존과 동일하게 제외.
 *    단, 행사일이 이미 지난(완료된) 파티는 탈퇴 회원도 명단에 포함 — 탈퇴 시 익명화되는
 *    항목은 name/phone/nickname/SNS 뿐이고 gender/mbti/job/birth_date 는 유지되므로
 *    (delete-account.php 참고) 노출 항목(성별·나이대·MBTI·직업) 자체엔 영향 없음.
 *
 * 구현 방식:
 *  1) 파티의 calendarDate 로 "이미 지난 파티"인지 판별
 *  2) DB 에서 회원을 SELECT — 지난 파티면 활성+탈퇴 모두, 아니면 기존처럼 활성 회원만
 *  3) 회원별 bookings_<md5(email)>.json 을 순회하며 partyId 일치 + 노출 가능한 booking 만 추림
 *     (탈퇴 회원은 파일이 익명화 이메일 해시로 rename 되어 있어 동일 로직으로 자동 조회됨)
 *  4) gender 별로 male/female 배열 분리
 */

declare(strict_types=1);
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/verification/_lib.php';
require_once __DIR__ . '/_test_view.php';
jsonHeaders();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    jsonFail('method not allowed', 405);
}

$partyId = trim((string)($_GET['partyId'] ?? ''));
if ($partyId === '') {
    jsonOut(['ok' => true, 'male' => [], 'female' => []]);
}

$dir = dataDir();
$VISIBLE_STATUSES = ['confirmed', 'pending_approval', 'completed', 'paid_pending_profile'];

// 이미 지난(행사일 경과) 파티인지 확인 — 지난 파티에 한해서만 탈퇴 회원 노출 예외 허용.
// 파티 정보를 못 찾으면(삭제됨 등) 안전하게 false 로 두어 기존 동작(탈퇴 회원 제외) 유지.
$partyIsPast = false;
$partyIsSolo = false;
$partiesJson = json_decode((string)@file_get_contents($dir . '/parties.json'), true);
if (is_array($partiesJson)) {
    foreach ($partiesJson as $p) {
        if ((string)($p['id'] ?? '') === $partyId) {
            $cal = (string)($p['calendarDate'] ?? '');
            if ($cal !== '' && $cal < date('Y-m-d')) $partyIsPast = true;
            $partyIsSolo = partyTypeOf($p) === 'solo';
            break;
        }
    }
}

$male = [];
$female = [];

try {
    $pdo = getDB();
    $statusSql = $partyIsPast ? "status IN ('active', 'withdrawn')" : "status = 'active'";
    $stmt = $pdo->query("
        SELECT id, email, name, gender, mbti, job, status,
               DATE_FORMAT(birth_date, '%Y-%m-%d') AS birth_date
        FROM users
        WHERE $statusSql
    ");
    $users = $stmt->fetchAll();
} catch (Throwable $e) {
    error_log('[party-participants] DB error: ' . $e->getMessage());
    jsonOut(['ok' => true, 'male' => [], 'female' => []]);
}

// 직업 인증 배지 — 매칭파티만 (솔로파티는 직업을 공개하지 않으므로 배지도 없음). 저장소를 못 읽으면 배지 없이 명단은 그대로
$verifyStore = null;
if (!$partyIsSolo) {
    try { $verifyStore = verifyReadStore(); } catch (Throwable $e) { error_log('[party-participants] verification: ' . $e->getMessage()); }
}

$hideTest = !viewerSeesTestMembers();
foreach ($users as $u) {
    $email = (string)$u['email'];
    if ($hideTest && isTestUser($email)) continue;
    $hash  = md5(normalizeEmail($email));
    $bf    = $dir . '/bookings_' . $hash . '.json';
    if (!file_exists($bf)) continue;

    $raw = file_get_contents($bf);
    $bookings = json_decode((string)$raw, true);
    if (!is_array($bookings)) continue;

    foreach ($bookings as $b) {
        if (!is_array($b)) continue;
        if ((string)($b['partyId'] ?? '') !== $partyId) continue;
        if (!in_array((string)($b['status'] ?? ''), $VISIBLE_STATUSES, true)) continue;

        $pid = strtolower((string)($b['paymentId'] ?? ''));
        if (str_starts_with($pid, 'test-')) continue;

        // 프로필 완성도 체크 — 필수 필드(name, gender) 없는 회원 제외
        if (trim((string)$u['name']) === '' || trim((string)$u['gender']) === '') continue;

        // 탈퇴 회원은 "탈퇴회원" 익명화 이름을 그대로 마스킹하면 "탈***"처럼 탈퇴 사실이 드러나므로,
        // 이 명단에서만 성 없이 "***"로 노출
        $isWithdrawnUser = (string)($u['status'] ?? '') === 'withdrawn';

        $entry = [
            'id'         => (string)($b['id'] ?? bin2hex(random_bytes(4))),
            'maskedName' => $isWithdrawnUser ? '***' : participantMaskedName((string)$u['name']),
            'ageBand'    => $u['birth_date'] ? ageBand((string)$u['birth_date']) : '',
            'mbti'       => $partyIsSolo ? '' : (string)($u['mbti'] ?? ''),
            'job'        => $partyIsSolo ? '' : (string)($u['job']  ?? ''),
            'status'     => (string)($b['status'] ?? ''),  // 'confirmed' | 'pending_approval'
            'createdAt'  => (string)($b['createdAt'] ?? ''), // 정렬 전용 — 응답 직전에 제거
        ];
        // 직업 인증 — 승인 기록이 있으면 배지 + 관리자가 정한 표시 직업 (프로필 직업과 비교하지 않음, verification-job-no-reverify.md)
        if ($verifyStore !== null) {
            $jobRec = verifyLatestWithStatus(verifyUserRecords($verifyStore, (int)$u['id'], 'job'), VERIFY_JOB_APPROVED_STATUSES);
            if (verifyJobBadge($jobRec)) {
                $entry['jobVerified'] = true;
                if (trim((string)($jobRec['job_label'] ?? '')) !== '') $entry['job'] = (string)$jobRec['job_label'];
            }
        }
        // 참가 구성 예약 — 항목 이름 (예: "1부+2부")
        if (!empty($b['optionName'])) $entry['optionName'] = (string)$b['optionName'];

        if ($u['gender'] === '남성')      $male[]   = $entry;
        else if ($u['gender'] === '여성') $female[] = $entry;
        // 다른 booking 이 같은 user/party 에 또 있을 가능성은 낮지만,
        // 중복 진입은 막기 위해 첫 매칭에서 break
        break;
    }
}

// 참가신청 순서(먼저 신청한 사람이 위, 최근 신청한 사람이 아래)로 정렬 — createdAt 오름차순
usort($male,   fn($a, $b) => strcmp((string)$a['createdAt'], (string)$b['createdAt']));
usort($female, fn($a, $b) => strcmp((string)$a['createdAt'], (string)$b['createdAt']));

// 정렬 전용 필드 — 응답 스키마는 기존과 동일하게 유지
foreach ($male as &$e)   unset($e['createdAt']);
foreach ($female as &$e) unset($e['createdAt']);
unset($e);

echo json_encode([
    'ok'     => true,
    'male'   => $male,
    'female' => $female,
], JSON_UNESCAPED_UNICODE);

/**
 * 실시간 참가자 명단용 이름 — 첫 글자 + 나머지 글자 수만큼 "*" (김민준 → 김**).
 * 두 글자 성(남궁 등)도 첫 글자만 남긴다(남궁민 → 남**). 한 글자 이름은 이름이 그대로 보이지 않게 "*" 하나를 붙인다.
 * 화면(app/party/[id]/PartyClientView.tsx maskParticipantName)도 같은 규칙으로 한 번 더 가린다.
 */
function participantMaskedName(string $name): string {
    $name = trim($name);
    if ($name === '') return '';
    return mb_substr($name, 0, 1) . str_repeat('*', max(1, mb_strlen($name) - 1));
}
