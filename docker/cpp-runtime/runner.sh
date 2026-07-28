#!/bin/sh
set -eu

INPUT_FILE="${INPUT_FILE:-/input/main.cpp}"
STDIN_FILE="${STDIN_FILE:-}"
WORK_DIR="${WORK_DIR:-/workspace}"
OBJECTS_DIR="${OBJECTS_DIR:-/objects}"
OUTPUT_OBJECT_ID="${OUTPUT_OBJECT_ID:?OUTPUT_OBJECT_ID is required}"
TIMEOUT_SECONDS="${TIMEOUT_SECONDS:-4}"
COMPILE_TIMEOUT_SECONDS="${COMPILE_TIMEOUT_SECONDS:-${TIMEOUT_SECONDS}}"

OUTPUT_DIR="${OBJECTS_DIR}/${OUTPUT_OBJECT_ID}"
STDOUT_FILE="${OUTPUT_DIR}/stdout.txt"
STDERR_FILE="${OUTPUT_DIR}/stderr.txt"
RESULT_FILE="${OUTPUT_DIR}/result.json"
PROGRAM_FILE="${WORK_DIR}/program"
LOCAL_OUTPUT_DIR="${WORK_DIR}/output"
LOCAL_STDOUT_FILE="${LOCAL_OUTPUT_DIR}/stdout.txt"
LOCAL_STDERR_FILE="${LOCAL_OUTPUT_DIR}/stderr.txt"
LOCAL_COMPILE_STDERR_FILE="${LOCAL_OUTPUT_DIR}/compile_stderr.txt"

mkdir -p "${OUTPUT_DIR}"
rm -rf "${LOCAL_OUTPUT_DIR}"
mkdir -p "${LOCAL_OUTPUT_DIR}"

compile_exit_code=0
timeout "${COMPILE_TIMEOUT_SECONDS}" g++ -std=c++20 -O2 -pipe "${INPUT_FILE}" -o "${PROGRAM_FILE}" 2>"${LOCAL_COMPILE_STDERR_FILE}" || compile_exit_code="$?"
compile_timed_out=false
if [ "${compile_exit_code}" -eq 124 ]; then
  compile_timed_out=true
fi

if [ "${compile_exit_code}" -ne 0 ]; then
  cp "${LOCAL_COMPILE_STDERR_FILE}" "${OUTPUT_DIR}/compile_stderr.txt"
  : > "${STDOUT_FILE}"
  cat > "${RESULT_FILE}" <<EOF
{"phase":"compile","exitCode":${compile_exit_code},"timedOut":${compile_timed_out},"stdoutObjectId":"${OUTPUT_OBJECT_ID}/stdout.txt","stderrObjectId":"${OUTPUT_OBJECT_ID}/compile_stderr.txt"}
EOF
  exit 0
fi

run_exit_code=0
if [ -n "${STDIN_FILE}" ] && [ -f "${STDIN_FILE}" ]; then
  timeout "${TIMEOUT_SECONDS}" "${PROGRAM_FILE}" <"${STDIN_FILE}" >"${LOCAL_STDOUT_FILE}" 2>"${LOCAL_STDERR_FILE}" || run_exit_code="$?"
else
  timeout "${TIMEOUT_SECONDS}" "${PROGRAM_FILE}" >"${LOCAL_STDOUT_FILE}" 2>"${LOCAL_STDERR_FILE}" || run_exit_code="$?"
fi

timed_out=false
if [ "${run_exit_code}" -eq 124 ]; then
  timed_out=true
fi

cp "${LOCAL_STDOUT_FILE}" "${STDOUT_FILE}"
cp "${LOCAL_STDERR_FILE}" "${STDERR_FILE}"
cp "${LOCAL_COMPILE_STDERR_FILE}" "${OUTPUT_DIR}/compile_stderr.txt"

cat > "${RESULT_FILE}" <<EOF
{"phase":"run","exitCode":${run_exit_code},"timedOut":${timed_out},"stdoutObjectId":"${OUTPUT_OBJECT_ID}/stdout.txt","stderrObjectId":"${OUTPUT_OBJECT_ID}/stderr.txt"}
EOF
