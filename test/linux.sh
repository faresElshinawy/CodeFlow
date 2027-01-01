#!/bin/sh
# All tests on a clean Ubuntu with Ubuntu's own PHP, which is put together differently from PHP on Windows. Needs Docker.
# sh test/linux.sh
here=$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))
MSYS_NO_PATHCONV=1 docker run --rm -v "$here:/src:ro" "${1:-ubuntu:24.04}" sh -c '
set -e
apt-get update -qq > /dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq php-cli git nodejs > /dev/null 2>&1
mkdir /work; cp -r /src/extension /src/test /work; cd /work
echo "$(. /etc/os-release; echo "$PRETTY_NAME"), $(php -r "echo PHP_VERSION;"), Node $(node -v)"
node --test test/clarimap.test.js > out.txt 2>&1 || true
grep -E "^not ok|^  error:|^# (tests|pass|fail)" out.txt
grep -q "^# fail 0" out.txt'
