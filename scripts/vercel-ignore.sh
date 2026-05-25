#!/usr/bin/env bash
# Vercel Ignored Build Step — skip builds for docs-only changes since last successful deploy.
# Fixes parking-lot (ag): the prior inline `git diff HEAD^ HEAD` only inspected the head
# commit and silently skipped multi-commit pushes where the head was docs-only but earlier
# commits contained feature code.
set -euo pipefail

# Defensive: if VERCEL_GIT_PREVIOUS_SHA is unset/empty (first deploy, force-push edge case,
# or the known Vercel reliability gap where the var sometimes doesn't populate), default to
# BUILD. Wasting a build is always safer than silently skipping a feature ship.
if [ -z "${VERCEL_GIT_PREVIOUS_SHA:-}" ]; then
  echo "[vercel-ignore] VERCEL_GIT_PREVIOUS_SHA unset — building (safe default)"
  exit 1
fi

# Cumulative diff against last successful deploy, excluding docs/config paths.
if git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- \
    ':(exclude)*.md' \
    ':(exclude)docs/**' \
    ':(exclude)DOCS BIG/docs/**' \
    ':(exclude)04-specs/**' \
    ':(exclude)CHANGELOG.md' \
    ':(exclude).github/**'; then
  echo "[vercel-ignore] no non-excluded changes since $VERCEL_GIT_PREVIOUS_SHA — skipping"
  exit 0
else
  echo "[vercel-ignore] non-excluded changes detected since $VERCEL_GIT_PREVIOUS_SHA — building"
  exit 1
fi
