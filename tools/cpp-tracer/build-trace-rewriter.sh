#!/bin/sh
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
BUILD_DIR="${ROOT_DIR}/build"
SOURCE_FILE="${ROOT_DIR}/src/trace_rewriter.cpp"
OUTPUT_FILE="${BUILD_DIR}/trace-rewriter"
LLVM_LIB_DIR="$(llvm-config --libdir)"
CLANG_CPP_LIB="$(find "${LLVM_LIB_DIR}" -maxdepth 1 -name 'libclang-cpp.so*' | sort | head -n 1)"

if [ -z "${CLANG_CPP_LIB}" ]; then
  echo "libclang-cpp was not found in ${LLVM_LIB_DIR}" >&2
  exit 1
fi

mkdir -p "${BUILD_DIR}"

clang++ -std=c++20 "${SOURCE_FILE}" -o "${OUTPUT_FILE}" \
  $(llvm-config --cxxflags --ldflags --system-libs --libs all) \
  "${CLANG_CPP_LIB}"

cp "${ROOT_DIR}/src/trace_runtime.hpp" "${BUILD_DIR}/trace_runtime.hpp"

echo "built ${OUTPUT_FILE}"
