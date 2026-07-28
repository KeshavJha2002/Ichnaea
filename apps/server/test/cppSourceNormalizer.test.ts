import { describe, expect, it } from "vitest";

import {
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
});
