#!/bin/sh
# Build app/public/zstd.wasm from the official zstd release (decoder only).
# Needs: curl, sha256sum, python3 (zstd's combine script), clang + lld (Debian: apt install clang lld).
set -e
cd "$(dirname "$0")"
V=1.6.0
SHA=2ba599ae2a257976278e7e71e998433a387bfd18aa7b78678229fd5d84f5e9b8
mkdir -p ../vendor
T=../vendor/zstd-$V.tar.gz
Z=../vendor/zstd-$V
if [ ! -f $T ]; then
  curl -sSL -o $T https://github.com/facebook/zstd/releases/download/v$V/zstd-$V.tar.gz
fi
echo "$SHA  $T" | sha256sum -c -
[ -d $Z ] || tar -xzf $T -C ../vendor
[ -f $Z/build/single_file_libs/zstddeclib.c ] || (cd $Z/build/single_file_libs && sh create_single_file_decoder.sh)
mkdir -p ../app/public
clang --target=wasm32 -O2 -ffreestanding -nostdlib -mbulk-memory \
  -Iinclude -I$Z/build/single_file_libs \
  -DNDEBUG -DZSTD_LEGACY_SUPPORT=0 -DZSTD_DISABLE_ASM -DXXH_NO_STDLIB \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=1048576 \
  -o ../app/public/zstd.wasm zstd_glue.c
ls -la ../app/public/zstd.wasm
