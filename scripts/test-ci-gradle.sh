#!/usr/bin/env bash
set -euo pipefail
runner="$(cd "$(dirname "$0")" && pwd)/ci-gradle.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
export PATH="$work:$PATH"
cat > ./sleep <<'SH'
#!/usr/bin/env bash
echo "$1" >> delays
SH
cat > gradlew <<'SH'
#!/usr/bin/env bash
echo "$*" >> calls
if [[ -f success-after-one && -s delays ]]; then exit 0; fi
cat failure >&2
exit 17
SH
chmod +x sleep gradlew

check() {
  local status=0
  : > calls
  : > delays
  "$runner" check bootJar > output 2>&1 || status=$?
  if [[ $status != "$1" || $(wc -l < calls) != "$2" ]]; then
    cat output >&2
    exit 1
  fi
  grep -q 'check bootJar$' calls
}

cat > failure <<'LOG'
* What went wrong:
Execution failed for task ':compileJava'.
> Could not resolve all files for configuration ':compileClasspath'.
   > Could not GET 'https://repo.maven.apache.org/example'. Received status code 429 from server: Too Many Requests
* Try:
LOG
check 17 3
mapfile -t delay < delays
(( delay[0] >= 30 && delay[0] <= 40 && delay[1] >= 60 && delay[1] <= 70 ))
touch success-after-one
check 0 2
cat >> failure <<'LOG'
* What went wrong:
Execution failed for task ':test'.
> There were failing tests.
LOG
check 17 1
printf '%s\n' '* What went wrong:' "Could not GET 'example'. Received status code 404 from server: Not Found" > failure
check 17 1
echo 'Compilation failed' > failure
check 17 1
