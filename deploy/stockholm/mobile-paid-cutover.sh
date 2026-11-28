#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 3 || ! $2 =~ ^/[a-zA-Z0-9_/-]+$ || $2 == *..* || ! $3 =~ ^[a-f0-9]{40}$ ]]; then
  printf 'Usage: %s PHASE STAGED_RELEASE_DIRECTORY REVISION\n' "$0" >&2
  exit 2
fi
phase=$1
revision=$3
if [[ $(cat /sys/devices/virtual/dmi/id/board_asset_tag) != i-0b608f6472205b337 ]]; then
  printf 'The paid preview requires the existing Stockholm instance.\n' >&2
  exit 1
fi

cd -- "$2"
[[ $(<revision.txt) == "$revision" ]]
sha256sum --check --strict SHA256SUMS.txt
base=/etc/agus-ai/runtime.env
runtime=/etc/agus-ai/mobile-paid-runtime.env
compose=(docker compose --project-name agus-ai --env-file release.env -f compose.yml -f compose.campaign-settlement.yml)
export AGUS_AI_RUNTIME_ENV="$runtime"

confirm_stopped() {
  local running
  running=$(docker ps --filter label=com.docker.compose.project=agus-ai --format '{{.ID}}')
  if [[ -n $running ]]; then
    printf 'The AGUS Stockholm stack is still running.\n' >&2
    exit 1
  fi
}

case "$phase" in
  prepare)
    confirm_stopped
    python3 -c '
import json, os, pathlib, re, stat, sys

base, candidate = map(pathlib.Path, sys.argv[1:])
if base.is_symlink() or not stat.S_ISREG(base.stat().st_mode) or stat.S_IMODE(base.stat().st_mode) not in (0o400, 0o600):
    raise SystemExit("The existing Stockholm runtime file must be private and operator-managed.")
bindings = json.load(sys.stdin)
expected = {
    "AGUS_PRODUCT_PILOT", "AGUS_NATIVE_PHYSICAL_PREVIEW", "AGUS_NATIVE_PHYSICAL_DEVNET",
    "AGUS_PILOT_MEMBER_IDS", "AGUS_PILOT_REVIEWER_IDS", "AGUS_NATIVE_MANIFEST_PKCS8",
    "AGUS_NATIVE_REVIEWED_BUILDS",
}
if set(bindings) != expected or any(not isinstance(value, str) or not value or re.search(r"[\r\n\x00]", value) for value in bindings.values()):
    raise SystemExit("Invalid paid preview inputs.")
lines = base.read_text().splitlines()
values = {}
for line in lines:
    key, sep, value = line.partition("=")
    if sep and key in expected:
        if key in values or value not in ("", "0", bindings[key]):
            raise SystemExit("Existing preview bindings require operator reconciliation before cutover.")
        values[key] = value
original = dict(line.split("=", 1) for line in lines if re.match(r"^[A-Z_][A-Z_0-9]*=", line))
if original.get("AGUS_PUBLIC_ORIGIN") != "https://agusai.grindcity.app" or original.get("AGUS_SETTLEMENT_ENABLED") != "0":
    raise SystemExit("Preserve the existing AGUS origin and the dedicated settlement setting.")
preserved = [line for line in lines if line.partition("=")[0] not in expected]
prepared = "\n".join([*preserved, *(f"{key}={bindings[key]}" for key in sorted(bindings)), ""])
if candidate.exists():
    if candidate.is_symlink() or candidate.stat().st_mode & 0o077 or candidate.read_text() != prepared:
        raise SystemExit("An existing paid runtime file differs from this release.")
else:
    fd = os.open(candidate, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as output:
        output.write(prepared)
' "$base" "$runtime"
    if ! docker image inspect "agus-ai-api:$revision" "agus-ai-web:$revision" >/dev/null 2>&1; then
      bash stockholm/stage-release.sh "$2" "$revision"
    fi
    bash stockholm/verify-settlement-stage.sh "$2" "$revision"
    ;;
  start)
    confirm_stopped
    bash stockholm/verify-settlement-stage.sh "$2" "$revision"
    "${compose[@]}" up --detach --wait --wait-timeout 100
    curl --fail --silent --show-error --max-time 8 http://127.0.0.1:4174/health |
      python3 -c 'import json,sys; state=json.load(sys.stdin); assert state == {"ok": True, "persistence": "postgres"}'
    python3 -c '
import json, re, sys, urllib.request

try:
    probe = json.load(sys.stdin)
    if set(probe) != {"token", "publisherId"} or not re.fullmatch(r"[a-zA-Z0-9_-]{43}", probe["token"]):
        raise ValueError()
    def read(route):
        request = urllib.request.Request("http://127.0.0.1:4174/api/v1" + route,
                                         headers={"Authorization": "Bearer " + probe["token"]})
        with urllib.request.urlopen(request, timeout=8) as response:
            return json.load(response)
    if read("/auth/me")["user"]["id"] != probe["publisherId"]:
        raise ValueError()
    network = read("/campaigns")["fundingNetwork"]
    if (network["cluster"], network["genesis"], network["mint"], network["decimals"]) != (
        "devnet", "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
        "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", 6,
    ):
        raise ValueError()
except (ValueError, KeyError, TypeError, OSError):
    raise SystemExit("Existing publisher session or Devnet funding route failed on loopback. Keep the public route paused.")
'
    ;;
  stop)
    "${compose[@]}" run --rm --no-deps -T api node --input-type=module - <<'JS'
import pg from './services/control-plane/node_modules/pg/lib/index.js';
const pool = new pg.Pool({ connectionString: process.env.AGUS_DATABASE_URL, connectionTimeoutMillis: 5000 });
try {
  const { rows: [{ data }] } = await pool.query('SELECT data FROM agus_control_state WHERE id=1');
  const rows = key => Object.values(data[key] ?? {});
  const unsettled = rows('compensation').some(item => item.amountAtoms && item.payout?.state !== 'finalized');
  const funded = rows('campaigns').some(item => item.escrow?.funding && !['finalized', 'empty'].includes(item.escrow.refund?.state));
  const running = rows('nativeLeases').some(item => ['active', 'cleanup_pending', 'stopping'].includes(item.state))
    || rows('runs').some(item => ['reserved', 'preparing', 'running', 'awaiting_approval', 'stopping', 'verifying'].includes(item.state));
  if (unsettled || funded || running) throw new Error('Drain AGUS work, refunds and payouts before stopping Stockholm.');
} finally {
  await pool.end();
}
JS
    "${compose[@]}" stop
    confirm_stopped
    ;;
  confirm-stopped)
    confirm_stopped
    ;;
  *) exit 2 ;;
esac
