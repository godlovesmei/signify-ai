#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_ENV="${1:-staging}"
case "$TARGET_ENV" in
  staging|preview) DEPLOY_FLAGS=() ;;
  production|prod) DEPLOY_FLAGS=(--prod) ;;
  *) printf 'Use staging or production.\n' >&2; exit 1 ;;
esac
if [[ "$TARGET_ENV" == production || "$TARGET_ENV" == prod ]]; then
  if [[ "${CONFIRM_PROD_DEPLOY:-0}" != 1 ]]; then
    printf 'Production requires CONFIRM_PROD_DEPLOY=1.\n' >&2; exit 1
  fi
fi
AUTH_FLAGS=()
if [[ -n "${VERCEL_TOKEN:-}" ]]; then
  AUTH_FLAGS=(--token "$VERCEL_TOKEN")
elif [[ "${CI:-false}" == true ]]; then
  printf 'CI requires VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID.\n' >&2
  exit 1
fi
if [[ "${CI:-false}" == true && ( -z "${VERCEL_ORG_ID:-}" || -z "${VERCEL_PROJECT_ID:-}" ) ]]; then
  printf 'CI requires VERCEL_ORG_ID and VERCEL_PROJECT_ID.\n' >&2
  exit 1
fi
cd "$ROOT_DIR"
exec npx --yes vercel@68.7.0 deploy --yes --local-config "$ROOT_DIR/vercel.json" "${DEPLOY_FLAGS[@]}" "${AUTH_FLAGS[@]}"
