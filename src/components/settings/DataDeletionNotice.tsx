import type { ReactNode } from "react";

function Group({ title, items }: { title: string; items: ReactNode[] }) {
  return (
    <div>
      <p className="text-sm font-medium">{title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 注销账号的后果说明。
 *
 * 文案严格对齐 docs/legal/privacy.md §8.3 与 §6，不新增承诺：
 * - 立即删：会话、登录凭据、私有子表；
 * - 保留：软删账号行（邮箱/用户名/上传权限标记）、公开内容转墓碑、备份副本约 4 周；
 * - 不会删：举报、治理日志、请求/访问日志、其他用户的内容。
 */
export function DataDeletionNotice() {
  return (
    <div className="space-y-3">
      <Group
        title="立即删除"
        items={[
          "全部登录会话，注销后不能再登录。",
          "密码哈希、TOTP 密钥、恢复码等登录凭据。",
          "观看历史、收藏、点赞、稍后再看、你收到的站内通知。",
        ]}
      />
      <Group
        title="保留（不会立即消失）"
        items={[
          "账号行只软删、不物理删除：长期保留原邮箱、用户名与上传权限标记，用于追责和防止同一邮箱被反复滥用；显示名与角色等其余字段清除。",
          "你上传的公开视频、评论、弹幕保留，作者身份转到「已注销用户」墓碑账号，不再显示你的用户名和显示名。",
          "数据库与媒体备份中的副本按现有备份周期自然过期，约 4 周。",
        ]}
      />
      <Group
        title="不会被删除"
        items={[
          "举报记录保留用于追责，不因视频删除而消失；相关视频删除后，指向视频的关联字段置空。",
          "治理操作日志随数据库长期保留。",
          "请求与访问日志按 10 MB × 3 轮转自然覆盖，实际天数取决于访问量，通常数天到数周。",
          "其他用户的内容（例如别人在你视频下的评论）不受影响。",
        ]}
      />
    </div>
  );
}
