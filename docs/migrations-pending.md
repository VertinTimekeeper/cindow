> **已废弃（仅作历史记录）**
>
> 这份待执行 SQL 清单基于早期的 snake_case + uuid 草案（`db/schema.postgres.sql`），
> 已被 `prisma/migrations/20261115120000_baseline` 取代，**不要再照着它建表或改列**。
> 唯一真源：`prisma/schema.prisma`；结构变更一律生成 `prisma/migrations/` 下的迁移，
> 用 `npx prisma migrate deploy` 应用。保留本文件只为追溯早期手工 SQL 的取舍。

# 待执行的数据库变更（生产 PostgreSQL）

本文件只记录**需要维护者手工执行**的 SQL，不生成 `prisma/migrations/`，也不运行 `prisma migrate dev`。
本地开发库用 `npx prisma db push` 同步即可；生产变更请在维护窗口按下面五类语句执行，执行前先跑一次 `scripts/backup-db.sh`。

> 命名约定：表名与列名沿用 `db/schema.postgres.sql` 的 snake_case。
> `role` 落地为 `text`。如果生产库仍保留设计草案里的 `user_role` 枚举（值为 `user/creator/admin`），
> 需要先把枚举值迁移成大写，或把应用里的 `"ADMIN"` 判定改成兼容小写，二选一。

```sql
BEGIN;

-- ========== 1. 加列 ==========
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'USER';
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE videos ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS deleted_at timestamptz(3);

-- reports 的结构化视频外键（新列，先允许为空）
ALTER TABLE reports ADD COLUMN IF NOT EXISTS video_id uuid;

-- 已有 role 列时统一默认值，并把历史小写角色归一成大写。
-- 注意：如果 role 仍是 user_role 枚举，upper(role) 会因类型不匹配而失败，
-- 必须先转成 text 再归一化，因此这里用 DO 块按实际类型分支。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role'
      AND data_type = 'USER-DEFINED'
  ) THEN
    ALTER TABLE users ALTER COLUMN role TYPE text USING role::text;
  END IF;
END $$;

ALTER TABLE users ALTER COLUMN role SET DEFAULT 'USER';
UPDATE users SET role = upper(role) WHERE role IN ('user', 'creator', 'admin');

-- ========== 2. 改可空 ==========
-- reports.video_id 必须可空，视频被硬删后只置空外键，不删举报记录
ALTER TABLE reports ALTER COLUMN video_id DROP NOT NULL;
-- 若生产库已有 camelCase 的 "videoId"，用下面这句代替：
-- ALTER TABLE reports ALTER COLUMN "videoId" DROP NOT NULL;

-- ========== 3. 加外键 ==========
-- reports.video_id -> videos.id，ON DELETE SET NULL
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reports_video_id_fkey') THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_video_id_fkey
      FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- comments / danmaku / video_likes / favorites / watch_history 统一级联删除
-- Prisma 默认约束名形如 <表>_<列>_fkey，先删后建，保证幂等
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('comments',      'comments_video_id_fkey'),
    ('danmaku',       'danmaku_video_id_fkey'),
    ('video_likes',   'video_likes_video_id_fkey'),
    ('favorites',     'favorites_video_id_fkey'),
    ('watch_history', 'watch_history_video_id_fkey')
  ) AS t(tbl, con) LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', item.tbl, item.con);
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE ON UPDATE CASCADE',
      item.tbl, item.con
    );
  END LOOP;
END $$;

-- ========== 4. 加唯一索引 ==========
-- 游标固定为 (created_at DESC, id DESC)，唯一键同时承担索引职责。
-- 注意：不要创建带 sort: Desc 的 @@index，PostgreSQL provider 会校验失败。
CREATE UNIQUE INDEX IF NOT EXISTS videos_created_at_id_key
  ON videos (created_at, id);

-- ========== 5. 时区与弹幕精度 ==========
-- 所有时间列统一为 timestamptz(3)。旧列若是 timestamp without time zone，
-- 按 UTC 墙上时间解释（应用一直以 UTC 写入）；已是 timestamptz 的只调整精度，避免二次平移。
DO $$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT c.table_name, c.column_name, c.data_type, c.datetime_precision
    FROM information_schema.columns c
    JOIN (VALUES
      ('users',         'created_at'),
      ('users',         'updated_at'),
      ('sessions',      'expires_at'),
      ('sessions',      'created_at'),
      ('videos',        'created_at'),
      ('videos',        'published_at'),
      ('videos',        'updated_at'),
      ('comments',      'created_at'),
      ('comments',      'deleted_at'),
      ('danmaku',       'created_at'),
      ('video_likes',   'created_at'),
      ('coins',         'created_at'),
      ('favorites',     'created_at'),
      ('follows',       'created_at'),
      ('watch_history', 'updated_at'),
      ('reports',       'created_at')
    ) AS t(tbl, col)
      ON c.table_name = t.tbl AND c.column_name = t.col
    WHERE c.table_schema = 'public'
  LOOP
    IF item.data_type = 'timestamp without time zone' THEN
      EXECUTE format(
        'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz(3) USING %I AT TIME ZONE ''UTC''',
        item.table_name, item.column_name, item.column_name
      );
    ELSIF item.data_type = 'timestamp with time zone'
      AND item.datetime_precision IS DISTINCT FROM 3 THEN
      EXECUTE format(
        'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz(3)',
        item.table_name, item.column_name
      );
    END IF;
  END LOOP;
END $$;

-- 弹幕出现时间从定点数改为双精度，对应 Prisma 的 Float
ALTER TABLE danmaku
  ALTER COLUMN time_sec TYPE double precision
  USING time_sec::double precision;

COMMIT;
```

## 执行后自检

```sql
-- 列是否存在
SELECT table_name, column_name, is_nullable, column_default
FROM information_schema.columns
WHERE (table_name = 'users'  AND column_name IN ('role', 'totp_secret', 'totp_enabled'))
   OR (table_name = 'videos' AND column_name IN ('is_hidden', 'is_deleted', 'deleted_at'))
   OR (table_name = 'reports' AND column_name IN ('video_id', 'videoId'));

-- 外键删除策略
SELECT conname, confdeltype
FROM pg_constraint
WHERE conname IN (
  'reports_video_id_fkey',
  'comments_video_id_fkey',
  'danmaku_video_id_fkey',
  'video_likes_video_id_fkey',
  'favorites_video_id_fkey',
  'watch_history_video_id_fkey'
);
-- confdeltype: c = CASCADE, n = SET NULL

-- 唯一索引
SELECT indexname, indexdef FROM pg_indexes WHERE indexname = 'videos_created_at_id_key';

-- 时区：期望 0 行（所有 public 时间列都应是 timestamptz(3)）
SELECT table_name, column_name, data_type, datetime_precision
FROM information_schema.columns
WHERE table_schema = 'public'
  AND data_type = 'timestamp without time zone';

-- 弹幕时间精度
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'danmaku' AND column_name = 'time_sec';
-- 期望 data_type = double precision
```
