#!/usr/bin/env bash
set -euo pipefail
if [[ ! -x /usr/bin/ffmpeg ]]; then
  sudo apt-get -o Acquire::Retries=3 update
  # The hosted runner is discarded after this job and has no services to restart.
  sudo NEEDRESTART_SUSPEND=1 apt-get -o Acquire::Retries=3 install --no-install-recommends -y ffmpeg
fi
test -x /usr/bin/ffmpeg
ffprobe -version
