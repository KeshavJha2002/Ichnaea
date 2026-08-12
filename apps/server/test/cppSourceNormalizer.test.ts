import { describe, expect, it } from "vitest";

import {
  createExecutableCppSource,
  getBitsReplacementIncludeBlock,
  normalizeCppSource,
} from "../src/security/cppSourceNormalizer.js";

describe("normalizeCppSource", () => {
  it("replaces bits/stdc++.h with the explicit MVP header set", () => {
    const normalized = normalizeCppSource(`#include <bits/stdc++.h>
using namespace std;
int main() { return 0; }
`);

    expect(normalized).toBe(`${getBitsReplacementIncludeBlock()}
using namespace std;
int main() { return 0; }
`);
    expect(normalized).not.toContain("bits/stdc++.h");
  });

  it("replaces multiple bits includes independently", () => {
    const normalized = normalizeCppSource(`#include <bits/stdc++.h>
#include <bits/stdc++.h>
`);

    expect(normalized.match(/#include <algorithm>/gu)).toHaveLength(2);
    expect(normalized).not.toContain("bits/stdc++.h");
  });

  it("creates an executable source with the MVP headers and std namespace", () => {
    const executable = createExecutableCppSource(`class Solution {
public:
  string value() { return "ok"; }
};
`);

    expect(executable).toMatch(
      new RegExp(
        `^${escapeRegExp(getBitsReplacementIncludeBlock())}\\nusing namespace std;\\n\\nclass Solution`,
        "u",
      ),
    );
  });

  it("strips duplicate convenience headers and std namespace from executable source", () => {
    const executable = createExecutableCppSource(`#include <bits/stdc++.h>
#include <vector>
using namespace std;
int main() { vector<int> values; }
`);

    expect(executable.match(/#include <vector>/gu)).toHaveLength(1);
    expect(executable.match(/using namespace std;/gu)).toHaveLength(1);
    expect(executable).not.toContain("bits/stdc++.h");
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
