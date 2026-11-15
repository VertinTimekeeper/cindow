import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getCategories } from "@/lib/queries";
import {
  STUDIO_GROUP_LABEL,
  STUDIO_LIST_LIMIT,
  getStudioTotals,
  getStudioVideos,
  groupStudioVideos,
  studioStatusView,
} from "@/lib/studio";
import { UploadForm } from "@/components/UploadForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusPill } from "@/components/ui/StatusPill";
import { buttonClass } from "@/components/ui/Button";
import { formatCount, timeAgo } from "@/lib/format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "创作中心" };

export default async function StudioPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/studio");

  // 列表、聚合统计、分区各取各的：统计走数据库聚合，不把明细行拉回来求和
  const [categories, videos, totals] = await Promise.all([
    getCategories(),
    getStudioVideos(user.id),
    getStudioTotals(user.id),
  ]);
  const groups = groupStudioVideos(videos);

  const stats = [
    { label: "稿件", value: totals.totalVideos },
    { label: "已发布", value: totals.published },
    { label: "转码中", value: totals.processing },
    { label: "总播放", value: totals.views },
    { label: "总点赞", value: totals.likes },
    { label: "总投币", value: totals.coins },
    { label: "总评论", value: totals.comments },
  ];

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">创作中心</h1>
          <span className="title-rule mt-2" aria-hidden="true" />
          <p className="mt-2 text-xs text-muted">
            当前账号 @{user.username} · 共 {totals.totalVideos} 个稿件
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="#upload-form" className={buttonClass("primary", "sm")}>
            投稿
          </a>
          <Link href="/studio/upload/chunked" className={buttonClass("secondary", "sm")}>
            分片上传
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-xs text-muted transition hover:text-accent"
          >
            回到首页
          </Link>
        </div>
      </div>

      {totals.totalVideos > 0 && (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {stats.map((item) => (
              <div
                key={item.label}
                className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5"
              >
                <dt className="text-[11px] text-muted">{item.label}</dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                  {formatCount(item.value)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11px] text-faint">
            播放与互动总量只统计「已发布且未被下架、未被软删」的稿件；unlisted / private 仍计入（播放页照常累加播放数）。
          </p>
        </>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <div id="upload-form">
          <UploadForm categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
        </div>

        <section className="min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">我的稿件</h2>
            {videos.length === STUDIO_LIST_LIMIT && (
              <span className="text-[11px] text-muted">只显示最近 {STUDIO_LIST_LIMIT} 条</span>
            )}
          </div>

          {videos.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                title="还没有投过稿"
                hint="在上方表单选择视频文件、填好标题即可投稿；大文件可以直接走分片上传，断网可续传。"
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <a href="#upload-form" className={buttonClass("primary", "md")}>
                      投稿
                    </a>
                    <Link href="/studio/upload/chunked" className={buttonClass("secondary", "md")}>
                      分片上传
                    </Link>
                  </div>
                }
              />
            </div>
          ) : (
            groups.map(({ group, videos: rows }) => (
              <div key={group} className="mt-5 first:mt-3">
                <h3 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                  {STUDIO_GROUP_LABEL[group]}
                  <span className="text-xs font-normal tabular-nums text-muted">{rows.length}</span>
                </h3>

                <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                  {rows.map((video) => {
                    const status = studioStatusView(video);
                    // 封面原地覆盖写入，用 updatedAt 做缓存穿透
                    const cover = video.cover ? `${video.cover}&v=${video.updatedAt.getTime()}` : null;
                    const when = video.publishedAt
                      ? `发布于 ${timeAgo(video.publishedAt)}`
                      : `创建于 ${timeAgo(video.createdAt)}`;

                    return (
                      <li key={video.id} className="flex flex-wrap items-start gap-3 p-3 sm:flex-nowrap">
                        <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-sunken">
                          {cover && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={cover}
                              alt={`视频封面：${video.title}`}
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          {video.isHidden ? (
                            <span className="line-clamp-1 text-sm text-muted">{video.title}</span>
                          ) : (
                            <Link href={`/watch/${video.id}`} className="line-clamp-1 text-sm hover:text-accent">
                              {video.title}
                            </Link>
                          )}

                          {/* 375px 放不下 5 个指标：手机上只留播放与评论，其余在 sm 以上展开 */}
                          <p className="mt-1 text-xs text-muted">
                            {when} · {formatCount(video.viewCount)} 播放
                            <span className="hidden sm:inline">
                              {" "}
                              · {formatCount(video.likeCount)} 点赞 · {formatCount(video.coinCount)} 投币
                            </span>{" "}
                            · {formatCount(video.commentCount)} 评论
                          </p>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {video.visibility === "unlisted" && (
                              <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] text-muted">
                                不公开列表
                              </span>
                            )}
                            {video.visibility === "private" && (
                              <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] text-muted">
                                仅自己可见
                              </span>
                            )}
                            {video.isHidden && (
                              <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] text-danger">
                                全站不可见，作者仍可在这里查看
                              </span>
                            )}
                          </div>

                          {group === "processing" && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <div className="h-1.5 w-32 overflow-hidden rounded-full bg-line">
                                <div
                                  className="progress-fill h-full rounded-full transition-all"
                                  style={{ width: `${video.job?.progress ?? 0}%` }}
                                />
                              </div>
                              <span className="text-[11px] tabular-nums text-muted">
                                {video.job ? `转码进度 ${video.job.progress}%` : "等待 worker 领取"}
                                {video.job && video.job.attempts > 1 ? ` · 第 ${video.job.attempts} 次尝试` : ""}
                              </span>
                              <Link
                                href={`/studio/${video.id}/analytics#transcode`}
                                className="text-[11px] text-accent hover:underline"
                              >
                                查看进度
                              </Link>
                            </div>
                          )}

                          {group === "failed" && (
                            <p className="mt-2 line-clamp-2 text-[11px] text-danger">
                              {video.status === "rejected" ? (
                                // 审核未通过：重转不会改变结论，不给「重试」入口
                                "该稿件未通过审核，仅作者与管理员可见"
                              ) : (
                                <>
                                  {video.job?.lastError ? `失败原因：${video.job.lastError}` : "转码未完成，可重新入队"}
                                  <Link
                                    href={`/studio/${video.id}/analytics#transcode`}
                                    className="ml-1 text-accent hover:underline"
                                  >
                                    查看原因并重试
                                  </Link>
                                </>
                              )}
                            </p>
                          )}
                        </div>

                        {/* 手机上状态与编辑另起一行左右分布，不再和标题抢那点宽度 */}
                        <div className="flex w-full shrink-0 flex-row items-center justify-between gap-2 sm:w-auto sm:flex-col sm:items-end sm:gap-1.5">
                          <StatusPill tone={status.tone}>{status.text}</StatusPill>
                          <div className="flex items-center gap-2">
                            <Link href={`/studio/${video.id}/edit`} className="text-xs text-muted hover:text-accent">
                              编辑
                            </Link>
                            <Link
                              href={`/studio/${video.id}/analytics`}
                              className="text-xs text-accent hover:underline"
                            >
                              数据
                            </Link>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
