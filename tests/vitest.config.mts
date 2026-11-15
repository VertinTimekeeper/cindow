import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * 测试入口放在 tests/ 下，避免在仓库根新增配置文件。
 * 运行：npm test（等价于 vitest run --config tests/vitest.config.ts）
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/critical/**/*.test.ts"],
    restoreMocks: true,
    clearMocks: true,
    // 每个数据库用例文件都要建/拆一个临时库；多文件并行时 drop 偶尔超过默认 10s
    hookTimeout: 60_000,
  },
});
