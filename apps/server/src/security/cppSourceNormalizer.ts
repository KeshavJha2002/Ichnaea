const REPLACEMENT_HEADERS = [
  "algorithm",
  "array",
  "bitset",
  "cmath",
  "deque",
  "functional",
  "iostream",
  "limits",
  "map",
  "numeric",
  "queue",
  "set",
  "stack",
  "string",
  "tuple",
  "unordered_map",
  "unordered_set",
  "utility",
  "vector",
];

const REPLACEMENT_INCLUDE_BLOCK = REPLACEMENT_HEADERS
  .map((header) => `#include <${header}>`)
  .join("\n");

const BITS_INCLUDE_PATTERN = /^\s*#\s*include\s*<bits\/stdc\+\+\.h>\s*$/gmu;

export function normalizeCppSource(source: string): string {
  return source.replace(BITS_INCLUDE_PATTERN, REPLACEMENT_INCLUDE_BLOCK);
}

export function getBitsReplacementIncludeBlock(): string {
  return REPLACEMENT_INCLUDE_BLOCK;
}
