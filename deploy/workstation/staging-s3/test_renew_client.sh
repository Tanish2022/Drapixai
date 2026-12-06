#!/usr/bin/env bash
# Offline only. Throwaway certificates, a mock refresh service, and a private temporary directory.
set -euo pipefail
source "$(dirname -- "$0")/renew-client.sh"
umask 077
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
cd "$fixture"

openssl req -new -x509 -newkey rsa:2048 -nodes -days 60 -subj /CN=FixtureAuthority \
  -keyout ca.key -out ca.pem 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj "/$subject" -keyout machine.key -out machine.req 2>/dev/null
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'extendedKeyUsage=clientAuth' 'keyUsage=critical,digitalSignature' > leaf.ext
issue_fixture() {
  openssl x509 -req -in "$1" -CA ca.pem -CAkey ca.key -set_serial "$2" -days "$3" \
    -extfile leaf.ext -out "$4" >/dev/null 2>&1
}
issue_fixture machine.req 10 10 old.crt
issue_fixture machine.req 20 28 new.crt
ca_pin=$(cert_sha ca.pem)
spki=$(public_key_sha old.crt)
validate_leaf old.crt new.crt ca.pem "$ca_pin" "$spki"

refuses() {
  if (validate_leaf "$@") > /dev/null 2>&1; then
    echo "Unexpectedly accepted certificate fixture $2" >&2
    exit 1
  fi
}
issue_fixture machine.req 30 15 short.crt
issue_fixture machine.req 40 45 long.crt
refuses old.crt short.crt ca.pem "$ca_pin" "$spki"
refuses old.crt long.crt ca.pem "$ca_pin" "$spki"
refuses old.crt new.crt ca.pem bad-pin "$spki"
refuses old.crt new.crt ca.pem "$ca_pin" bad-spki
openssl req -new -key machine.key -subj /CN=OtherHost -out wrong-subject.req
issue_fixture wrong-subject.req 50 28 wrong-subject.crt
refuses old.crt wrong-subject.crt ca.pem "$ca_pin" "$spki"
openssl req -new -newkey rsa:2048 -nodes -subj "/$subject" -keyout other.key -out other.req 2>/dev/null
issue_fixture other.req 60 28 other.crt
refuses old.crt other.crt ca.pem "$ca_pin" "$spki"
openssl req -new -x509 -newkey rsa:2048 -nodes -days 60 -subj /CN=OtherFixtureAuthority \
  -keyout other-ca.key -out other-ca.pem 2>/dev/null
openssl x509 -req -in machine.req -CA other-ca.pem -CAkey other-ca.key -set_serial 70 -days 28 \
  -extfile leaf.ext -out wrong-issuer.crt 2>/dev/null
refuses old.crt wrong-issuer.crt ca.pem "$ca_pin" "$spki"

identity="$fixture/identity"
work="$identity/renewal"
mkdir -p "$work"
cp old.crt "$work/previous.crt"
cp old.crt "$identity/client.crt"
systemctl() {
  [[ "$*" == "restart drapixai-staging-s3-refresh.service" ]] || return 1
  echo refreshed > "$fixture/mock-refresh"
}
status=0
(
  rollback=1
  trap on_exit EXIT
  publish_cert "$fixture/new.crt"
  cmp -- "$fixture/new.crt" "$identity/client.crt"
  exit 1   # Simulated scope probe failure
) || status=$?
[[ $status == 1 && -f "$fixture/mock-refresh" ]]
cmp -- "$fixture/old.crt" "$identity/client.crt"
cmp -- "$fixture/old.crt" "$work/previous.crt"
echo 'PASS offline certificate controls and rollback'
