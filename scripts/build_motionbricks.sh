#!/usr/bin/env bash
# Build motion-bricks.cpp (CPU), download the verified G1 weights (~0.73 GB) and compile the worker.
# Result: $MOTIONBRICKS_DIR (default ~/.motionbricks) with bin/, models/ and styles/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${MOTIONBRICKS_DIR:-$HOME/.motionbricks}"
SRC="${MOTIONBRICKS_SRC:-/tmp/motion-bricks.cpp}"

[ -d "$SRC" ] || git clone --depth 1 https://github.com/localai-org/motion-bricks.cpp "$SRC"
cd "$SRC"
if [ ! -f ggml/CMakeLists.txt ]; then
  git submodule update --init --depth 1 ggml 2>/dev/null || { rm -rf ggml; git clone --depth 1 https://github.com/ggml-org/ggml ggml; }
fi
# Compatibility shims for newer ggml (ggml_mul_mat_set_prec was removed; F32 is the default) and libstdc++.
sed -i -E 's/ggml_mul_mat_set_prec\(([^,]+),\s*GGML_PREC_F32\);/(void)\1;/g' src/*.cpp src/*.hpp
grep -q '#include <span>' src/soma.hpp || sed -i '0,/#include/s//#include <span>\n#include/' src/soma.hpp

python3 scripts/download_gguf_weights.py
cmake -S . -B build/rel -G Ninja -DCMAKE_BUILD_TYPE=Release -DMOTIONBRICKS_ENABLE_VULKAN=OFF \
  -DMOTIONBRICKS_CPU_ALL_VARIANTS=OFF -DMOTIONBRICKS_DOWNLOAD_MODELS=OFF -DMOTIONBRICKS_BUILD_TESTS=OFF -DBUILD_TESTING=OFF
cmake --build build/rel -j"$(nproc)"

mkdir -p "$DEST/bin" "$DEST/models" "$DEST/styles"
cp -a build/rel/*.so* "$DEST/bin/"
cp generated/g1-f32/* "$DEST/models/"
cp generated/styles/* "$DEST/styles/"
g++ -O2 -std=c++17 "$ROOT/native/mb_worker.cpp" -Iinclude -Lbuild/rel -lmotionbricks -lggml -lggml-base -lggml-cpu \
  -Wl,-rpath,'$ORIGIN' -o "$DEST/bin/mb_worker"
echo "motion-bricks runtime ready in $DEST"
