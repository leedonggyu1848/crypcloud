#!/usr/bin/env bash
# Invoke from the backend directory of the revision being tested.
set -euo pipefail
log=$(mktemp)
trap 'rm -f "$log"' EXIT

# --continue can report a test failure and a download failure together.
# Retry only if every Gradle failure block describes a transient fetch error.
transient_download() {
  awk '
    /^\* What went wrong:/ { blocks++; active=1; next }
    /^\* / { active=0 }
    active && /Could not (GET|HEAD|get resource|download)|Could not resolve all (files|artifacts)/ { fetch[blocks]=1 }
    active && /status code (429|500|502|503|504)( |$)|Read timed out|Connection timed out|Connection reset/ { transient[blocks]=1 }
    END {
      if (!blocks) exit 1
      for (i=1; i<=blocks; i++) if (!fetch[i] || !transient[i]) exit 1
    }
  ' "$log"
}

for attempt in 1 2 3; do
  if ./gradlew --no-daemon --max-workers=3 --console=plain "$@" 2>&1 | tee "$log"; then
    exit 0
  else
    status=$?
  fi
  if (( attempt == 3 )) || ! transient_download; then
    exit "$status"
  fi
  delay=$((30 * (1 << (attempt - 1)) + RANDOM % 11))
  echo "Transient Gradle download failure. Retrying in ${delay}s." >&2
  sleep "$delay"
done
