import { useEffect, useRef, useState } from 'react';
import type { PinItem } from '../types';

export interface PinSidebarProps {
  pins: PinItem[];
  selectedPinId: string | null;
  /** 2D 模式下若某些 DOM 標註因切換分頁或收合選單暫時不可見，可標示提醒 */
  hiddenPinIds?: ReadonlySet<string>;
  layout: 'side' | 'bottom';
  isSidecar: boolean;
  canDirectSend: boolean;
  copied: boolean;
  attached: boolean;
  sending: boolean;
  syncing: boolean;
  onSelectPin: (id: string, shouldFocus?: boolean) => void;
  onUpdateInstruction: (id: string, instruction: string) => void;
  onDeletePin: (id: string) => void;
  onClearAll: () => void;
  onCopyPrompt: () => void;
  onAttachComposer: () => void;
  onSendToAI: () => void;
  onSyncBridge: () => void;
}

export function PinSidebar({
  pins,
  selectedPinId,
  hiddenPinIds,
  layout,
  isSidecar,
  canDirectSend,
  copied,
  attached,
  sending,
  syncing,
  onSelectPin,
  onUpdateInstruction,
  onDeletePin,
  onClearAll,
  onCopyPrompt,
  onAttachComposer,
  onSendToAI,
  onSyncBridge,
}: PinSidebarProps) {
  const inputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const [drawerOpen, setDrawerOpen] = useState(true);

  // 新增或點選標註時自動展開抽屜並聚焦到說明框
  useEffect(() => {
    if (!selectedPinId) return;
    if (layout === 'bottom') {
      setDrawerOpen(true);
    }
    const timer = window.setTimeout(() => {
      const el = inputRefs.current[selectedPinId];
      if (el && document.activeElement !== el) {
        el.focus();
      }
    }, 20);
    return () => window.clearTimeout(timer);
  }, [selectedPinId, layout]);

  const isBottom = layout === 'bottom';

  const actionButtons = isSidecar ? (
    <div className="space-y-1.5">
      <button
        type="button"
        disabled={pins.length === 0 || sending}
        onClick={canDirectSend ? onSendToAI : onAttachComposer}
        className="w-full rounded-lg bg-sky-500 py-2 text-xs font-bold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
      >
        {sending
          ? '送出中...'
          : canDirectSend
            ? `直接送給 AI（${pins.length}）`
            : attached
              ? '已附加到對話輸入框 ✓'
              : `附加到對話輸入框（${pins.length}）`}
      </button>
      <div className="grid grid-cols-3 gap-1.5">
        {canDirectSend && (
          <button
            type="button"
            disabled={pins.length === 0}
            onClick={onAttachComposer}
            className="rounded-md border border-slate-700 bg-slate-800/80 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            title="掛載成對話輸入框附件，不直接發送"
          >
            {attached ? '已附加 ✓' : '附加輸入框'}
          </button>
        )}
        <button
          type="button"
          disabled={pins.length === 0}
          onClick={onCopyPrompt}
          className={`rounded-md border border-slate-700 bg-slate-800/80 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 ${
            canDirectSend ? '' : 'col-span-2'
          }`}
        >
          {copied ? '已複製 ✓' : '複製'}
        </button>
        <button
          type="button"
          disabled={pins.length === 0 || syncing}
          onClick={onSyncBridge}
          className="rounded-md border border-slate-700 bg-slate-800/80 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          title="同步寫入 .intentboard/pins.json"
        >
          {syncing ? '存檔中' : '同步 JSON'}
        </button>
      </div>
    </div>
  ) : (
    <div className="space-y-1.5">
      <button
        type="button"
        disabled={pins.length === 0}
        onClick={onCopyPrompt}
        className="w-full rounded-lg bg-sky-500 py-2 text-xs font-bold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
      >
        {copied ? '已複製給 AI ✓（直接貼到聊天室）' : '一鍵複製給 AI'}
      </button>
      <button
        type="button"
        disabled={pins.length === 0 || syncing}
        onClick={onSyncBridge}
        className="w-full rounded-lg border border-slate-700 bg-slate-800/80 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {syncing ? '寫入中...' : '同步到 .intentboard/pins.json'}
      </button>
    </div>
  );

  // 窄側邊欄摺疊成底欄膠囊時，只佔 40px 高度讓畫布滿版顯示
  if (isBottom && !drawerOpen) {
    return (
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-900 px-3">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-200 hover:text-sky-300"
        >
          <span>▲</span>
          <span>標註清單</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-sky-400">
            {pins.length}
          </span>
        </button>
        <div className="flex items-center gap-1.5">
          {pins.length > 0 && (
            <>
              <button
                type="button"
                onClick={onCopyPrompt}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                {copied ? '已複製 ✓' : '複製'}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={isSidecar ? (canDirectSend ? onSendToAI : onAttachComposer) : onCopyPrompt}
                className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-sky-400"
              >
                {sending ? '送出中...' : canDirectSend ? '送給 AI' : '附加輸入框'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <aside
      className={
        isBottom
          ? 'flex max-h-[42vh] min-h-[180px] shrink-0 flex-col border-t border-slate-800 bg-slate-900/98'
          : 'flex h-full w-[290px] shrink-0 flex-col border-l border-slate-800 bg-slate-900/95'
      }
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          {isBottom && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded px-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title="收合標註清單以放大畫布"
            >
              ▼
            </button>
          )}
          <span>標註清單</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-sky-400">
            {pins.length}
          </span>
        </div>
        {pins.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-[11px] text-slate-400 hover:text-rose-400"
          >
            全部清空
          </button>
        )}
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
        {pins.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs leading-relaxed text-slate-500">
            在畫布點選目標或框選區域，標註會自動出現在這裡。
          </div>
        ) : (
          pins.map((pin) => {
            const selected = pin.id === selectedPinId;
            const isHiddenInView = hiddenPinIds?.has(pin.id) ?? false;
            return (
              <div
                key={pin.id}
                onClick={() => onSelectPin(pin.id, true)}
                className={`cursor-pointer rounded-xl border p-2 transition ${
                  selected
                    ? 'border-amber-400/70 bg-slate-800/90'
                    : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        selected ? 'bg-amber-400 text-slate-950' : 'bg-rose-500 text-white'
                      }`}
                    >
                      {pin.id}
                    </span>
                    <span className="truncate font-mono text-[11px] text-sky-300">
                      {pin.space === '2d'
                        ? pin.selector ?? (pin.kind === 'image_box' ? '框選區域' : '點位座標')
                        : pin.meshName}
                    </span>
                    {isHiddenInView && (
                      <span
                        className="shrink-0 rounded bg-slate-800 px-1 py-0.5 text-[9px] text-amber-300"
                        title="目標元素已切換分頁、收合或隱藏，切回該頁時標註會自動復現"
                      >
                        不在視圖
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePin(pin.id);
                    }}
                    className="shrink-0 rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                    title="刪除此標註"
                  >
                    ✕
                  </button>
                </div>

                <div className="mt-1 truncate font-mono text-[10px] text-slate-400">
                  {pin.space === '2d'
                    ? `px(${pin.rect.x}, ${pin.rect.y}, ${pin.rect.w}×${pin.rect.h}) · ${pin.rect.normX}%, ${pin.rect.normY}%`
                    : `Hit[${pin.hitPoint.join(', ')}] · N[${pin.faceNormal.join(', ')}]`}
                </div>

                <textarea
                  ref={(el) => {
                    inputRefs.current[pin.id] = el;
                  }}
                  rows={2}
                  value={pin.instruction}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onUpdateInstruction(pin.id, e.target.value)}
                  placeholder="輸入要 AI 改什麼（例：往右移 20px、把這面外推 5mm）..."
                  className="mt-1.5 w-full resize-none rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-slate-800 p-2.5">{actionButtons}</div>
    </aside>
  );
}
