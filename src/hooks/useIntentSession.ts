import { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiFetch,
  attachPromptToComposer,
  copyTextReliable,
  hasActiveConversation,
  isSidecarHost,
  sendPromptToConversation,
  subscribeWorkspaceSync,
} from '../sidecar';
import type { AppMode, PinItem, PreviewManifest } from '../types';
import { buildPinsPayload, formatPromptForAI } from '../utils/formatPrompt';

export interface UseIntentSessionOptions {
  mode: AppMode;
  initialStatus: string;
  activeSourceLabel?: string;
  onManifest: (manifest: PreviewManifest) => void;
  onOtherModeManifest?: (manifest: PreviewManifest) => void;
}

export function useIntentSession<T extends PinItem>({
  mode,
  initialStatus,
  activeSourceLabel,
  onManifest,
  onOtherModeManifest,
}: UseIntentSessionOptions) {
  const [pins, setPins] = useState<T[]>([]);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const nextNumRef = useRef(1);

  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [workspaceLabel, setWorkspaceLabel] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [attached, setAttached] = useState(false);
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState(initialStatus);

  const lastManifestKeyRef = useRef<string>('');
  const onManifestRef = useRef(onManifest);
  const onOtherModeRef = useRef(onOtherModeManifest);
  onManifestRef.current = onManifest;
  onOtherModeRef.current = onOtherModeManifest;

  const isSidecar = isSidecarHost();
  const canDirectSend = isSidecar && hasActiveConversation();

  const dispatchManifest = useCallback(
    (manifest: PreviewManifest | null | undefined, versionKey?: string) => {
      if (!manifest || !manifest.sourceType) return;
      const key = versionKey || JSON.stringify(manifest);
      if (key === lastManifestKeyRef.current) return;
      lastManifestKeyRef.current = key;

      const is3D =
        manifest.sourceType === 'step' ||
        manifest.sourceType === 'ipt' ||
        manifest.sourceType === 'gltf' ||
        manifest.sourceType === 'stl' ||
        manifest.mode === '3d';
      const targetMode: AppMode = is3D ? '3d' : '2d';
      if (targetMode !== mode) {
        onOtherModeRef.current?.(manifest);
        return;
      }
      onManifestRef.current(manifest);
    },
    [mode],
  );

  const pullPreviewOnce = useCallback(
    async (force = false) => {
      try {
        const res = await apiFetch('/api/preview');
        if (!res.ok) return;
        const data = (await res.json()) as { preview?: PreviewManifest | null; version?: string };
        if (force) lastManifestKeyRef.current = '';
        if (data?.preview) {
          dispatchManifest(data.preview, data.version);
        }
      } catch {
        // 離線時靜默忽略
      }
    },
    [dispatchManifest],
  );

  // 初始化：同步工作區、確認後端連線、建立熱更新監聽（Sidecar 輪詢 + Vite HMR）
  useEffect(() => {
    let active = true;

    const unsubWs = subscribeWorkspaceSync((wsPath) => {
      if (!active) return;
      const parts = wsPath.split(/[\\/]/).filter(Boolean);
      setWorkspaceLabel(parts[parts.length - 1] || wsPath);
      void pullPreviewOnce(false);
    });

    apiFetch('/api/health')
      .then(async (r) => {
        if (!active) return;
        setBridgeOnline(r.ok);
        if (r.ok) {
          const info = (await r.json().catch(() => null)) as { workspaceRoot?: string } | null;
          if (active && info?.workspaceRoot) {
            const parts = info.workspaceRoot.split(/[\\/]/).filter(Boolean);
            setWorkspaceLabel((prev) => prev || parts[parts.length - 1] || '');
          }
        }
      })
      .catch(() => active && setBridgeOnline(false));

    void pullPreviewOnce(false);

    // 輕量輪詢（僅在頁面可見時執行），讓 AI 覆寫 preview_manifest.json 後 1.5 秒內自動更新
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void pullPreviewOnce(false);
      }
    }, 1500);

    if (import.meta.hot) {
      const handler = (payload: { preview?: PreviewManifest | null }) => {
        if (payload?.preview) dispatchManifest(payload.preview);
      };
      import.meta.hot.on('intentpin:preview-updated', handler);
      return () => {
        active = false;
        window.clearInterval(timer);
        unsubWs();
        import.meta.hot?.off('intentpin:preview-updated', handler);
      };
    }

    return () => {
      active = false;
      window.clearInterval(timer);
      unsubWs();
    };
  }, [dispatchManifest, pullPreviewOnce]);

  const handleAddPin = useCallback((draft: Omit<T, 'id'>) => {
    const id = `#${nextNumRef.current++}`;
    const item = { ...draft, id } as T;
    setPins((prev) => [...prev, item]);
    setSelectedPinId(id);
  }, []);

  const handleSelectPin = useCallback((id: string | null, shouldFocus = false) => {
    setSelectedPinId(id);
    if (id && shouldFocus) {
      setFocusTick((t) => t + 1);
    }
  }, []);

  const handleUpdateInstruction = useCallback((id: string, instruction: string) => {
    setPins((prev) => prev.map((p) => (p.id === id ? { ...p, instruction } : p)));
  }, []);

  const handleDeletePin = useCallback((id: string) => {
    setPins((prev) => prev.filter((p) => p.id !== id));
    setSelectedPinId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearAll = useCallback(() => {
    setPins([]);
    setSelectedPinId(null);
    setStatus(`已清空所有 ${mode.toUpperCase()} 標註`);
  }, [mode]);

  const syncPinsToDisk = useCallback(async () => {
    const payload = buildPinsPayload(pins, activeSourceLabel);
    const res = await apiFetch('/api/pins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }, [pins, activeSourceLabel]);

  const handleSyncBridge = useCallback(async () => {
    setSyncing(true);
    try {
      await syncPinsToDisk();
      setStatus('已同步寫入 .intentboard/pins.json');
    } catch (err) {
      setStatus(`同步失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncing(false);
    }
  }, [syncPinsToDisk]);

  const handleCopyPrompt = useCallback(async () => {
    const text = formatPromptForAI(pins, activeSourceLabel);
    const ok = await copyTextReliable(text);
    void syncPinsToDisk().catch(() => undefined);
    if (ok) {
      setCopied(true);
      setStatus(`已複製 ${pins.length} 筆標註（並同步存檔），可直接貼進對話框`);
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      setStatus('剪貼簿受限，已改同步寫入 .intentboard/pins.json');
    }
  }, [pins, activeSourceLabel, syncPinsToDisk]);

  const handleAttachComposer = useCallback(async () => {
    const text = formatPromptForAI(pins, activeSourceLabel);
    void syncPinsToDisk().catch(() => undefined);
    const ok = attachPromptToComposer(mode, activeSourceLabel, text, pins.length);
    if (ok) {
      setAttached(true);
      setStatus(`已將 ${pins.length} 筆標註附加到對話輸入框，可直接補說明送出`);
      window.setTimeout(() => setAttached(false), 1800);
    } else {
      await handleCopyPrompt();
    }
  }, [mode, pins, activeSourceLabel, syncPinsToDisk, handleCopyPrompt]);

  const handleSendToAI = useCallback(async () => {
    const text = formatPromptForAI(pins, activeSourceLabel);
    setSending(true);
    try {
      await syncPinsToDisk().catch(() => undefined);
      await sendPromptToConversation(text);
      setStatus(`已直接送出 ${pins.length} 筆標註給目前對話的 AI`);
    } catch (err) {
      // 若發送失敗，自動退回附加到輸入框，絕不遺失使用者輸入的標註
      const fallbackAttached = attachPromptToComposer(mode, activeSourceLabel, text, pins.length);
      setStatus(
        fallbackAttached
          ? '直傳失敗，已自動改掛到對話輸入框（直接按 Enter 送出）'
          : `發送失敗：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSending(false);
    }
  }, [mode, pins, activeSourceLabel, syncPinsToDisk]);

  return {
    pins,
    selectedPinId,
    focusTick,
    bridgeOnline,
    workspaceLabel,
    isSidecar,
    canDirectSend,
    copied,
    attached,
    sending,
    syncing,
    status,
    setStatus,
    handleAddPin,
    handleSelectPin,
    handleUpdateInstruction,
    handleDeletePin,
    handleClearAll,
    handleCopyPrompt,
    handleAttachComposer,
    handleSendToAI,
    handleSyncBridge,
    handleReloadPreview: () => void pullPreviewOnce(true),
  };
}
