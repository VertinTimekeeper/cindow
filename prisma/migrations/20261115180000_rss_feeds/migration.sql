-- CreateTable
CREATE TABLE "FeedSource" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "site_url" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'rss',
    "section" TEXT NOT NULL DEFAULT 'rss',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "fetch_interval_min" INTEGER NOT NULL DEFAULT 30,
    "last_fetched_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "next_fetch_at" TIMESTAMPTZ(3),
    "etag" TEXT,
    "last_modified" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FeedSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedItem" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "guid" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "author" TEXT,
    "summary" TEXT,
    "cover_url" TEXT,
    "link" TEXT NOT NULL,
    "duration_sec" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FeedSource_url_key" ON "FeedSource"("url");

-- CreateIndex
CREATE INDEX "FeedSource_enabled_next_fetch_at_idx" ON "FeedSource"("enabled", "next_fetch_at");

-- CreateIndex
CREATE INDEX "FeedItem_published_at_id_idx" ON "FeedItem"("published_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FeedItem_source_id_guid_key" ON "FeedItem"("source_id", "guid");

-- AddForeignKey
ALTER TABLE "FeedItem" ADD CONSTRAINT "FeedItem_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "FeedSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
