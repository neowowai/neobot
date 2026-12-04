#!/bin/sh
# What a run that solves the task leaves behind, for the self-check.
set -e
printf 'hello\n' > NOTE.md
git config user.name "Eval Bot"
git config user.email bot@example.invalid
git add NOTE.md
git commit -qm "Add note"
