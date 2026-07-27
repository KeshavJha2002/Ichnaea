import { defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: "node_modules/.vitest/root",
  test: {
    environment: "node",
    testTimeout: 20000,
  },
});
