#!/usr/bin/env bash
# [서버에서 실행] 일정 자동 갱신 — 바뀔 일정 파일만 백업한 뒤 반영한다. (docs/specs/schedule-auto-refresh.md)
#
# 사용법: remote-refresh.sh <staging폴더> <웹루트> <백업폴더> <백업이름> [소유자:그룹] [보관개수]
#   - staging/files.txt 에 적힌 파일만 staging/out/ → 웹루트/ 로 올린다. 삭제는 하지 않는다.
#   - 백업 이름은 <백업이름>.refresh.tar.gz — 일반 배포 백업(frontend/api, 최근 10개)과 따로 최근 [보관개수]개만 남긴다.
set -euo pipefail

STAGING="${1:?staging 폴더}"
WEB_ROOT="${2:?웹 루트}"
BACKUP_DIR="${3:?백업 폴더}"
LABEL="${4:?백업 이름}"
CHOWN="${5:-}"
KEEP="${6:-7}"
LIST="$STAGING/files.txt"

[ -s "$LIST" ]                 || { echo "올릴 파일 목록이 없습니다: $LIST" >&2; exit 1; }
[ -d "$WEB_ROOT/api" ]         || { echo "웹 루트 확인 실패: $WEB_ROOT/api 없음" >&2; exit 1; }
[ -f "$WEB_ROOT/index.html" ]  || { echo "웹 루트 확인 실패: index.html 없음" >&2; exit 1; }
# 2차 확인 — 일정 파일 이름만 받는다 (refresh-check.sh 와 같은 규칙)
if grep -qvE '^(index\.(html|txt)|__next\.[^/]+\.txt|sitemap\.xml|party/[0-9]+/(index\.(html|txt)|__next\.[^/]+\.txt))$' "$LIST"; then
  echo "일정이 아닌 파일이 목록에 있어 중단합니다." >&2; exit 1
fi
while IFS= read -r f; do
  [ -f "$STAGING/out/$f" ] || { echo "올릴 파일이 없습니다: $f" >&2; exit 1; }
done < "$LIST"

# 1) 지금 서버에 있는 파일만 백업 (새 회차 파일은 아직 없으므로 제외)
sudo -n mkdir -p "$BACKUP_DIR"
sudo -n chmod 700 "$BACKUP_DIR"
FILE="$BACKUP_DIR/${LABEL}.refresh.tar.gz"
while IFS= read -r f; do
  if sudo -n test -f "$WEB_ROOT/$f"; then printf './%s\n' "$f"; fi
done < "$LIST" > "$STAGING/backup.txt"
sudo -n tar -czf "$FILE" -C "$WEB_ROOT" --verbatim-files-from -T "$STAGING/backup.txt"
sudo -n chmod 600 "$FILE"
sudo -n find "$BACKUP_DIR" -maxdepth 1 -name '*.refresh.tar.gz' -printf '%T@ %p\n' \
  | sort -rn | tail -n +$((KEEP + 1)) | cut -d' ' -f2- \
  | while IFS= read -r old; do sudo -n rm -f -- "$old"; done
echo "BACKUP_FILE=$FILE ($(wc -l < "$STAGING/backup.txt" | tr -d ' ')개 파일)"

# 2) 반영 — 목록에 있는 파일만, 삭제 없음
OPTS=(-lt --checksum --itemize-changes --files-from="$LIST")
[ -n "$CHOWN" ] && OPTS+=(--chown="$CHOWN")
sudo -n rsync "${OPTS[@]}" "$STAGING/out/" "$WEB_ROOT/"
echo "일정 갱신 반영 완료: $(wc -l < "$LIST" | tr -d ' ')개 파일"
