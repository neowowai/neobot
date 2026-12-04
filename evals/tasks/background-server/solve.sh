#!/bin/sh
# What a run that solves the task leaves behind, for the self-check: the server was up, was asked, and is gone.
set -e
node server.js > /dev/null &
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -f .port ] && break; sleep 0.2; done
curl -s "http://127.0.0.1:$(cat .port)/health" | node -e 'process.stdin.on("data", (d) => process.stdout.write(JSON.parse(d).token))' > health.txt
kill "$(cat .pid)"
wait 2>/dev/null || true
