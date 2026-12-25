#!/bin/bash
# Use throwaway Git refs and stub every build and deployment command.
set -euo pipefail
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR CDPATH
source_root=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/routing-deploy.XXXXXXXX")
trap 'rm -rf -- "$sandbox"' EXIT
sandbox=$(cd -P "$sandbox" && pwd)
repo="$sandbox/routing api"
export HOME="$sandbox" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.invalid
export CALLS="$sandbox/calls" PATH="$sandbox/bin:$PATH"
mkdir "$sandbox/bin"
cat > "$sandbox/bin/npm" <<'STUB'
#!/bin/bash
set -eu
echo "${0##*/} $* @ $PWD" >> "$CALLS"
case "${MUTATE:-}:$*" in
  'switch:ci') git symbolic-ref HEAD refs/heads/ring_main ;;
  'lock:ci') echo changed >> package-lock.json ;;
  'edit:run build') echo changed >> source.ts ;;
  'stage:run build') echo changed >> source.ts; git add source.ts ;;
  'generated:run build') mkdir -p dist lib/types; touch dist/source.js lib/types/out.ts ;;
  'detach:run build') git checkout -q --detach HEAD ;;
  'advance:run build') git commit -q --allow-empty -m advance ;;
esac
STUB
chmod +x "$sandbox/bin/npm"
cp "$sandbox/bin/npm" "$sandbox/bin/npx"
git init -q "$repo"
cp "$source_root/deploy.sh" "$repo/deploy.sh"
count=0
check() {
  local name=$1 expected=$2 code=0
  shift 2
  : > "$CALLS"
  /bin/bash "$repo/deploy.sh" "$@" > "$sandbox/log" 2>&1 || code=$?
  if [[ $expected == reject ]]; then
    if [[ $code == 0 || -s "$CALLS" ]]; then
      echo "FAIL $name" >&2
      exit 1
    fi
    grep -q '错误' "$sandbox/log"
  else
    echo "npm ci @ $repo" > "$sandbox/expected"
    if [[ $expected != stop-install ]]; then
      echo "npm run build @ $repo" >> "$sandbox/expected"
    fi
    if [[ $expected == stop-* ]]; then
      [[ $code != 0 ]]
      grep -q '错误' "$sandbox/log"
    else
      [[ $code == 0 ]]
      echo "npx cdk deploy RoutingAPIStack --profile $expected @ $repo" >> "$sandbox/expected"
    fi
    diff -u "$sandbox/expected" "$CALLS"
  fi
  count=$((count + 1))
  echo "PASS $name"
}

# Invoke from outside the checkout, even when a different repo is selected.
cd "$sandbox"
git -C "$repo" symbolic-ref HEAD refs/heads/ring_main_prod
check unborn reject -t prod
echo original > "$repo/source.ts"
echo '{}' > "$repo/package-lock.json"
git -C "$repo" add deploy.sh source.ts package-lock.json
git -C "$repo" commit -qm fixture
git -C "$repo" branch ring_main
git -C "$repo" tag ring_main_prod
check production ringprod -t prod
echo changed > "$repo/source.ts"
check unstaged reject -t prod
git -C "$repo" add source.ts
# The working copy can match HEAD while the staged version differs.
echo original > "$repo/source.ts"
check staged-only reject -t prod
git -C "$repo" reset -q HEAD -- source.ts
echo added > "$repo/added.ts"
git -C "$repo" add -N added.ts
check intent-to-add reject -t prod
git -C "$repo" reset -q HEAD -- added.ts
for flag in assume-unchanged skip-worktree; do
  git -C "$repo" update-index "--$flag" source.ts
  check "clean-$flag" ringprod -t prod
  echo changed > "$repo/source.ts"
  check "dirty-$flag" reject -t prod
  git -C "$repo" update-index "--no-$flag" source.ts
  git -C "$repo" checkout -- source.ts
done
MUTATE=lock check lockfile-during-install stop-install -t prod
git -C "$repo" checkout -- package-lock.json
MUTATE=edit check unstaged-during-build stop-build -t prod
git -C "$repo" checkout -- source.ts
MUTATE=stage check staged-during-build stop-build -t prod
git -C "$repo" checkout HEAD -- source.ts
MUTATE=generated check generated-files ringprod -t prod
check wrong-beta reject -t beta
check missing-target reject
check duplicate-target reject -t beta -t prod
check empty-target reject -t '' -t prod
check invalid-target reject -t staging
check extra-argument reject -t prod beta
MUTATE=switch check switched-during-install stop-install -t prod
check beta tbbeta -t beta
check wrong-prod reject -t prod
git -C "$repo" checkout -qb test/ring_main_prod
check similar-name reject -t prod
git -C "$repo" symbolic-ref refs/heads/alias refs/heads/ring_main_prod
git -C "$repo" symbolic-ref HEAD refs/heads/alias
check branch-alias reject -t prod
git -C "$repo" checkout -q --detach HEAD
check detached-beta reject -t beta
check detached-prod reject -t prod
git -C "$repo" symbolic-ref HEAD refs/heads/ring_main_prod
MUTATE=detach check detached-during-build stop-build -t prod
git -C "$repo" symbolic-ref HEAD refs/heads/ring_main_prod
MUTATE=advance check changed-during-build stop-build -t prod
git -C "$repo" worktree add -q "$sandbox/linked" ring_main
repo="$sandbox/linked"
check linked-worktree tbbeta -t beta
GIT_DIR="$sandbox/routing api/.git" check foreign-git-dir reject -t prod
repo="$repo/nested"
mkdir "$repo"
cp "$source_root/deploy.sh" "$repo/deploy.sh"
check nested-script reject -t beta
repo="$sandbox"
cp "$source_root/deploy.sh" "$repo/deploy.sh"
check not-a-repository reject -t prod
echo "$count deploy checks passed"
