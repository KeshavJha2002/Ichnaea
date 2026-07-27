import { defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: "../../node_modules/.vitest/packages-runner",
  test: {
    environment: "node",
  },
});
