#!/usr/bin/env bash
# Says that a backup failed, by Slack and/or email. systemd starts it whenever
# the backup job fails, including when it was killed or ran out of time.
#
#   sudo ./backup/alert.sh daily        (also a good way to test the settings)
set -euo pipefail
umask 077

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

KIND="${1:-unknown}"
[[ "$KIND" =~ ^[a-z]+$ ]] || die "unexpected name: $KIND"
WEBHOOK="$(env_get BACKUP_SLACK_WEBHOOK_URL)"
EMAIL="$(env_get BACKUP_ALERT_EMAIL)"
DOMAIN="$(env_get DOMAIN)"
TEXT="The $KIND backup of $DOMAIN failed. Older backups were kept. Details on the server: journalctl -u affine-backup@$KIND"

if [[ -z "$WEBHOOK$EMAIL" ]]; then
  log "no alert is configured (BACKUP_SLACK_WEBHOOK_URL, BACKUP_ALERT_EMAIL)"
  exit 0
fi

# Escapes a value for a quoted string in a curl config file. Addresses and
# passwords go to curl that way, so that they never show in a process list.
quoted() { local v="${1//\\/\\\\}"; printf '"%s"' "${v//\"/\\\"}"; }

failed=0

if [[ -n "$WEBHOOK" ]]; then
  # TEXT holds only our own words and the domain, so it needs no JSON escaping.
  curl --config <(printf 'url = %s\n' "$(quoted "$WEBHOOK")") \
    --silent --show-error --fail --max-time 30 \
    --header 'Content-Type: application/json' --data "{\"text\":\"$TEXT\"}" >/dev/null || failed=1
fi

if [[ -n "$EMAIL" ]]; then
  port="$(env_get MAILER_PORT 465)"
  sender="$(env_get MAILER_SENDER)"
  address="$sender"
  [[ "$sender" != *'<'* ]] || { address="${sender##*<}"; address="${address%%>*}"; }
  scheme=smtp
  [[ "$port" != 465 ]] || scheme=smtps
  options=(--ssl-reqd)
  [[ "$(env_get MAILER_IGNORE_TLS false)" != true ]] || options+=(--insecure)
  printf 'From: %s\r\nTo: %s\r\nSubject: Backup failed: %s\r\nDate: %s\r\n\r\n%s\r\n' \
    "$sender" "$EMAIL" "$DOMAIN" "$(date -R)" "$TEXT" |
    curl --config <(
      printf 'url = %s\n' "$(quoted "$scheme://$(env_get MAILER_HOST):$port")"
      printf 'user = %s\n' "$(quoted "$(env_get MAILER_USER):$(env_get MAILER_PASSWORD)")"
    ) "${options[@]}" --silent --show-error --max-time 60 \
      --mail-from "$address" --mail-rcpt "$EMAIL" --upload-file - || failed=1
fi

((failed == 0)) || die "an alert could not be sent"
log "alert sent"
