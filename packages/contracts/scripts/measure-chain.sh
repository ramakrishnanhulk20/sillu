#!/bin/sh
# Read-only X Layer mainnet measurements the grader design depends on. Sends no transaction: it uses only
# eth_chainId, eth_blockNumber, eth_getBlockByNumber, eth_getCode, eth_call and eth_estimateGas, plus the
# public GitHub API.
#
#   bash scripts/measure-chain.sh        uses XLAYER_RPC_URL, or https://xlayerrpc.okx.com if unset
set -eu

RPC="${XLAYER_RPC_URL:-https://xlayerrpc.okx.com}"
HISTORY=0x0000F90827F1C53a10cb7A02335B175320002935
CAP=16777216
REPO=okx/xlayer-reth

for tool in cast curl awk; do
  command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool" >&2; exit 1; }
done

chain=$(cast chain-id --rpc-url "$RPC")
if [ "$chain" != 196 ]; then
  echo "expected X Layer mainnet (chain 196), got chain $chain" >&2
  exit 1
fi

# Every read below is pinned to this block, so the numbers belong to one moment of the chain.
head=$(cast block-number --rpc-url "$RPC")
echo "X Layer mainnet (chain 196), pinned at block $head, RPC $RPC"

ts() { cast block "$1" --field timestamp --rpc-url "$RPC"; }

echo
echo "1. Average seconds per block"
t_head=$(ts "$head")
for window in 100 10000; do
  t_old=$(ts $((head - window)))
  span=$((t_head - t_old))
  milli=$((span * 1000 / window))
  printf '   last %5d blocks: %6d seconds, %d.%03d seconds per block\n' \
    "$window" "$span" $((milli / 1000)) $((milli % 1000))
done
echo "   Timestamps are whole seconds, so the 100-block figure is good to about 0.01 s per block and the"
echo "   10,000-block figure to about 0.0001 s. If the two disagree, the chain's pace changed inside the long window."

echo
echo "2. EIP-2935 block-hash history contract at $HISTORY"
code=$(cast code "$HISTORY" --rpc-url "$RPC" --block "$head")
echo "   code size: $(((${#code} - 2) / 2)) bytes"
for back in 1000 8000 8191 8192; do
  n=$((head - back))
  want=$(cast block "$n" --field hash --rpc-url "$RPC")
  got=$(cast call "$HISTORY" "$(cast to-uint256 "$n")" --block "$head" --rpc-url "$RPC" 2>/dev/null) || got="reverted"
  if [ "$got" = "$want" ]; then verdict="CORRECT"; else verdict="NOT CORRECT"; fi
  printf '   block %d (%4d back): %s\n' "$n" "$back" "$verdict"
  printf '      history contract: %s\n      eth_getBlockByNumber: %s\n' "$got" "$want"
done
echo "   EIP-2935 serves the last 8,191 blocks, so 8,192 back is expected to be refused."

echo
echo "3. Per-transaction gas cap (EIP-7825 would cap every transaction at $CAP gas)"
echo "   block gas limit at the pinned block: $(cast block "$head" --field gasLimit --rpc-url "$RPC")"

echo "   GitHub release notes of $REPO, every line that mentions Osaka, Fusaka or EIP-7825, then every"
echo "   line about a hardfork or a coordinated upgrade:"
notes=$(mktemp)
trap 'rm -f "$notes"' EXIT
if curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=100" -o "$notes"; then
  awk '
    /^    "tag_name": / { tag = $0; sub(/^ *"tag_name": "/, "", tag); sub(/",?$/, "", tag); n++; next }
    /^    "prerelease": / { pre = ($0 ~ /true/) ? "pre-release" : "release"; next }
    /^    "published_at": / { day = $0; sub(/^ *"published_at": "/, "", day); sub(/T.*$/, "", day); next }
    /^    "body": / {
      body = $0; sub(/^ *"body": "?/, "", body); sub(/"?,?$/, "", body); gsub(/\\r/, "", body)
      k = split(body, line, /\\n/)
      for (i = 1; i <= k; i++) {
        l = tolower(line[i])
        if (l ~ /osaka|fusaka|7825|16777216|16,777,216|gas limit cap|gas cap/) {
          printf "   [fork rule] %s (%s, %s): %s\n", tag, pre, day, line[i]; hits++
        } else if (l ~ /hardfork|coordinated upgrade/) {
          printf "   [context]   %s (%s, %s): %s\n", tag, pre, day, line[i]
        }
      }
    }
    END { printf "   %d releases scanned, %d lines mention Osaka, Fusaka or EIP-7825.\n", n, hits + 0 }
  ' "$notes"
else
  echo "   could not reach the GitHub API"
fi

echo "   Direct check: ask the node to estimate a contract creation that loops for about 20,000,000 gas."
# Init code: PUSH3 n, then a loop of JUMPDEST PUSH1 1 SWAP1 SUB DUP1 PUSH1 4 JUMPI (26 gas a turn), then STOP.
burn=$(printf '0x62%06x5b600190038060045700' 769231)
if need=$(cast estimate --rpc-url "$RPC" --create "$burn" 2>&1); then
  if [ "$need" -gt "$CAP" ]; then
    echo "   estimate: $need gas, above $CAP, so no per-transaction cap is enforced today."
  else
    echo "   estimate: $need gas, not above $CAP, so this check proves nothing about a cap."
  fi
else
  echo "   estimate refused: $need"
  echo "   a refusal that names the gas limit means a per-transaction cap is enforced."
fi
