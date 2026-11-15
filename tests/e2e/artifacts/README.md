# 端到端用例产物目录

`npm run test:e2e` 会在这里写入：

- `*-fail-*.png`：失败时的整页截图（每条用例每次尝试一张）
- `server.log`：本次 `next start` 的 stdout/stderr
- `last-run.json`：最近一次运行的通过/失败/flaky 汇总

**这些文件不提交**（见同目录 `.gitignore`）。目录只保留本说明与 `.gitignore`。
