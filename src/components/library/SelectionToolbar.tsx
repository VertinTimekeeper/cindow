"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/icons/Icon";

/**
 * 批量工具条：手机端吸底，桌面贴在列表上方。
 * 批量移除是不可逆操作，必须先经过一次内联确认。
 */
export function SelectionToolbar({
  selectedCount,
  pageCount,
  confirming,
  busy,
  onSelectAll,
  onClear,
  onAskRemove,
  onConfirmRemove,
  onCancelConfirm,
}: {
  selectedCount: number;
  pageCount: number;
  confirming: boolean;
  busy: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onAskRemove: () => void;
  onConfirmRemove: () => void;
  onCancelConfirm: () => void;
}) {
  const askRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const prevConfirming = useRef(confirming);

  // 二次确认会把「移除所选」整行换成确认行，焦点不能掉到 body 上
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (prevConfirming.current) askRef.current?.focus();
    prevConfirming.current = confirming;
  }, [confirming]);

  return (
    // 吸底工具条要躲开 iPhone 底部手势条：safe-area 只在本组件内联补，不写进 globals.css
    <div
      className="sticky bottom-0 z-20 mt-4 rounded-md border border-line-strong bg-surface px-3 pt-2 shadow-md"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)" }}
    >
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink">
            确认移除已选的 {selectedCount} 项？批量移除不能撤销。
          </span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" onClick={onCancelConfirm} disabled={busy}>
              取消
            </Button>
            <Button size="sm" ref={confirmRef} variant="danger" onClick={onConfirmRemove} disabled={busy}>
              <Icon name="trash" size={16} />
              {busy ? "移除中…" : "确认移除"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button size="sm" variant="ghost" onClick={onSelectAll} disabled={pageCount === 0}>
            全选本页
          </Button>
          <span className="text-xs text-muted">
            已选 <span className="tabular-nums text-ink">{selectedCount}</span> 项
          </span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="ghost" onClick={onClear} disabled={selectedCount === 0}>
              取消选择
            </Button>
            <Button
              size="sm"
              ref={askRef}
              variant="danger"
              onClick={onAskRemove}
              disabled={selectedCount === 0}
            >
              <Icon name="trash" size={16} />
              移除所选
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
