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
const REPLACED_HEADER_INCLUDE_PATTERN = new RegExp(
  `^\\s*#\\s*include\\s*<(${REPLACEMENT_HEADERS.join("|")})>\\s*$`,
  "gmu",
);
const STD_NAMESPACE_PATTERN = /^\s*using\s+namespace\s+std\s*;\s*$/mu;

const EXECUTION_PRELUDE = `${REPLACEMENT_INCLUDE_BLOCK}\nusing namespace std;`;

export function normalizeCppSource(source: string): string {
  return source.replace(BITS_INCLUDE_PATTERN, REPLACEMENT_INCLUDE_BLOCK);
}

export function createExecutableCppSource(source: string): string {
  const strippedSource = source
    .replace(BITS_INCLUDE_PATTERN, "")
    .replace(REPLACED_HEADER_INCLUDE_PATTERN, "")
    .replace(STD_NAMESPACE_PATTERN, "")
    .replace(/^\s*\n/u, "");

  return `${EXECUTION_PRELUDE}\n\n${strippedSource}`;
}

export function getBitsReplacementIncludeBlock(): string {
  return REPLACEMENT_INCLUDE_BLOCK;
}
