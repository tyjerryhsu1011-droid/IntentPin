import type { AppMode } from './types';

export interface SidecarGlobal {
  conversationId?: string | null;
  fetch?: (url: string, options?: RequestInit) => Promise<Response>;
  getWorkspaceUris?: () => Promise<string[]>;
  onWorkspaceChange?: (listener: (uris: string[]) => void) => () => void;
  agent?: {
    sendMessage: (message: string, convId?: string) => Promise<unknown>;
    startConversation: (message: string, title?: string) => Promise<unknown>;
  };
  ui?: {
    addArtifactComment?: (payload: {
      id?: string;
      uri?: string;
      comment: string;
      selection?: string;
      pageTitle?: string;
      sidecarViewLink?: string;
      fallbackConversationId?: string;
    }) => void;
    replaceArtifactComment?: (payload: {
      id: string;
      uri?: string;
      comment: string;
      selection?: string;
      pageTitle?: string;
      sidecarViewLink?: string;
    }) => void;
    removeArtifactComment?: (id: string) => void;
    setTabTitle?: (title: string | null) => void;
  };
}

declare global {
  interface Window {
    sidecar?: SidecarGlobal;
  }
}

export function isSidecarHost(): boolean {
  return typeof window !== 'undefined' && Boolean(window.sidecar);
}

export function hasActiveConversation(): boolean {
  return Boolean(window.sidecar?.conversationId);
}

/** 透過 sidecar.fetch 自動夾帶 X-Sidecar-Token，本機 dev 環境自動退回原生 fetch */
export function apiFetch(url: string, options?: RequestInit): Promise<Response> {
  if (typeof window !== 'undefined' && window.sidecar?.fetch) {
    return window.sidecar.fetch(url, options);
  }
  return fetch(url, options);
}

/** 將 file:///D:/... URI 轉為 Windows 本機路徑 */
export function fileUriToLocalPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  try {
    const parsed = new URL(uri);
    let pathname = decodeURIComponent(parsed.pathname);
    // Windows 路徑會多一個前導斜線，如 /D:/Projects/MyApp
    if (/^\/[A-Za-z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }
    return pathname.replace(/\//g, '\\');
  } catch {
    return uri;
  }
}

/** 訂閱 Antigravity 當前工作區變更並通知本地後端 */
export function subscribeWorkspaceSync(onSynced?: (workspacePath: string) => void): () => void {
  const sc = window.sidecar;
  if (!sc) return () => undefined;

  let active = true;
  const pushUris = async (uris: string[]) => {
    if (!active || !uris || uris.length === 0) return;
    const paths = uris.map(fileUriToLocalPath).filter(Boolean);
    if (paths.length === 0) return;
    try {
      await apiFetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaces: paths }),
      });
      onSynced?.(paths[0]);
    } catch {
      // 略過短暫連線錯誤
    }
  };

  if (sc.getWorkspaceUris) {
    void sc.getWorkspaceUris().then(pushUris).catch(() => undefined);
  }
  const unsub = sc.onWorkspaceChange ? sc.onWorkspaceChange((uris) => void pushUris(uris)) : undefined;

  return () => {
    active = false;
    unsub?.();
  };
}

/** 可靠複製文字：先試 Clipboard API，Webview 受限時自動退回 execCommand */
export async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 退回傳統複製
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 將標註掛載為 Antigravity 對話輸入框的待發送評論卡片（使用者可補充文字後再發送） */
export function attachPromptToComposer(
  mode: AppMode,
  sourceLabel: string | undefined,
  promptText: string,
  pinCount: number,
): boolean {
  const ui = window.sidecar?.ui;
  if (!ui?.addArtifactComment) return false;
  const id = `intentpin-${mode}-bundle`;
  const sidecarViewLink = mode === '2d' ? 'sidecar://intentpin/pin2d/' : 'sidecar://intentpin/pin3d/';
  const label = sourceLabel ? `${sourceLabel} (${pinCount} 筆標註)` : `IntentPin ${mode.toUpperCase()} (${pinCount} 筆標註)`;

  ui.addArtifactComment({
    id,
    uri: sidecarViewLink,
    pageTitle: `IntentPin ${mode.toUpperCase()}`,
    selection: label,
    comment: promptText,
    sidecarViewLink,
    fallbackConversationId: window.sidecar?.conversationId ?? undefined,
  });
  return true;
}

/** 直接將標註送入目前 Antigravity 對話 */
export async function sendPromptToConversation(promptText: string): Promise<void> {
  const agent = window.sidecar?.agent;
  if (!agent?.sendMessage) {
    throw new Error('目前非 Antigravity 側邊欄環境，無法直傳對話');
  }
  const convId = window.sidecar?.conversationId;
  if (!convId) {
    throw new Error('偵測不到目前對話 ID，請改用「附加到輸入框」或「複製」');
  }
  await agent.sendMessage(promptText, convId);
}
