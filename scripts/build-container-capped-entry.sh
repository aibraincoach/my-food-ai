#!/bin/sh
set -eu
# Caller holds the shared lock and runs nice 19 / taskset 0,1 after the gate.
# Static, no libc: the Alpine image needs no package or dynamic-loader changes.
test "$(uname -m)" = aarch64
out=${1:?Pass an output path outside the checkout}
gcc -Os -Wall -Wextra -Werror -ffreestanding -fno-builtin -fno-stack-protector -fno-pie -nostdlib -static -no-pie -Wl,--build-id=none -Wl,-e,_start scripts/container-capped-entry.c -o "$out"
sha256sum "$out"
