import { useCallback, useEffect, useRef, useState } from 'react';
import { PinSidebar } from '../components/PinSidebar';
import { Stage2D } from '../components/Stage2D';
import { useIntentSession } from '../hooks/useIntentSession';
import { resolveAssetUrl, type Pin2D, type PreviewManifest, type Source2D } from '../types';

export function App2D() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<'side' | 'bottom'>('side');
  const [source2D, setSource2D] = useState<Source2D | null>(null);
  const [hiddenPinIds, setHiddenPinIds] = useState<Set<string>>(() => new Set());

  // 依面板實際寬度自動切換左右並排／上下抽屜，適配 Antigravity 側邊欄寬度
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const update = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        setLayout(el.clientWidth < 740 ? 'bottom' : 'side');
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handleManifest = useCallback((manifest: PreviewManifest) => {
    const w = manifest.viewport?.width ?? 960;
    const h = manifest.viewport?.height ?? 680;
    if (manifest.sourceType === 'html_inline') {
      setSource2D({
        type: 'html_inline',
        label: manifest.title || manifest.sourceUri || 'AI 預覽 HTML',
        htmlContent: manifest.htmlContent ?? '',
        width: w,
        height: h,
      });
    } else if (manifest.sourceType === 'html_url') {
      setSource2D({
        type: 'html_url',
        label: manifest.title || manifest.sourceUri,
        url: resolveAssetUrl(manifest.sourceUri),
        width: w,
        height: h,
      });
    } else {
      setSource2D({
        type: 'image',
        label: manifest.title || manifest.sourceUri,
        url: resolveAssetUrl(manifest.sourceUri),
        width: w,
        height: h,
      });
    }
  }, []);

  const session = useIntentSession<Pin2D>({
    mode: '2d',
    initialStatus: '2D 就緒：Ctrl+V 貼截圖、拖入 HTML/圖片，或等待 AI 推送預覽',
    activeSourceLabel: source2D?.label,
    onManifest: (manifest) => {
      handleManifest(manifest);
      session.setStatus(`已載入 AI 推送預覽：${manifest.title || manifest.sourceUri}`);
    },
    onOtherModeManifest: (manifest) => {
      session.setStatus(`偵測到 3D 預覽（${manifest.title || manifest.sourceUri}），請開 IntentPin 3D 面板`);
    },
  });

  const handleHiddenChange = useCallback((next: Set<string>) => {
    setHiddenPinIds((prev) => {
      if (prev.size === next.size && [...prev].every((id) => next.has(id))) return prev;
      return next;
    });
  }, []);

  return (
    <div
      ref={containerRef}
      className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100"
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-mono text-xs font-bold tracking-tight text-sky-400">
            IntentPin 2D
          </span>
          {session.workspaceLabel && (
            <span className="hidden truncate rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 ring-1 ring-slate-800 sm:inline">
              {session.workspaceLabel}
            </span>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2 text-[11px] text-slate-400">
          <span className="truncate">{session.status}</span>
          <button
            type="button"
            onClick={session.handleReloadPreview}
            className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
            title="立即重新讀取 AI 預覽清單"
          >
            ↻
          </button>
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${session.bridgeOnline ? 'bg-emerald-400' : 'bg-slate-600'}`}
            title={session.bridgeOnline ? '本地後端連線中' : '離線'}
          />
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 ${layout === 'bottom' ? 'flex-col' : 'flex-row'}`}>
        <main className="min-h-0 min-w-0 flex-1">
          <Stage2D
            source={source2D}
            pins={session.pins}
            selectedPinId={session.selectedPinId}
            focusTick={session.focusTick}
            onChangeSource={setSource2D}
            onAddPin={session.handleAddPin}
            onSelectPin={session.handleSelectPin}
            onHiddenPinsChange={handleHiddenChange}
            onStatus={session.setStatus}
          />
        </main>

        <PinSidebar
          pins={session.pins}
          selectedPinId={session.selectedPinId}
          hiddenPinIds={hiddenPinIds}
          layout={layout}
          isSidecar={session.isSidecar}
          canDirectSend={session.canDirectSend}
          copied={session.copied}
          attached={session.attached}
          sending={session.sending}
          syncing={session.syncing}
          onSelectPin={session.handleSelectPin}
          onUpdateInstruction={session.handleUpdateInstruction}
          onDeletePin={session.handleDeletePin}
          onClearAll={session.handleClearAll}
          onCopyPrompt={session.handleCopyPrompt}
          onAttachComposer={session.handleAttachComposer}
          onSendToAI={session.handleSendToAI}
          onSyncBridge={session.handleSyncBridge}
        />
      </div>
    </div>
  );
}
