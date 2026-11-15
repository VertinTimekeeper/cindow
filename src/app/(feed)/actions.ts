"use server";

import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

/**
 * 「随机看一条」：从公开、已发布、未下架、作者未注销的稿件里随机跳转。
 * 用 SQL 的 random() 在库内取一条，小站规模下比「先 count 再 offset」少一次查询；
 * 空库时回首页，按钮本身已在服务端按 hasPublishedVideo 置灰。
 */
export async function pickRandomVideo() {
  // 全站登录可见：直接 POST 也要过同一道闸
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2F");

  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT v.id
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    WHERE v.status = 'published'
      AND v.visibility = 'public'
      AND v.is_hidden = false
      AND v.is_deleted = false
      AND u."is_deleted" = false
    ORDER BY random()
    LIMIT 1
  `);

  const id = rows[0]?.id;
  redirect(id ? `/watch/${id}` : "/");
}
