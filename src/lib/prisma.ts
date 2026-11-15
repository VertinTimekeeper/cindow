import { PrismaClient } from "@prisma/client";

// 开发环境下 Next.js 热重载会反复执行模块，把客户端挂到 globalThis 复用，
// 避免每次热更新都新建连接池、最终耗尽数据库连接。
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
