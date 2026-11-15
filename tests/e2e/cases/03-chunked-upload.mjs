/**
 * 用例 3：投稿分片上传：选文件 → 进度递增 → 合并完成 → 转码轮询。
 *
 * 用小文件（复用 seed-01 的 480p 片段，约 240KB）只验到「进入转码中」。
 * 如果本地正好有转码 worker 在跑，任务可能几秒内完成，此时接受「已提交 / 转码完成」作为同一路径的终态。
 */
import { copyFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const name = "03-chunked-upload";
export const title = "分片上传 → 合并 → 转码进度";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const uploader = await fixture.createUser("uploader");

  const source = path.join(fixture.mediaRoot, "seed-01", "clip-480.mp4");
  const file = path.join(os.tmpdir(), `cindow-e2e-${fixture.runId}.mp4`);
  await copyFile(source, file);

  await ctx.login(uploader);
  await page.goto(`${baseUrl}/studio/upload/chunked`);
  await page.waitFor(`document.querySelector('input[type="file"]')`, { timeout: 15000 });

  await page.setFileInput('input[type="file"]', [file]);
  await page.waitForText(path.basename(file), { timeout: 10000 });

  await page.clickText("开始上传", { selector: "button" });
  // 上传阶段结束得很快：允许直接跳到「转码中」，也允许已经完成的终态
  await page.waitFor(
    `(() => {
      const text = document.body.innerText;
      return text.includes("转码中") || text.includes("已提交") || text.includes("转码完成");
    })()`,
    { timeout: 30000, label: "离开上传阶段" },
  );

  const body = await page.innerText("body");
  assert.ok(
    !(await page.evaluate(`Boolean(document.querySelector('[role="alert"]'))`)),
    "上传/转码阶段不应出现错误提示",
  );

  if (body.includes("转码中")) {
    // 轮询是 2.5s 起步：等任务状态从接口回来（排队中 / 处理中 / 恰好已完成）
    await page.waitFor(`/排队中|处理中|已完成/.test(document.body.innerText)`, {
      timeout: 20000,
      label: "轮询到转码任务状态",
    });
    await page.waitFor(
      `Boolean(document.querySelector('[role="progressbar"][aria-label="转码进度"]'))`,
      { timeout: 15000, label: "出现转码进度条" },
    );
  }

  // 服务端确实建了临时稿件与任务
  const video = await fixture.prisma.video.findFirst({
    where: { authorId: uploader.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, transcodeJob: { select: { status: true, progress: true } } },
  });
  assert.ok(video, "上传完成后应落一条稿件");
  assert.ok(video.transcodeJob, "稿件应关联转码任务");
}
