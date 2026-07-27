const ALLOWED_HEADERS = new Set([
  "algorithm",
  "array",
  "bitset",
  "cmath",
  "cstddef",
  "cstdint",
  "deque",
  "iomanip",
  "iostream",
  "limits",
  "list",
  "map",
  "numeric",
  "optional",
  "queue",
  "set",
  "sstream",
  "stack",
  "string",
  "tuple",
  "unordered_map",
  "unordered_set",
  "utility",
  "vector",
  "bits/stdc++.h",
]);

const BLOCKED_HEADERS = [
  "arpa/inet.h",
  "csignal",
  "cstdlib",
  "cstdio",
  "filesystem",
  "fstream",
  "future",
  "netdb.h",
  "netinet/in.h",
  "pthread.h",
  "signal.h",
  "sys/socket.h",
  "sys/types.h",
  "sys/wait.h",
  "thread",
  "unistd.h",
  "windows.h",
  "winsock2.h",
];

const BLOCKED_TOKENS = [
  "accept",
  "async",
  "bind",
  "clone",
  "connect",
  "execl",
  "execle",
  "execlp",
  "execv",
  "execve",
  "execvp",
  "fork",
  "freopen",
  "kill",
  "listen",
  "open",
  "popen",
  "pthread_create",
  "raise",
  "recv",
  "remove",
  "rename",
  "send",
  "signal",
  "socket",
  "system",
  "thread",
];

export function validateCppSourcePolicy(source: string): void {
  const sanitized = stripCommentsAndLiterals(source);

  for (const header of readIncludedHeaders(sanitized)) {
    if (BLOCKED_HEADERS.includes(header) || !ALLOWED_HEADERS.has(header)) {
      throw new Error(`code uses unsupported header: ${header}`);
    }
  }

  for (const token of BLOCKED_TOKENS) {
    if (hasIdentifier(sanitized, token)) {
      throw new Error(`code uses unsupported construct: ${token}`);
    }
  }
}

function readIncludedHeaders(source: string): string[] {
  const headers: string[] = [];
  const includePattern = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/gmu;
  let match: RegExpExecArray | null;

  while ((match = includePattern.exec(source)) !== null) {
    headers.push(match[1]!.trim());
  }

  return headers;
}

function hasIdentifier(source: string, identifier: string): boolean {
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_])${escaped}([^A-Za-z0-9_]|$)`, "u").test(source);
}

function stripCommentsAndLiterals(source: string): string {
  let output = "";
  let index = 0;

  while (index < source.length) {
    const current = source[index];
    const next = source[index + 1];

    if (current === "/" && next === "/") {
      output += "  ";
      index += 2;
      while (index < source.length && source[index] !== "\n") {
        output += " ";
        index += 1;
      }
      continue;
    }

    if (current === "/" && next === "*") {
      output += "  ";
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        output += source[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      if (index < source.length) {
        output += "  ";
        index += 2;
      }
      continue;
    }

    if (current === "\"" || current === "'") {
      const quote = current;
      output += " ";
      index += 1;
      while (index < source.length) {
        if (source[index] === "\\") {
          output += "  ";
          index += 2;
          continue;
        }
        if (source[index] === quote) {
          output += " ";
          index += 1;
          break;
        }
        output += source[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      continue;
    }

    output += current;
    index += 1;
  }

  return output;
}
