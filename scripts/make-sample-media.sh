#!/usr/bin/env bash
# 生成种子数据用的示例视频（纯 ffmpeg 合成，不涉及任何第三方素材）
# 产物：storage/media/seed-0X/clip-720.mp4、clip-480.mp4、poster.webp、thumb.webp
#
# 行为：每次运行都无条件重建全部产物。
#
# 为什么不再用「文件存在就跳过」：这些是几秒的纯色渐变占位素材，重建成本远低于写一套
# 内容校验；而「存在即跳过」在内容被覆盖时仍会打印「跳过」，制造「成功但内容是脏的」的
# 假安全（端到端测试覆盖过 poster.webp 就是这么发生的）。
#
# 幂等性靠确定性编码参数保证：-fflags/-flags +bitexact 去掉编码器版本与时间戳，
# 同样的输入与参数两次运行产出字节一致的文件。所有中间产物（抽帧 png）都会清理。
set -euo pipefail

ROOT="${MEDIA_ROOT:-./storage/media}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT"

# 任何退出路径都清掉中间产物；TMP_FILES 由 gen 追加
TMP_FILES=()
cleanup() {
  local f
  for f in "${TMP_FILES[@]:-}"; do
    [ -n "$f" ] && rm -f "$f"
  done
}
trap cleanup EXIT

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "未检测到 ffmpeg，跳过示例视频生成（页面会显示无封面占位）"
  exit 0
fi

# 从仓库根解析 sharp，允许在任意工作目录执行本脚本
webp() {
  local src=$1 dst=$2 w=$3 h=$4 q=$5
  node -e '
    const { createRequire } = require("node:module");
    const sharp = createRequire(process.argv[1] + "/package.json")("sharp");
    sharp(process.argv[2])
      .resize(Number(process.argv[4]), Number(process.argv[5]), { fit: "cover" })
      .webp({ quality: Number(process.argv[6]) })
      .toFile(process.argv[3])
      .catch((e) => { console.error(e); process.exit(1); });
  ' "$REPO_ROOT" "$src" "$dst" "$w" "$h" "$q"
}

# 确定性编码：同样的输入与参数必须产出同样字节
BITEXACT=(-fflags +bitexact -flags:v +bitexact -flags:a +bitexact -map_metadata -1)

gen() {
  local id=$1 c0=$2 c1=$3 c2=$4 freq=$5 dur=$6 speed=$7 seed=$8
  local out="$ROOT/$id"
  local png="$out/poster.png"
  mkdir -p "$out"
  TMP_FILES+=("$png")

  # 1) 720p 源片：每次都重新合成，不依赖上一次的产物
  #    gradients 的 seed 必须写死：默认 -1 表示随机，画面每次不同，重建就不幂等了
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i "gradients=size=1280x720:duration=$dur:speed=$speed:seed=$seed:c0=$c0:c1=$c1:c2=$c2:nb_colors=3" \
    -f lavfi -i "sine=frequency=$freq:duration=$dur" \
    -vf format=yuv420p -c:v libx264 -preset veryfast -crf 28 -threads 1 \
    -c:a aac -b:a 96k -movflags +faststart -shortest "${BITEXACT[@]}" "$out/clip-720.mp4"

  # 2) 480p 派生：由刚重建的 720p 生成
  ffmpeg -hide_banner -loglevel error -y -i "$out/clip-720.mp4" \
    -vf "scale=-2:480" -c:v libx264 -preset veryfast -crf 30 -threads 1 \
    -c:a aac -b:a 64k -movflags +faststart "${BITEXACT[@]}" "$out/clip-480.mp4"

  # 3) 封面：ffmpeg 只负责抽帧，WebP 编码交给 sharp，避免依赖 ffmpeg 的 libwebp
  ffmpeg -hide_banner -loglevel error -y -ss 2 -i "$out/clip-720.mp4" \
    -frames:v 1 -c:v png "${BITEXACT[@]}" "$png"
  webp "$png" "$out/poster.webp" 1280 720 80
  webp "$png" "$out/thumb.webp" 480 270 75

  rm -f "$png" "$out/cover.jpg"

  echo "已重建 $id"
}

gen seed-01 0x0e1a1f 0x2f6f6b 0xd9a05b 320 14 0.06 101
gen seed-02 0x1a1220 0x7a4d8f 0xd9c05b 440 11 0.09 202
gen seed-03 0x101820 0x3f5f9f 0x9fd8d0 523 16 0.05 303
gen seed-04 0x201410 0xa85a3c 0xf0d8b0 294 9 0.12 404
gen seed-05 0x0f1a12 0x4f8f5f 0xe0d090 349 13 0.07 505
gen seed-06 0x181018 0x8f4f7f 0xf0c0d0 392 10 0.1 606

echo "示例媒体已就绪：$ROOT"
