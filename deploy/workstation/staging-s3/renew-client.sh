#!/usr/bin/env bash
# Run a reviewed, root-owned copy with sudo. Inputs are public files readable by drapixai.
# Usage: sudo /usr/local/sbin/drapixai-renew-staging-client NEW.pem ca-public.pem probe.sh
# Keep the SSH session open for the full 15-minute credential renewal probe.
set -euo pipefail

ca_sha256=448eb8f51758ebb52f12e8a986a92e9456957cce818b0ea24302fac5e90012da
probe_sha256=39d27b02bd09533e5fb0af05574020c44cbcb9cd12bf50705650670fa3f475f4
subject=CN=DrapixAI-CpuStaging-Linux-antpc
service=drapixai-staging-s3-refresh.service
identity=/etc/drapixai/staging-s3

die() { printf 'Renewal stopped: %s\n' "$*" >&2; exit 1; }
file_sha() { sha256sum | cut -d' ' -f1; }
cert_sha() { openssl x509 -in "$1" -outform DER | file_sha; }
public_key_sha() {
  openssl x509 -in "$1" -pubkey -noout | openssl pkey -pubin -outform DER | file_sha
}
expires() { date -u -d "$(openssl x509 -in "$1" -noout -enddate | cut -d= -f2-)" +%s; }

validate_leaf() {
  local old=$1 new=$2 ca=$3 expected_ca=$4 expected_spki=$5 old_end new_end
  [[ $(cert_sha "$ca") == "$expected_ca" ]] || die 'unexpected CA fingerprint'
  openssl verify -no-CAfile -no-CApath -no-CAstore -purpose sslclient -trusted "$ca" "$new" >/dev/null ||
    die 'candidate failed issuer, validity or client-purpose checks'
  [[ $(openssl x509 -in "$new" -noout -subject -nameopt RFC2253) == "subject=$subject" ]] ||
    die 'unexpected client subject'
  openssl x509 -in "$new" -noout -ext basicConstraints | grep -Eq '^[[:space:]]*CA:FALSE[[:space:]]*$' ||
    die 'end-entity certificate required'
  openssl x509 -in "$new" -noout -ext extendedKeyUsage | grep -Eq '^[[:space:]]*TLS Web Client Authentication[[:space:]]*$' ||
    die 'client authentication certificate required'
  openssl x509 -in "$new" -noout -ext keyUsage | grep -Eq '^[[:space:]]*Digital Signature[[:space:]]*$' ||
    die 'digital signature usage required'
  [[ $(public_key_sha "$new") == "$expected_spki" && $(public_key_sha "$old") == "$expected_spki" ]] ||
    die 'workstation public key mismatch'
  old_end=$(expires "$old")
  new_end=$(expires "$new")
  openssl x509 -in "$old" -noout -checkend 1200 >/dev/null ||
    die 'previous certificate cannot cover the rollback window'
  (( new_end >= old_end + 7*86400 )) || die 'replacement must add at least seven days'
  (( new_end <= $(date -u +%s) + 30*86400 )) || die 'replacement exceeds the 30-day staging certificate lifetime'
}

publish_cert() {
  # Both paths are on the same filesystem in the private identity directory.
  install -m 0644 -- "$1" "$work/publish.crt" &&
  mv -fT -- "$work/publish.crt" "$identity/client.crt"
}

on_exit() {
  local status=$?
  trap - EXIT HUP INT TERM
  if (( rollback )); then
    printf 'Restoring previous certificate from %s\n' "$work/previous.crt" >&2
    if publish_cert "$work/previous.crt" && systemctl restart "$service"; then
      printf 'Previous certificate restored and refresh succeeded.\n' >&2
    else
      printf 'Rollback or credential refresh failed. Inspect %s and the systemd journal.\n' "$work" >&2
    fi
    exit 1
  fi
  exit "$status"
}

main() {
  [[ $# == 3 && $EUID == 0 ]] || die 'use sudo with a candidate PEM, CA PEM and original probe.sh'
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
  unset BASH_ENV ENV OPENSSL_CONF OPENSSL_MODULES DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG
  umask 077
  local component input output spki
  for component in /etc/drapixai "$identity"; do
    [[ -d $component && ! -L $component && $(stat -c '%u' "$component") == 0 ]] ||
      die 'untrusted identity directory'
    (( (8#$(stat -c '%a' "$component") & 0022) == 0 )) || die 'writable identity directory'
  done
  [[ $(stat -c '%u:%g:%a' "$identity") == 0:0:700 ]] || die 'unsafe identity permissions'
  for component in "$identity/client.crt" "$identity/client.key"; do
    [[ -f $component && ! -L $component && $(stat -c '%u:%g' "$component") == 0:0 ]] ||
      die 'untrusted identity file'
  done
  [[ $(stat -c '%a' "$identity/client.key") =~ ^(400|600)$ ]] || die 'unsafe private key mode'
  (( (8#$(stat -c '%a' "$identity/client.crt") & 0022) == 0 )) || die 'unsafe certificate mode'
  systemctl is-active --quiet drapixai-staging-s3-refresh.timer || die 'refresh timer is inactive'
  exec 9<"$identity"
  flock -n 9 || die 'another renewal is active'
  work=$(mktemp -d -- "$identity/renewal-XXXXXXXX")
  echo "Protected renewal record: $work"
  # Read untrusted source paths with the ordinary user's rights and a byte cap. All
  # parsing/execution below uses only immutable-to-that-user copies in the root directory.
  for output in candidate.input ca.input probe.sh; do
    input=$1
    shift
    runuser -u drapixai -- timeout 5s head -c 32769 -- "$input" > "$work/$output"
    (( $(stat -c '%s' "$work/$output") <= 32768 )) || die 'public input exceeds limit'
  done
  [[ $(file_sha < "$work/probe.sh") == "$probe_sha256" ]] || die 'unexpected scope probe'
  openssl x509 -in "$work/candidate.input" -out "$work/candidate.pem"
  # Canonicalize a single authority certificate; do not trust appended PEM roots.
  openssl x509 -in "$work/ca.input" -out "$work/ca.pem"
  spki=$(openssl pkey -in "$identity/client.key" -pubout -outform DER | file_sha)
  validate_leaf "$identity/client.crt" "$work/candidate.pem" "$work/ca.pem" "$ca_sha256" "$spki"
  install -m 0600 -- "$identity/client.crt" "$work/previous.crt"
  # Install the rollback handler before the atomic rename, including signal exits.
  rollback=1
  trap on_exit EXIT
  trap 'exit 1' HUP INT TERM
  publish_cert "$work/candidate.pem"
  systemctl restart "$service"
  timeout --kill-after=15s 20m /bin/bash "$work/probe.sh" full
  rollback=0
  openssl x509 -in "$identity/client.crt" -noout -subject -serial -enddate
  echo "Workstation refresh and scoped storage probe passed. Rollback copy: $work/previous.crt"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
