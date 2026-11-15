import type { Metadata } from "next";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { InlineNotice } from "@/components/ui/InlineNotice";

export const metadata: Metadata = { title: "外观设置" };

export default function AppearanceSettingsPage() {
  return (
    <div className="space-y-4">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">主题</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          默认跟随系统。选择会在下一次打开页面时继续生效，首屏直接按偏好渲染，不会先白后黑。
        </p>
        <div className="mt-4">
          <ThemeToggle />
        </div>
      </section>

      <InlineNotice>
        主题是设备级偏好，存在浏览器本地，不写入账号，也不会同步到其它设备；换浏览器或清理站点数据后会回到「跟随系统」。
      </InlineNotice>
    </div>
  );
}
