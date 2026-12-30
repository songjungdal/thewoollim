#!/usr/bin/env bash
# [GitHub Actions 실행기에서 실행] 일정 자동 갱신 — 서버와 비교한 결과에 일정 파일만 있는지 확인한다.
# (docs/specs/schedule-auto-refresh.md 4장)
#
# 사용법: refresh-check.sh <rsync --itemize-changes 결과> <올릴 파일 목록을 쓸 경로>
#   - 허용: 메인(index.html, index.txt, __next.*.txt), 회차 상세(party/번호/…), sitemap.xml
#   - 그 밖의 파일이 하나라도 바뀌거나 삭제가 1건이라도 있으면 실패(exit 1) — 아무것도 올리지 않는다.
set -euo pipefail

PLAN="${1:?비교 결과 파일}"
LIST="${2:?목록을 쓸 경로}"
ALLOWED='^(index\.(html|txt)|__next\.[^/]+\.txt|sitemap\.xml|party/[0-9]+/(index\.(html|txt)|__next\.[^/]+\.txt))$'

[ -f "$PLAN" ] || { echo "::error::비교 결과가 없습니다: $PLAN"; exit 1; }
if grep -q '^\*deleting' "$PLAN"; then
  grep '^\*deleting' "$PLAN" | head -n 20
  echo "::error::삭제 예정 파일이 있어 자동 갱신을 멈춥니다."; exit 1
fi

{ grep -E '^[<>]f' "$PLAN" || true; } | sed -E 's/^[^ ]+ //' > "$LIST"
OTHERS="$(grep -vE "$ALLOWED" "$LIST" || true)"
if [ -n "$OTHERS" ]; then
  echo "일정이 아닌 파일 $(printf '%s\n' "$OTHERS" | wc -l)개 (최대 20줄):"
  printf '%s\n' "$OTHERS" | head -n 20
  echo "::error::일정 말고 다른 파일이 바뀌어 자동 갱신을 멈춥니다. 회사정보 변경 등이 원인이면 일반 배포를 한 번 하면 풀립니다."
  exit 1
fi
echo "REFRESH_COUNT changed=$(wc -l < "$LIST" | tr -d ' ') delete=0"
