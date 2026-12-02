import { configDefaults, defineConfig } from "vitest/config"
import path from "node:path"

export default defineConfig({
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    // Other checkouts of this repo live here; their tests are not this checkout's.
    exclude: [...configDefaults.exclude, ".claude/**"],
    globals: true,
    restoreMocks: true,
    clearMocks: true,
    mockReset: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
})

