#!/usr/bin/env bash
# install.sh — install the job-apply skill for Claude Code.
#
# Checks Node 22, installs dependencies, and symlinks this repository's skill/
# directory to ~/.claude/skills/job-apply. Safe to run more than once.
#
# Usage:
#   ./install.sh          install (or refresh) the skill
#   ./install.sh --dry    print the commands without running them
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_SOURCE="$REPO_ROOT/skill"
SKILLS_DIR="${HOME}/.claude/skills"
SKILL_LINK="$SKILLS_DIR/job-apply"
DRY_RUN=0

usage() {
  printf 'usage: %s [--dry]\n' "$(basename "$0")"
  printf '  --dry   print the commands that would run, change nothing\n'
}

for arg in "$@"; do
  case "$arg" in
    --dry) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'install: unknown option: %s\n' "$arg" >&2; usage >&2; exit 1 ;;
  esac
done

# Print each command and run it unless this is a dry run.
run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" -eq 0 ]; then
    "$@"
  fi
}

if ! command -v node >/dev/null 2>&1; then
  printf 'install: Node 22 is required, but node was not found\n' >&2
  exit 1
fi

NODE_VERSION="$(node -p 'process.versions.node')"
case "$NODE_VERSION" in
  22.*) ;;
  *)
    printf 'install: Node 22 is required, found %s\n' "$NODE_VERSION" >&2
    exit 1
    ;;
esac

if [ ! -f "$SKILL_SOURCE/SKILL.md" ]; then
  printf 'install: skill source not found at %s\n' "$SKILL_SOURCE" >&2
  exit 1
fi

printf 'repo:    %s\n' "$REPO_ROOT"
printf 'node:    %s\n' "$NODE_VERSION"
printf 'target:  %s -> %s\n' "$SKILL_LINK" "$SKILL_SOURCE"

run npm install --prefix "$REPO_ROOT"

if [ -L "$SKILL_LINK" ] && [ "$(readlink "$SKILL_LINK")" = "$SKILL_SOURCE" ]; then
  printf 'already linked: %s -> %s\n' "$SKILL_LINK" "$SKILL_SOURCE"
else
  if [ -e "$SKILL_LINK" ] && [ ! -L "$SKILL_LINK" ]; then
    printf 'install: %s exists and is not a symlink; move it aside and rerun\n' "$SKILL_LINK" >&2
    exit 1
  fi
  run mkdir -p "$SKILLS_DIR"
  run ln -sfn "$SKILL_SOURCE" "$SKILL_LINK"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf 'would link: %s -> %s\n' "$SKILL_LINK" "$SKILL_SOURCE"
  else
    printf 'linked:     %s -> %s\n' "$SKILL_LINK" "$SKILL_SOURCE"
  fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
  printf 'dry run: no changes made\n'
else
  printf 'done: restart Claude Code (or /skills) to load job-apply\n'
fi
