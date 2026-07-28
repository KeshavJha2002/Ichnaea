import { describe, expect, it } from "vitest";

import { validateCppSourcePolicy } from "../src/security/cppSourcePolicy.js";
import { normalizeCppSource } from "../src/security/cppSourceNormalizer.js";

describe("validateCppSourcePolicy", () => {
  it("allows a restricted CP-style C++ source file", () => {
    expect(() =>
      validateCppSourcePolicy(normalizeCppSource(`
        #include <bits/stdc++.h>
        using namespace std;

        int helper(int left, int right, vector<int>& nums) {
          if (left + 1 == right) return 0;
          int best = 0;
          for (int i = left + 1; i < right; ++i) {
            best = max(best, helper(left, i, nums) + nums[left] * nums[i] * nums[right]);
          }
          return best;
        }

        int main() {
          vector<int> nums = {1, 3, 1, 5, 8, 1};
          cout << helper(0, 5, nums) << "\\n";
          return 0;
        }
      `)),
    ).not.toThrow();
  });

  it("rejects unsupported headers", () => {
    expect(() =>
      validateCppSourcePolicy(`
        #include <thread>
        int main() { return 0; }
      `),
    ).toThrow("code uses unsupported header: thread");
  });

  it("rejects process, signal, network, and thread APIs", () => {
    expect(() =>
      validateCppSourcePolicy(`
        #include <iostream>
        int main() {
          system("echo no");
          return 0;
        }
      `),
    ).toThrow("code uses unsupported construct: system");
  });

  it("ignores blocked words inside comments and string literals", () => {
    expect(() =>
      validateCppSourcePolicy(`
        #include <iostream>
        // system fork socket thread
        int main() {
          std::cout << "system fork socket thread";
          return 0;
        }
      `),
    ).not.toThrow();
  });
});
