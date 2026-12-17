#!/usr/bin/env bash
# Run the held-out tasks on both toolsets as one job that cleans up after itself:
# start the v1 and v2 servers, run the bench into LOG (resumable), then stop the servers.
#   MODEL=gemini-3.1-flash-lite TH_BATCH=final-flash bash scripts/heldout.sh runs/final-flash-heldout.jsonl
#   TASKS=all MODEL=gemini-3.1-flash-lite TH_BATCH=final-flash bash scripts/heldout.sh runs/final-flash-original.jsonl
set -u
cd "$(dirname "$0")/.."
LOG=${1:-runs/final-gemma-2026-12-17-01-57.jsonl}
MODEL=${MODEL:-gemma-4-26b-a4b-it}
BATCH=${TH_BATCH:-final-gemma}
TASKS=${TASKS:-heldout}
TOOLSET_VERSION=1.0.0 npm run server > runs/server-v1.log 2>&1 & S1=$!
TOOLSET_VERSION=2.0.0 npm run server > runs/server-v2.log 2>&1 & S2=$!
trap 'kill $S1 $S2 2>/dev/null; for p in 8787 8788; do pid=$(netstat -ano | awk -v p=":$p" "\$2 ~ p\"\$\" && /LISTENING/ {print \$5; exit}"); [ -n "$pid" ] && taskkill //PID $pid //F //T >/dev/null 2>&1; done' EXIT
for i in $(seq 1 60); do
  curl -sf localhost:8787/healthz >/dev/null && curl -sf localhost:8788/healthz >/dev/null && break
  sleep 2
done
TH_BATCH=$BATCH npm run bench -- --toolsets 1,2 --harnesses loop,aisdk,mastra --tasks "$TASKS" \
  --model "$MODEL" --resume "$LOG" 2>&1 | grep --line-buffered -v "npm notice\|\[LLM\]"
