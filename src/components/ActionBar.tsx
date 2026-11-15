"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { formatCount } from "@/lib/format";
import { Icon } from "./icons/Icon";

/** 单条视频每人最多投 2 枚，与后端 COIN_PER_VIDEO_LIMIT 保持一致 */
const COIN_LIMIT = 2;

export function ActionBar({
  videoId,
  likeCount,
  coinCount,
  favoriteCount,
  isFavorited,
  isSaved,
  isLoggedIn,
}: {
  videoId: string;
  likeCount: number;
  coinCount: number;
  favoriteCount: number;
  isFavorited: boolean;
  isSaved: boolean;
  isLoggedIn: boolean;
}) {
  const router = useRouter();
  const [favorited, setFavorited] = useState(isFavorited);
  const [saved, setSaved] = useState(isSaved);
  const [favCount, setFavCount] = useState(favoriteCount);
  // 点赞/投币：服务端渲染只给了计数，登录态与「是否已点过/已投几枚」由 GET 补齐
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(likeCount);
  const [coinAmount, setCoinAmount] = useState(0);
  const [coins, setCoins] = useState(coinCount);
  const [coinBalance, setCoinBalance] = useState(0);
  const [busy, setBusy] = useState<null | "favorite" | "later" | "like" | "coin">(null);
  const [hint, setHint] = useState("");

  const loginHref = `/login?next=${encodeURIComponent(`/watch/${videoId}`)}`;
  const coinFull = coinAmount >= COIN_LIMIT;

  function flash(text: string) {
    setHint(text);
    window.setTimeout(() => setHint(""), 2500);
  }

  // 进页面先读一次真实状态：已点赞？已投几枚？余额多少？
  // 读取失败不阻塞页面——按钮仍可点，点击时接口会再次校验并给出明确错误
  useEffect(() => {
    if (!isLoggedIn) return;
    const controller = new AbortController();
    let closed = false;

    async function load() {
      try {
        const [likeRes, coinRes] = await Promise.all([
          fetch(`/api/videos/${videoId}/like`, { signal: controller.signal, cache: "no-store" }),
          fetch(`/api/videos/${videoId}/coin`, { signal: controller.signal, cache: "no-store" }),
        ]);
        const [likeData, coinData] = await Promise.all([
          likeRes.json().catch(() => null),
          coinRes.json().catch(() => null),
        ]);
        if (closed) return;
        if (likeRes.ok && likeData) {
          setLiked(Boolean(likeData.liked));
          if (typeof likeData.likeCount === "number") setLikes(likeData.likeCount);
        }
        if (coinRes.ok && coinData) {
          if (typeof coinData.amount === "number") setCoinAmount(coinData.amount);
          if (typeof coinData.coinCount === "number") setCoins(coinData.coinCount);
          if (typeof coinData.coinBalance === "number") setCoinBalance(coinData.coinBalance);
        }
      } catch {
        // 静默：初始化失败不弹提示，用户点击时再走接口
      }
    }

    void load();
    return () => {
      closed = true;
      controller.abort();
    };
  }, [isLoggedIn, videoId]);

  async function toggleFavorite() {
    if (!isLoggedIn) {
      router.push(`/login?next=/watch/${videoId}`);
      return;
    }
    if (busy) return;

    const next = !favorited;
    setBusy("favorite");
    // 乐观更新：失败时回滚，避免数字与真实收藏状态不一致
    setFavorited(next);
    setFavCount((n) => Math.max(0, n + (next ? 1 : -1)));

    try {
      const res = await fetch(`/api/videos/${videoId}/favorite`, {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) throw new Error("favorite failed");
      flash(next ? "已收藏" : "已取消收藏");
      router.refresh();
    } catch {
      setFavorited(!next);
      setFavCount((n) => Math.max(0, n + (next ? -1 : 1)));
      flash("操作失败，请稍后再试");
    } finally {
      setBusy(null);
    }
  }

  async function toggleWatchLater() {
    if (!isLoggedIn) {
      router.push(`/login?next=/watch/${videoId}`);
      return;
    }
    if (busy) return;

    const next = !saved;
    setBusy("later");
    setSaved(next);

    try {
      const res = await fetch(
        next
          ? "/api/library/watch-later"
          : `/api/library/watch-later?videoId=${encodeURIComponent(videoId)}`,
        next
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ videoId }),
            }
          : { method: "DELETE" },
      );
      if (!res.ok) throw new Error("watch later failed");
      flash(next ? "已加入稍后再看" : "已从稍后再看移除");
      router.refresh();
    } catch {
      setSaved(!next);
      flash("操作失败，请稍后再试");
    } finally {
      setBusy(null);
    }
  }

  async function toggleLike() {
    if (!isLoggedIn) {
      router.push(loginHref);
      return;
    }
    if (busy) return;

    const next = !liked;
    // 乐观更新：先翻转图标与计数，失败再按原值回滚
    setBusy("like");
    setLiked(next);
    setLikes((n) => Math.max(0, n + (next ? 1 : -1)));

    try {
      const res = await fetch(`/api/videos/${videoId}/like`, { method: next ? "POST" : "DELETE" });
      const data = await res.json().catch(() => null);

      if (res.status === 401) {
        setLiked(!next);
        setLikes((n) => Math.max(0, n + (next ? -1 : 1)));
        router.push(loginHref);
        return;
      }
      if (!res.ok) throw new Error("like failed");

      // 以服务端返回的计数为准（并发下本地 ±1 可能不准）
      if (typeof data?.likeCount === "number") setLikes(data.likeCount);
      if (typeof data?.liked === "boolean") setLiked(data.liked);
      flash(next ? "已点赞" : "已取消点赞");
      router.refresh();
    } catch {
      setLiked(!next);
      setLikes((n) => Math.max(0, n + (next ? -1 : 1)));
      flash("点赞失败，请稍后再试");
    } finally {
      setBusy(null);
    }
  }

  async function giveCoin() {
    if (!isLoggedIn) {
      router.push(loginHref);
      return;
    }
    if (busy) return;
    if (coinFull) {
      flash(`每条视频最多投 ${COIN_LIMIT} 枚硬币，已投满`);
      return;
    }

    // 记下点击前的三个数，回滚时原样恢复（余额可能本来就是 0，不能靠 ±1 反推）
    const snapshot = { amount: coinAmount, count: coins, balance: coinBalance };
    function rollback() {
      setCoinAmount(snapshot.amount);
      setCoins(snapshot.count);
      setCoinBalance(snapshot.balance);
    }

    // 每次点击投 1 枚；乐观更新额度、计数与余额
    setBusy("coin");
    setCoinAmount(snapshot.amount + 1);
    setCoins(snapshot.count + 1);
    setCoinBalance(snapshot.balance - 1);

    try {
      const res = await fetch(`/api/videos/${videoId}/coin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 1 }),
      });
      const data = await res.json().catch(() => null);

      if (res.status === 401) {
        rollback();
        router.push(loginHref);
        return;
      }
      if (!res.ok) {
        rollback();
        const code = (data as { error?: { code?: string } } | null)?.error?.code;
        if (res.status === 409 || code === "COIN_LIMIT") {
          flash(`每条视频最多投 ${COIN_LIMIT} 枚硬币，已投满`);
        } else if (code === "INSUFFICIENT_COINS") {
          flash("硬币余额不足，无法投币");
        } else {
          flash(apiErrorMessage(data, "投币失败，请稍后再试"));
        }
        return;
      }

      if (typeof data?.amount === "number") setCoinAmount(data.amount);
      if (typeof data?.coinCount === "number") setCoins(data.coinCount);
      if (typeof data?.coinBalance === "number") setCoinBalance(data.coinBalance);
      const remaining = typeof data?.remaining === "number" ? data.remaining : COIN_LIMIT - snapshot.amount - 1;
      flash(remaining > 0 ? `投币成功，本条视频还可投 ${remaining} 枚` : "投币成功，本条视频已投满");
      router.refresh();
    } catch {
      rollback();
      flash("投币失败，请稍后再试");
    } finally {
      setBusy(null);
    }
  }

  const base =
    "flex h-11 items-center gap-1.5 rounded-md border px-3.5 text-sm transition disabled:opacity-50";
  const on = "border-accent bg-accent-soft font-medium text-accent-strong";
  const off = "border-line-strong bg-surface text-ink-soft hover:border-accent hover:text-accent";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void toggleLike()}
        disabled={busy === "like"}
        aria-pressed={liked}
        aria-label={liked ? "取消点赞" : "点赞"}
        title={liked ? "取消点赞" : isLoggedIn ? "点赞" : "登录后才能点赞"}
        className={`${base} ${liked ? on : off}`}
      >
        <Icon name="like" size={16} />
        <span>{liked ? "已点赞" : "点赞"}</span>
        <span className="tabular-nums text-xs text-muted">{formatCount(likes)}</span>
      </button>

      <button
        type="button"
        onClick={() => void giveCoin()}
        disabled={busy === "coin" || coinFull}
        title={
          coinFull
            ? `已投满 ${COIN_LIMIT} 币`
            : isLoggedIn
              ? coinBalance > 0
                ? `投 1 币（余额 ${coinBalance}）`
                : "硬币余额不足"
              : "登录后才能投币"
        }
        className={`${base} ${coinFull ? "cursor-not-allowed border-line bg-surface-soft text-muted" : off}`}
      >
        <Icon name="spark" size={16} />
        <span>{coinFull ? `已投满 ${COIN_LIMIT} 币` : "投币"}</span>
        <span className="tabular-nums text-xs text-muted">{formatCount(coins)}</span>
      </button>

      <button
        type="button"
        onClick={() => void toggleFavorite()}
        disabled={busy === "favorite"}
        aria-pressed={favorited}
        className={`${base} ${favorited ? on : off}`}
      >
        <Icon name="bookmark" size={16} />
        <span>{favorited ? "已收藏" : "收藏"}</span>
        <span className="tabular-nums text-xs text-muted">{formatCount(favCount)}</span>
      </button>

      <button
        type="button"
        onClick={() => void toggleWatchLater()}
        disabled={busy === "later"}
        aria-pressed={saved}
        className={`${base} ${saved ? on : off}`}
      >
        <Icon name="clock" size={16} />
        {saved ? "已加入稍后再看" : "稍后再看"}
      </button>

      {/* live region 常驻，文案变化才会被读屏播报；随条件挂载常常读不到 */}
      <span className="text-xs text-muted" role="status" aria-live="polite">
        {hint}
      </span>
    </div>
  );
}
