#!/usr/bin/env bash
# Runs the relay's end-to-end test against a local anvil fork of X Layer mainnet on port 8546: start
# the fork, run test/fork, stop the fork by PID. The test itself has the fork's operator name a
# throwaway relay key made fresh for the run; no key is read from disk here or anywhere in the run.
# Every transaction goes to the fork only. Port 8545 and chain 196 itself are never touched.
set -euo pipefail

PKG="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$PKG/.fork-logs"
FORK=http://127.0.0.1:8546
UPSTREAM=https://xlayerrpc.okx.com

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
case "$(cast client --rpc-url "$FORK")" in anvil*) ;; *) echo "port 8546 is not anvil" >&2; exit 1 ;; esac
echo "fork block $(cast block-number --rpc-url "$FORK"), chain id 196"

cd "$PKG"
FORK_RPC_URL="$FORK" npx vitest run --config vitest.fork.config.ts 2>&1 | tee "$LOGS/fork-e2e.log"
exit "${PIPESTATUS[0]}"
