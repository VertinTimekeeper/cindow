import Link from "next/link";
import type { Category } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { countUnreadNotifications } from "@/lib/notifications";
import { signedAvatarUrl } from "@/lib/personal";
import { getCategories } from "@/lib/queries";
import { Icon, type IconName } from "./icons/Icon";
import { Logo, Wordmark } from "./Logo";
import { MobileNav } from "./MobileNav";
import { UserMenu } from "./UserMenu";
import { buttonClass } from "./ui/Button";

const NAV: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/", label: "首页", icon: "home" },
  { href: "/search", label: "搜索", icon: "search" },
  { href: "/rss", label: "RSS", icon: "list" },
  { href: "/library/favorites", label: "收藏", icon: "bookmark" },
  { href: "/library/history", label: "历史", icon: "history" },
];

export async function SiteHeader() {
  // 分区要在手机抽屉里当入口用；数据库异常时退回空列表，不能连累登录页
  const [user, categories] = await Promise.all([
    getCurrentUser(),
    getCategories().catch(() => [] as Category[]),
  ]);
  // 未读数随页面服务端渲染；没有实时推送，进入任意页面都会刷新一次
  const unreadCount = user ? await countUnreadNotifications(user.id) : 0;

  return (
    <header className="site-header glass-strong sticky top-0 z-40">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-2 px-4 sm:gap-3 sm:px-6">
        <MobileNav
          categories={categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))}
          user={user ? { username: user.username, displayName: user.displayName } : null}
          unreadCount={unreadCount}
        />

        <Link href="/" className="flex min-h-11 shrink-0 items-center gap-2 text-accent">
          <Logo />
          {/* 375px 下顶栏放不下「Logo + 文字标 + 三个圆形按钮」，窄屏只保留印章标；
              768–1023 要同时放五项主导航 + 投稿 + 通知 + 头像，文字标先让位，lg 再出现 */}
          <span className="hidden sm:block md:hidden lg:block">
            <Wordmark />
          </span>
        </Link>
        <span className="rule-gold hidden sm:block" aria-hidden="true" />

        <nav aria-label="主导航" className="ml-2 hidden shrink-0 items-center gap-1 text-sm text-ink-soft md:flex">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 transition hover:bg-surface hover:text-accent"
            >
              <Icon name={item.icon} size={18} />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* 768px 时顶栏同时放导航 + 搜索框会挤爆，搜索框只在 lg 以上出现 */}
          <form action="/search" role="search" className="hidden lg:block lg:w-[240px] xl:w-[340px]">
            <label className="flex h-9 items-center gap-2 rounded-full border border-line-strong bg-surface px-3.5 transition focus-within:border-accent">
              <Icon name="search" size={16} className="text-faint" />
              <input
                type="search"
                name="q"
                placeholder="搜索视频、标签、创作者"
                className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
                aria-label="搜索"
              />
            </label>
          </form>

          <Link
            href="/search"
            aria-label="搜索"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-surface text-ink-soft transition hover:border-accent hover:text-accent md:hidden"
          >
            <Icon name="search" size={20} />
          </Link>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* 用外层 span 控制显隐：hidden 与 buttonClass 里的 inline-flex 同层，
              直接写在同一个 class 串里会被 inline-flex 覆盖，375px 下投稿按钮仍显示 */}
          <span className="hidden sm:inline-flex">
            <Link href="/studio" className={buttonClass("primary", "md")}>
              投稿
            </Link>
          </span>
          {user ? (
            <>
              {/* 窄屏（<sm）通知入口归抽屉：顶栏窄、放不下；sm 起才恢复铃铛，避免与抽屉重复地标 */}
              <Link
                href="/notifications"
                aria-label={unreadCount > 0 ? `通知，${unreadCount} 条未读` : "通知"}
                title="通知"
                className="relative hidden h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-surface text-ink-soft transition hover:border-accent hover:text-accent sm:flex"
              >
                <Icon name="bell" size={20} />
                {/* 未读数已写进链接的 aria-label，角标本身不再重复朗读 */}
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -top-0.5 flex min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-[18px] text-on-danger"
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Link>
              {/* 头像存在库里的是未签名路径，必须换签名地址后才能通过 /media 校验 */}
              <UserMenu user={user} avatarUrl={signedAvatarUrl(user.avatarUrl)} />
            </>
          ) : (
            <Link href="/login" className={buttonClass("secondary")}>
              登录
            </Link>
          )}
        </div>
      </div>

      {/* 顶栏底边：1px 融合光（青绿→中性灰→胭脂），55% 透明度 */}
      <div className="g-line h-px opacity-55" aria-hidden="true" />
    </header>
  );
}
