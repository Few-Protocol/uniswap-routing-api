#!/bin/bash

# 部署脚本
# 用法: ./deploy.sh -t beta 或 ./deploy.sh -t prod

set -euo pipefail

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# 解析参数
TARGET=""
while getopts "t:" opt; do
  case $opt in
    t)
      if [ -n "$TARGET" ] || [ -z "$OPTARG" ]; then
        echo "错误: 请指定一次有效的 -t beta 或 -t prod" >&2
        exit 1
      fi
      TARGET="$OPTARG"
      ;;
    \?)
      echo "用法: $0 -t beta|prod"
      exit 1
      ;;
  esac
done

# 检查参数
shift "$((OPTIND - 1))"
if [ -z "$TARGET" ] || [ "$#" -ne 0 ]; then
  echo -e "${RED}错误: 必须指定 -t 参数 (beta 或 prod)${NC}"
  echo "用法: $0 -t beta|prod"
  exit 1
fi

if [ "$TARGET" != "beta" ] && [ "$TARGET" != "prod" ]; then
  echo -e "${RED}错误: -t 参数必须是 beta 或 prod${NC}"
  exit 1
fi

# 根据目标设置分支名
if [ "$TARGET" == "beta" ]; then
  BRANCH="ring_main"
  CDK_PROFILE="tbbeta"
elif [ "$TARGET" == "prod" ]; then
  BRANCH="ring_main_prod"
  CDK_PROFILE="ringprod"
fi

# 始终校验并构建脚本所在的工作树，不自动切换分支。
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE
unset CDPATH
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [ "$(git rev-parse --show-toplevel 2>/dev/null)" != "$PWD" ]; then
  echo "错误: deploy.sh 必须位于 Git 工作树根目录" >&2
  exit 1
fi

# 从提交单独建立索引，避免 assume-unchanged / skip-worktree 隐藏源码改动。
# 只比对已跟踪的文件，不修改部署工作树的索引或未跟踪的构建产物。
check_worktree() (
  local scratch
  scratch=$(mktemp -d "${TMPDIR:-/tmp}/routing-source.XXXXXXXX") || exit 1
  trap 'rm -rf -- "$scratch"' EXIT
  export GIT_INDEX_FILE="$scratch/index"
  git read-tree --no-sparse-checkout "$DEPLOY_COMMIT" &&
    git diff --quiet --no-ext-diff --ignore-submodules=untracked --
)

check_source() {
  local ref commit
  if ! ref=$(git symbolic-ref --no-recurse -q HEAD); then
    echo "错误: HEAD 未指向分支，不能部署 $TARGET" >&2
    exit 1
  fi
  if [ "$ref" != "refs/heads/$BRANCH" ]; then
    echo "错误: $TARGET 只允许从 $BRANCH 部署，当前为 ${ref#refs/heads/}" >&2
    exit 1
  fi
  if ! commit=$(git rev-parse --verify --quiet 'HEAD^{commit}') || [ "$commit" != "$DEPLOY_COMMIT" ]; then
    echo "错误: 构建期间 HEAD 已变更，已停止部署" >&2
    exit 1
  fi
  # 当前索引还可能有 git add -N 登记、尚未暂存内容的新文件。
  if ! git diff --cached --quiet --no-ext-diff --ignore-submodules=untracked "$DEPLOY_COMMIT" -- ||
     ! git diff --quiet --no-ext-diff --ignore-submodules=untracked -- ||
     ! check_worktree; then
    echo "错误: 无法确认暂存区和已跟踪的文件与部署提交一致，已停止部署" >&2
    exit 1
  fi
}

DEPLOY_COMMIT=$(git rev-parse --verify --quiet 'HEAD^{commit}') || {
  echo "错误: 当前工作树没有可部署的提交" >&2
  exit 1
}
check_source
echo -e "${GREEN}开始部署到 ${TARGET} 环境...${NC}"
echo -e "${YELLOW}目标分支: ${BRANCH}，提交: ${DEPLOY_COMMIT}${NC}"

# 4. 安装依赖并构建
echo -e "\n${YELLOW}[4/5] 安装依赖并构建...${NC}"
npm ci
check_source
npm run build
echo -e "${GREEN}✓ 构建完成${NC}"

# 5. 部署
echo -e "\n${YELLOW}[5/5] 部署到 AWS...${NC}"
echo -e "${YELLOW}使用 AWS profile: ${CDK_PROFILE}${NC}"
check_source
npx cdk deploy RoutingAPIStack --profile "$CDK_PROFILE"

echo -e "\n${GREEN}✓ 部署完成！${NC}"
