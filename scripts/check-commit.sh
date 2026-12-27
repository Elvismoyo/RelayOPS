#!/usr/bin/env bash
# Inspect the Git index. A local .env stays local, even when tests need it.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

git ls-files --cached -z > "$tmp/files"
if [[ ! -s "$tmp/files" ]]; then
  echo "Stage your source files before running the check." >&2
  exit 1
fi

shopt -s nocasematch
while IFS= read -r -d '' path; do
  case "/$path" in
    */node_modules/*|*/dist/*|*/coverage/*|*/.firebase/*|*/.cache/*|*/secrets/*|*/.ssh/*)
      echo "Remove the generated or private directory from the index." >&2; exit 1 ;;
  esac
  case "${path##*/}" in
    .env.example) ;;
    .env|.env.*|*.env|.dev.vars*|.firebaserc|.npmrc|.pgpass|*service*account*.json|*adminsdk*.json|*credential*.json|key.json|*secret*.json|*.pem|*.key|*.pfx|*.p12|*.jks|*.dump|*.backup|*.zip|*.tar|*.gz|*.tgz|*.log|id_rsa|id_ed25519)
      echo "A local config, credential file, archive or log is staged. Review git status." >&2; exit 1 ;;
  esac
done < "$tmp/files"

mkdir "$tmp/staged"
git checkout-index --all --prefix="$tmp/staged/"
# Use an installed Gitleaks v8 or verify the Linux binary before running it.
if command -v gitleaks >/dev/null; then
  scanner=$(command -v gitleaks)
elif [[ $(uname -sm) == 'Linux x86_64' ]]; then
  curl --fail --silent --show-error --location --retry 2 \
    https://github.com/gitleaks/gitleaks/releases/download/v8.24.3/gitleaks_8.24.3_linux_x64.tar.gz \
    -o "$tmp/release.tar.gz"
  (cd "$tmp" && echo '9991e0b2903da4c8f6122b5c3186448b927a5da4deef1fe45271c3793f4ee29c  release.tar.gz' | sha256sum -c -)
  tar -xzf "$tmp/release.tar.gz" -C "$tmp" gitleaks
  scanner="$tmp/gitleaks"
else
  echo "Install Gitleaks 8.24.3 or newer and rerun the check." >&2
  exit 1
fi
"$scanner" dir --no-banner --redact=100 "$tmp/staged"
