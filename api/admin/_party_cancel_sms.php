<?php
/**
 * 파티 취소 안내 알리고 문자 (docs/specs/party-recruit-close-cancel.md 6-2 5번).
 *  - 호출 위치: api/admin/parties.php cancel_party / cancel_retry / toss_manual — 예약 하나를 취소 처리한 직후, 예약마다 1회
 *    / manual_refund_done — 토스 직접 환불을 마친 뒤 환불 완료 문자 1회 (docs/specs/party-cancel-toss-manual-refund.md 3-5)
 *  - 참가 거절 안내 문자(notifyDeclineSms — api/admin/bookings.php decline, 같은 명세 7-4)도 같은 발송 코드를 쓴다
 *  - 기존 문자 제외 규칙(isSmsExcludedAccount — 관리자·테스트 회원)을 그대로 쓴다
 *  - 절대 throw 하지 않음: 오류는 로그만 남기고 파티 취소 처리에 영향 0
 *  - 90 byte 초과면 장문(LMS), 제목 "[어울림] 파티 취소 안내"
 *
 * 발신 환경: api/auth/sms-config.php (apikey/userid/sender) — 기존 SMS 발송 파일들과 같은 소스.
 */

declare(strict_types=1);
require_once __DIR__ . '/../lib.php';

if (!function_exists('notifyPartyCancelSms')) {

    /** 받침이 있으면 "이", 없으면 "가" — 한글이 아니면 "이(가)" */
    function _partyCancelSubjectParticle(string $word): string {
        $last = mb_substr(trim($word), -1);
        if ($last === '') return '이(가)';
        $code = mb_ord($last, 'UTF-8');
        if ($code < 0xAC00 || $code > 0xD7A3) return '이(가)';
        return (($code - 0xAC00) % 28) !== 0 ? '이' : '가';
    }

    /** 받침이 없거나 ㄹ 받침이면 "로", 그 밖의 받침이면 "으로" ("주최측 사정" → "주최측 사정으로") — 한글이 아니면 "(으)로" */
    function _partyCancelReasonParticle(string $word): string {
        $last = mb_substr(trim($word), -1);
        if ($last === '') return '(으)로';
        $code = mb_ord($last, 'UTF-8');
        if ($code < 0xAC00 || $code > 0xD7A3) return '(으)로';
        $jong = ($code - 0xAC00) % 28;
        return ($jong === 0 || $jong === 8) ? '로' : '으로';
    }

    /** 받침이 있으면 "은", 없으면 "는" — 한글이 아니면 "은(는)" */
    function _partyCancelTopicParticle(string $word): string {
        return ['이' => '은', '가' => '는'][_partyCancelSubjectParticle($word)] ?? '은(는)';
    }

    /** "MM/DD 파티명" — 파티 정보가 없으면 날짜 없이 "파티" */
    function _partySmsName(array $party): string {
        $mmdd = preg_match('/^\d{4}-(\d{2})-(\d{2})$/', (string)($party['calendarDate'] ?? ''), $m) ? "{$m[1]}/{$m[2]}" : '';
        $title = trim((string)($party['title'] ?? ''));
        return trim($mmdd . ' ' . ($title !== '' ? $title : '파티'));
    }

    /**
     * 참가 거절 문자 본문 (docs/specs/party-cancel-toss-manual-refund.md 7-4) — 거절 이유는 적지 않는다
     * @param string $kind 'card'(카드 자동 취소) | 'card_manual'(토스 직접 환불) | 'vbank_paid'(무통장 송금)
     */
    function declineSmsText(array $party, string $name, string $kind, int $amount): string {
        $pname = _partySmsName($party);
        $msg = "[어울림] 참가 신청 결과 안내\n{$name}님, 신청하신 {$pname}" . _partyCancelTopicParticle($pname) . ' 아쉽게도 이번에는 참가 확정이 어렵게 되었습니다.';
        if ($amount <= 0) return $msg;   // 쿠폰으로 0원 결제 — 돌려줄 금액 없음
        $msg .= ' 결제하신 ' . number_format($amount) . '원은 전액 환불해 드립니다.';
        if ($kind === 'card_manual') return $msg . ' 현재 결제사 처리 중이며, 환불이 완료되면 다시 안내드리겠습니다.';
        if ($kind === 'vbank_paid') return $msg . ' 환불받으실 계좌를 이 번호로 문자 주시면 송금해 드리겠습니다.';
        return $msg . ' 카드사에 따라 환불 반영까지 영업일 기준 3~5일이 걸릴 수 있습니다.';
    }

    /**
     * 문자 본문 (명세 6-2 5번 문구 그대로 — "이(가)"·"로"는 앞 글자 받침에 맞춰 고른다)
     * @param string $kind 'card' | 'card_manual' | 'card_manual_done' | 'vbank_paid' | 'vbank_pending'
     */
    function partyCancelSmsText(array $party, string $kind, int $amount, string $reason): string {
        $reason = str_replace('주최측', '주최 측', $reason);   // 손님 화면과 같은 띄어쓰기 — 저장된 사유는 그대로
        $cd = (string)($party['calendarDate'] ?? '');
        $mmdd = preg_match('/^\d{4}-(\d{2})-(\d{2})$/', $cd, $m) ? "{$m[1]}/{$m[2]}" : '';
        $title = (string)($party['title'] ?? '');
        $won = number_format($amount);
        if ($kind === 'card_manual_done') {
            return "[어울림] 환불 완료 안내\n" . _partySmsName($party)
                . " 참가비 {$won}원의 카드 결제 취소가 완료되었습니다. 카드사에 따라 반영까지 영업일 기준 3~5일이 걸릴 수 있습니다. 기다려 주셔서 감사합니다.";
        }
        $head = "[어울림] 파티 취소 안내\n"
            . trim($mmdd . ' ' . $title) . _partyCancelSubjectParticle($title) . " {$reason}" . _partyCancelReasonParticle($reason) . ' 취소되었습니다.';
        if ($kind === 'card_manual') {
            return $head . " 결제하신 {$won}원은 취소 규정과 관계없이 전액 환불해 드립니다. 현재 결제사 처리 중이며, 환불이 완료되면 다시 안내드리겠습니다. 불편을 드려 죄송합니다.";
        }
        if ($kind === 'card') {
            return $head . " 결제하신 {$won}원은 전액 취소되며, 카드사에 따라 환불 반영까지 시간이 걸릴 수 있습니다. 불편을 드려 죄송합니다.";
        }
        if ($kind === 'vbank_paid') {
            return $head . " 입금하신 {$won}원은 전액 환불해 드립니다. 환불받으실 계좌를 이 번호로 문자 주시면 송금해 드리겠습니다.";
        }
        return $head . ' 아직 입금 전이시라면 입금하지 않으셔도 됩니다.';
    }

    /**
     * @param string $email  회원 이메일
     * @param array  $party  취소된 파티 (parties.json 항목)
     * @param string $kind   partyCancelSmsText 와 같음
     * @param int    $amount 환불 금액 (무통장 입금 대기는 0)
     * @param string $reason 취소 사유 (관리자 입력, 50자 이하)
     */
    function notifyPartyCancelSms(string $email, array $party, string $kind, int $amount, string $reason): void {
        _partySmsSend($email, $kind === 'card_manual_done' ? '[어울림] 환불 완료 안내' : '[어울림] 파티 취소 안내',
            fn(string $name): string => partyCancelSmsText($party, $kind, $amount, $reason),
            'partyId=' . (string)($party['id'] ?? '') . " kind={$kind}");
    }

    /** 참가 거절 안내 문자 — 예약 하나를 거절 처리한 직후 1회. $kind 는 declineSmsText 와 같음 */
    function notifyDeclineSms(string $email, array $party, string $kind, int $amount): void {
        _partySmsSend($email, '[어울림] 참가 신청 결과 안내',
            fn(string $name): string => declineSmsText($party, $name !== '' ? $name : '회원', $kind, $amount),
            'partyId=' . (string)($party['id'] ?? '') . " kind=decline_{$kind}");
    }

    /** 문자 한 통 발송 — 제외 대상·번호 확인, 90 byte 초과면 장문. $text 는 회원 이름을 받아 본문을 돌려준다 */
    function _partySmsSend(string $email, string $title, callable $text, string $logInfo): void {
        try {
            $pdo  = getDB();
            $stmt = $pdo->prepare("SELECT name, phone, role, email FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1");
            $stmt->execute([$email]);
            $u = $stmt->fetch();
            if (!$u) { _partyCancelSmsLog($email, 'skip', 'user not found'); return; }

            if (isSmsExcludedAccount((string)($u['email'] ?? $email), (string)($u['role'] ?? ''))) {
                _partyCancelSmsLog($email, 'skip', 'test/admin account');
                return;
            }
            $phone = preg_replace('/\D+/', '', (string)($u['phone'] ?? ''));
            if ($phone === '' || strlen($phone) < 10 || !str_starts_with($phone, '01')) {
                _partyCancelSmsLog($email, 'skip', 'invalid phone');
                return;
            }

            $msg = $text((string)($u['name'] ?? ''));

            $cfgPath = __DIR__ . '/../auth/sms-config.php';
            if (!file_exists($cfgPath)) { _partyCancelSmsLog($email, 'error', 'sms-config.php missing'); return; }
            $cfg = require $cfgPath;

            $msgType = strlen($msg) > 90 ? 'LMS' : 'SMS';
            $params = [
                'key'         => $cfg['apikey'],
                'user_id'     => $cfg['userid'],
                'sender'      => preg_replace('/\D+/', '', (string)$cfg['sender']),
                'receiver'    => $phone,
                'msg'         => $msg,
                'msg_type'    => $msgType,
                'testmode_yn' => 'N',
            ];
            if ($msgType === 'LMS') $params['title'] = $title;

            $ch = curl_init('https://apis.aligo.in/send/');
            curl_setopt_array($ch, [
                CURLOPT_POST           => true,
                CURLOPT_POSTFIELDS     => http_build_query($params),
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT        => 15,
                CURLOPT_HTTPHEADER     => ['Content-Type: application/x-www-form-urlencoded'],
            ]);
            $resBody = curl_exec($ch);
            $resHttp = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $resErr  = curl_error($ch);
            $resJson = is_string($resBody) ? (json_decode($resBody, true) ?: []) : [];
            $resCode = (string)($resJson['result_code'] ?? '');

            _partyCancelSmsLog($email, $resCode === '1' ? 'sent' : 'fail', sprintf(
                '%s type=%s http=%d code=%s msg=%s err=%s',
                $logInfo, $msgType, $resHttp, $resCode,
                substr((string)($resJson['message'] ?? ''), 0, 80),
                substr((string)$resErr, 0, 80)
            ));
        } catch (Throwable $e) {
            _partyCancelSmsLog($email, 'exception', substr($e->getMessage(), 0, 120));
        }
    }

    function _partyCancelSmsLog(string $email, string $status, string $detail): void {
        @file_put_contents(
            dataDir() . '/_party_cancel_sms.log',
            sprintf("[%s] %s email=%s %s\n", date('c'), $status, $email, $detail),
            FILE_APPEND
        );
    }
}
