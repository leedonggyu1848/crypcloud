#!/usr/bin/env bash
set -euo pipefail
if [[ ! -x /usr/bin/ffmpeg ]]; then
  sudo apt-get -o Acquire::Retries=3 update
  sudo apt-get -o Acquire::Retries=3 install --no-install-recommends -y ffmpeg
fi
ffprobe -version
