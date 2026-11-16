#!/usr/bin/env bash
# Runs the relay's end-to-end test against a local anvil fork of X Layer mainnet on port 8546:
# start the fork, open the free path on it, run test/fork, stop the fork by PID.
# Every transaction here goes to the fork only. Port 8545 and chain 196 itself are never touched.
set -euo pipefail

PKG="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$PKG/.fork-logs"
FORK=http://127.0.0.1:8546
UPSTREAM=https://xlayerrpc.okx.com
FAB=0x223A525F6C129A56049e91f1469E41474a0E9528
DEPLOYER=0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01
BEM=0x60e62Efa9405d6873C5deaBD4E6CC91c25363952
# An address holding BEM on mainnet. Impersonated on the fork only.
BEM_HOLDER=0x571d447f4f24688ec35ccf07f1d6993655f6af15
# The relay's address (public). Its key stays in packages/relay/.dev.vars and is never read here.
RELAY=0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c

mkdir -p "$LOGS"

if cast chain-id --rpc-url "$FORK" >/dev/null 2>&1; then
  echo "something already answers on port 8546; refusing to start a second node" >&2
  exit 1
fi

anvil --fork-url "$UPSTREAM" --port 8546 --chain-id 196 --retries 10 --fork-retry-backoff 1000 \
  --compute-units-per-second 150 >"$LOGS/anvil.log" 2>&1 &
ANVIL_PID=$!
echo "anvil started, pid $ANVIL_PID"

stop_anvil() {
  if kill -0 "$ANVIL_PID" 2>/dev/null; then
    kill "$ANVIL_PID" 2>/dev/null || true
    sleep 1
    if kill -0 "$ANVIL_PID" 2>/dev/null; then
      WINPID=$(cat "/proc/$ANVIL_PID/winpid" 2>/dev/null || true)
      [ -n "$WINPID" ] && taskkill //PID "$WINPID" //F >/dev/null 2>&1 || true
    fi
  fi
  echo "anvil pid $ANVIL_PID stopped"
}
trap stop_anvil EXIT

for _ in $(seq 1 90); do
  if [ "$(cast chain-id --rpc-url "$FORK" 2>/dev/null || true)" = "196" ]; then break; fi
  sleep 1
done
[ "$(cast chain-id --rpc-url "$FORK")" = "196" ] || { echo "fork did not come up" >&2; exit 1; }
echo "fork block $(cast block-number --rpc-url "$FORK"), chain id 196"

send_as() {
  local from=$1
  shift
  cast send "$@" --from "$from" --unlocked --rpc-url "$FORK" --json >/dev/null
}

cast rpc anvil_impersonateAccount "$DEPLOYER" --rpc-url "$FORK" >/dev/null
cast rpc anvil_setBalance "$DEPLOYER" 0x8AC7230489E80000 --rpc-url "$FORK" >/dev/null
send_as "$DEPLOYER" "$FAB" "setRelay(address)" "$RELAY"
send_as "$DEPLOYER" "$FAB" "setDailyFreeCap(uint64)" 10
send_as "$DEPLOYER" "$FAB" "fundOkbFloat()" --value 0.01ether

cast rpc anvil_impersonateAccount "$BEM_HOLDER" --rpc-url "$FORK" >/dev/null
cast rpc anvil_setBalance "$BEM_HOLDER" 0xDE0B6B3A7640000 --rpc-url "$FORK" >/dev/null
send_as "$BEM_HOLDER" "$BEM" "transfer(address,uint256)" "$FAB" 10000000

# 0.01 OKB for the relay's gas.
cast rpc anvil_setBalance "$RELAY" 0x2386F26FC10000 --rpc-url "$FORK" >/dev/null

echo "on the fork: relay $(cast call "$FAB" 'relay()(address)' --rpc-url "$FORK")"
echo "on the fork: dailyFreeCap $(cast call "$FAB" 'dailyFreeCap()(uint64)' --rpc-url "$FORK")"
echo "on the fork: okbFloat $(cast call "$FAB" 'okbFloat()(uint256)' --rpc-url "$FORK")"
echo "on the fork: Fab BEM $(cast call "$BEM" 'balanceOf(address)(uint256)' "$FAB" --rpc-url "$FORK")"
echo "on the fork: relay balance $(cast balance "$RELAY" --rpc-url "$FORK")"
echo "on the fork: relay nonce $(cast nonce "$RELAY" --rpc-url "$FORK")"

cd "$PKG"
FORK_RPC_URL="$FORK" npx vitest run --config vitest.fork.config.ts 2>&1 | tee "$LOGS/fork-e2e.log"
STATUS=${PIPESTATUS[0]}

echo "after: relay nonce $(cast nonce "$RELAY" --rpc-url "$FORK"), relay balance $(cast balance "$RELAY" --rpc-url "$FORK")"
exit "$STATUS"
