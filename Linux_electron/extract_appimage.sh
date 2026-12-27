#!/bin/bash
# Extracts an AppImage of any architecture without running it.
# Usage: extract_appimage.sh <AppImage> <new folder>
set -euo pipefail

# The squashfs image starts where the ELF runtime ends: after its section header table
read_uint() { od -An -v -t "u$3" -j "$2" -N "$3" "$1" | tr -d ' '; }
offset=$(( $(read_uint "$1" 40 8) + $(read_uint "$1" 58 2) * $(read_uint "$1" 60 2) ))

unsquashfs -q -n -no-xattrs -o "$offset" -d "$2" "$1"
