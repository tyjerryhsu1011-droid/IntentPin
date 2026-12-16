import { useCallback, useEffect, useRef, useState } from 'react';
import { PinSidebar } from '../components/PinSidebar';
import { Stage3D } from '../components/Stage3D';
import { useIntentSession } from '../hooks/useIntentSession';
import type { Pin3D, PreviewManifest, Source3D } from '../types';

export function App3D() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<'side' | 'bottom'>('side');
  const [source3D, setSource3D] = useState<Source3D>({ type: 'demo', label: '範例機械組件' });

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
    if (
      manifest.sourceType === 'step' ||
      manifest.sourceType === 'ipt' ||
      manifest.sourceType === 'gltf' ||
      manifest.sourceType === 'stl'
    ) {
      setSource3D({
        type: manifest.sourceType === 'stl' ? 'stl' : 'gltf',
        label: manifest.title || manifest.sourceUri,
        url: manifest.sourceUri,
      });
    }
  }, []);

  const session = useIntentSession<Pin3D>({
    mode: '3d',
    initialStatus: '3D 就緒：拖入 .step / .stp / .ipt 或點擊範例表面標註法向量',
    activeSourceLabel: source3D.label,
    onManifest: (manifest) => {
      handleManifest(manifest);
      session.setStatus(`已載入 AI 推送 3D 模型：${manifest.title || manifest.sourceUri}`);
    },
    onOtherModeManifest: (manifest) => {
      session.setStatus(`偵測到 2D 預覽（${manifest.title || manifest.sourceUri}），請開 IntentPin 2D 面板`);
    },
  });

  return (
    <div
      ref={containerRef}
      className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100"
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-mono text-xs font-bold tracking-tight text-amber-400">
            IntentPin 3D
          </span>
          <span className="truncate text-[11px] text-slate-400">{source3D.label}</span>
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
          <Stage3D
            source={source3D}
            pins={session.pins}
            selectedPinId={session.selectedPinId}
            onChangeSource={setSource3D}
            onAddPin={session.handleAddPin}
            onSelectPin={session.handleSelectPin}
            onStatus={session.setStatus}
          />
        </main>

        <PinSidebar
          pins={session.pins}
          selectedPinId={session.selectedPinId}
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
