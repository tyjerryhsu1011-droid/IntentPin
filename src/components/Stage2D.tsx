import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  resolveAssetUrl,
  round2,
  type Pin2D,
  type Rect2D,
  type Source2D,
} from '../types';

export type Tool2DMode = 'probe' | 'box' | 'interact';

export interface Stage2DProps {
  source: Source2D | null;
  pins: Pin2D[];
  selectedPinId: string | null;
  focusTick: number;
  onChangeSource: (src: Source2D | null) => void;
  onAddPin: (pin: Omit<Pin2D, 'id'>) => void;
  onSelectPin: (id: string | null, shouldFocus?: boolean) => void;
  onHiddenPinsChange?: (hiddenIds: Set<string>) => void;
  onStatus: (msg: string) => void;
}

interface HoveredElement {
  x: number;
  y: number;
  w: number;
  h: number;
  selector: string;
  tagName: string;
  textSnippet: string;
}

interface LivePinPos {
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
}

const DEMO_HTML = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: #0f172a; color: #e2e8f0; padding: 24px; }
  .header { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; background: #1e293b; border-radius: 12px; border: 1px solid #334155; }
  .brand { font-weight: 700; font-size: 17px; color: #38bdf8; }
  .nav { display: flex; gap: 10px; }
  .nav button { background: #334155; color: #f8fafc; border: 0; padding: 7px 12px; border-radius: 8px; cursor: pointer; }
  .nav button.primary { background: #0284c7; }
  .grid { display: grid; grid-template-columns: 200px 1fr; gap: 16px; margin-top: 18px; }
  .sidebar { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
  .menu-item { padding: 9px 12px; border-radius: 8px; background: #0f172a; font-size: 13px; }
  .main { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 18px; }
  .kpi-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 14px 0; }
  .kpi-card { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 14px; }
  .kpi-val { font-size: 22px; font-weight: 700; color: #38bdf8; margin-top: 4px; }
  .long-list { margin-top: 16px; display: flex; flex-direction: column; gap: 10px; }
  .list-row { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 14px; font-size: 13px; color: #cbd5e1; }
  .cta-bar { display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; }
  #submit-btn { background: #22c55e; color: #052e16; font-weight: 700; border: 0; padding: 9px 18px; border-radius: 8px; }
  #cancel-btn { background: transparent; color: #94a3b8; border: 1px solid #475569; padding: 9px 16px; border-radius: 8px; }
</style>
</head>
<body>
  <header class="header" id="top-nav">
    <div class="brand">Demo Dashboard</div>
    <div class="nav">
      <button id="btn-export">匯出報表</button>
      <button id="btn-new" class="primary">+ 新增任務</button>
    </div>
  </header>
  <div class="grid">
    <aside class="sidebar" id="left-sidebar">
      <div class="menu-item">總覽儀表板</div>
      <div class="menu-item">排程任務</div>
      <div class="menu-item">系統設定</div>
    </aside>
    <main class="main" id="main-panel">
      <h2 id="panel-title" style="margin:0 0 8px 0;">今日運作摘要</h2>
      <p style="margin:0;color:#94a3b8;font-size:13px;">點選任一元素插大頭針，再上下捲動頁面即可驗證標註層即時跟隨樣本移動。</p>
      <div class="kpi-row">
        <div class="kpi-card" id="kpi-orders"><div>處理中訂單</div><div class="kpi-val">128</div></div>
        <div class="kpi-card" id="kpi-latency"><div>平均延遲</div><div class="kpi-val">42 ms</div></div>
        <div class="kpi-card" id="kpi-health"><div>系統健康度</div><div class="kpi-val">99.8%</div></div>
      </div>
      <div class="long-list">
        <div class="list-row" id="row-1">捲動連動測試列 #1 — 插針後滾輪捲動此頁，紅框會緊貼本卡片移動</div>
        <div class="list-row" id="row-2">捲動連動測試列 #2 — 按住滑鼠中鍵可直接平移整個畫布</div>
        <div class="list-row" id="row-3">捲動連動測試列 #3 — Ctrl + 滾輪可縮放整個畫布</div>
        <div class="list-row" id="row-4">捲動連動測試列 #4 — 支援切換「框選區域」或「互動瀏覽」</div>
      </div>
      <div class="cta-bar">
        <button id="cancel-btn">取消</button>
        <button id="submit-btn">儲存變更</button>
      </div>
    </main>
  </div>
</body>
</html>`;

function buildCssSelector(el: Element): string {
  if (el.id) return `#${CSS.escape ? CSS.escape(el.id) : el.id}`;
  const parts: string[] = [];
  let cur: Element | null = el;
  let depth = 0;

  while (cur && cur.nodeType === 1 && depth < 5) {
    const tag = cur.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    if (cur.id) {
      parts.unshift(`#${CSS.escape ? CSS.escape(cur.id) : cur.id}`);
      break;
    }
    let seg = tag;
    const cls =
      typeof cur.className === 'string'
        ? cur.className
            .trim()
            .split(/\s+/)
            .filter((c) => c && !c.includes(':') && !c.includes('/') && !c.includes('['))
            .slice(0, 2)
        : [];
    if (cls.length > 0) {
      seg += `.${cls.join('.')}`;
    } else if (cur.parentElement) {
      const siblings = Array.from(cur.parentElement.children).filter(
        (c) => c.tagName === cur?.tagName,
      );
      if (siblings.length > 1) {
        seg += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
    }
    parts.unshift(seg);
    cur = cur.parentElement;
    depth += 1;
  }

  return parts.join(' > ') || el.tagName.toLowerCase();
}

function getDomIndex(doc: Document, selector: string, el: Element): number {
  try {
    const list = Array.from(doc.querySelectorAll(selector));
    const idx = list.indexOf(el);
    return idx >= 0 ? idx : 0;
  } catch {
    return 0;
  }
}

function isElementVisible(el: Element, win: Window): boolean {
  if (!el.isConnected) return false;
  if (el.getClientRects().length === 0) return false;
  const style = win.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const r = el.getBoundingClientRect();
  return r.width > 0.5 || r.height > 0.5;
}

function makeRect2D(x: number, y: number, w: number, h: number, totalW: number, totalH: number): Rect2D {
  const safeW = Math.max(1, totalW);
  const safeH = Math.max(1, totalH);
  return {
    x: round2(x),
    y: round2(y),
    w: round2(w),
    h: round2(h),
    normX: round2((x / safeW) * 100),
    normY: round2((y / safeH) * 100),
    normW: round2((w / safeW) * 100),
    normH: round2((h / safeH) * 100),
  };
}

export function Stage2D({
  source,
  pins,
  selectedPinId,
  focusTick,
  onChangeSource,
  onAddPin,
  onSelectPin,
  onHiddenPinsChange,
  onStatus,
}: Stage2DProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pathInput, setPathInput] = useState('');
  const [toolMode, setToolMode] = useState<Tool2DMode>('probe');
  const [crossOriginFallback, setCrossOriginFallback] = useState(false);
  const [iframeLoadTick, setIframeLoadTick] = useState(0);
  const [hoveredEl, setHoveredEl] = useState<HoveredElement | null>(null);

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const scaleRef = useRef(scale);
  const panRef = useRef(pan);
  scaleRef.current = scale;
  panRef.current = pan;

  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const lastMiddleClickRef = useRef(0);

  // 保存每個 DOM 標註對應的真實 Element 參照，確保捲動／切換互動狀態時 100% 即時連動
  const pinElementsRef = useRef<Map<string, Element>>(new Map());
  const pendingBindElRef = useRef<Element | null>(null);
  const [livePositions, setLivePositions] = useState<Record<string, LivePinPos>>({});

  const [boxDraft, setBoxDraft] = useState<{ startX: number; startY: number; curX: number; curY: number } | null>(
    null,
  );
  const boxDraftRef = useRef(boxDraft);
  boxDraftRef.current = boxDraft;
  const [isDragOver, setIsDragOver] = useState(false);

  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const fitToView = useCallback((contentW: number, contentH: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const vw = Math.max(160, el.clientWidth - 28);
    const vh = Math.max(160, el.clientHeight - 28);
    const nextScale = Math.min(1, Math.min(vw / contentW, vh / contentH));
    const clamped = Math.max(0.12, round2(nextScale));
    setScale(clamped);
    setPan({
      x: Math.round((el.clientWidth - contentW * clamped) / 2),
      y: Math.round((el.clientHeight - contentH * clamped) / 2),
    });
  }, []);

  // 切換來源時自動歸位並清掉舊的 DOM 元素參照快取
  useEffect(() => {
    pinElementsRef.current.clear();
    setLivePositions({});
    setHoveredEl(null);
    if (source) {
      fitToView(source.width, source.height);
    }
  }, [source?.url, source?.htmlContent, source?.type, fitToView]);

  // 側邊欄拉寬拉窄或由隱藏（0x0）初次展開時保持畫面置中不跑偏
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let prevW = el.clientWidth;
    let prevH = el.clientHeight;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const nextW = el.clientWidth;
        const nextH = el.clientHeight;
        if (nextW < 40 || nextH < 40) return;
        // 若從隱藏狀態（0x0）展開且已有來源，直接重新置中縮放到視口
        if ((prevW < 40 || prevH < 40) && sourceRef.current) {
          fitToView(sourceRef.current.width, sourceRef.current.height);
        } else if (Math.abs(nextW - prevW) > 4 || Math.abs(nextH - prevH) > 4) {
          const dx = (nextW - prevW) / 2;
          const dy = (nextH - prevH) / 2;
          setPan((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
        }
        prevW = nextW;
        prevH = nextH;
      });
    });
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [fitToView]);

  // 新 DOM 標註進來後立即把剛剛點中的 Element 綁到該 Pin ID
  useEffect(() => {
    if (pendingBindElRef.current && pins.length > 0) {
      const newest = pins[pins.length - 1];
      if (newest && newest.kind === 'dom' && !pinElementsRef.current.has(newest.id)) {
        pinElementsRef.current.set(newest.id, pendingBindElRef.current);
      }
      pendingBindElRef.current = null;
    }
    // 清理已刪除的 pin 參照
    const validIds = new Set(pins.map((p) => p.id));
    for (const id of pinElementsRef.current.keys()) {
      if (!validIds.has(id)) pinElementsRef.current.delete(id);
    }
  }, [pins]);

  /** 依指定外層視口座標進行以滑鼠為中心的縮放（外層與 iframe 內 Ctrl+滾輪共用） */
  const zoomAtViewportPoint = useCallback((clientX: number, clientY: number, deltaY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cursorX = clientX - rect.left;
    const cursorY = clientY - rect.top;
    const curScale = scaleRef.current;
    const curPan = panRef.current;
    const factor = deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = Math.min(4, Math.max(0.12, round2(curScale * factor)));
    const ratio = nextScale / curScale;
    setPan({
      x: cursorX - (cursorX - curPan.x) * ratio,
      y: cursorY - (cursorY - curPan.y) * ratio,
    });
    setScale(nextScale);
  }, []);

  /** 核心同步引擎：重算所有 HTML 標註在目前 iframe 視口內的即時位置與可見性 */
  const syncLivePositions = useCallback(() => {
    const src = sourceRef.current;
    const iframe = iframeRef.current;
    if (!src || src.type === 'image' || !iframe) {
      setLivePositions({});
      onHiddenPinsChange?.(new Set());
      return;
    }

    let doc: Document | null = null;
    let win: Window | null = null;
    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
    } catch {
      return;
    }
    if (!doc || !win || !doc.documentElement) return;

    const scrollX = win.scrollX || doc.documentElement?.scrollLeft || 0;
    const scrollY = win.scrollY || doc.documentElement?.scrollTop || 0;

    const next: Record<string, LivePinPos> = {};
    const hidden = new Set<string>();

    for (const pin of pinsRef.current) {
      if (pin.kind === 'dom') {
        let el = pinElementsRef.current.get(pin.id) ?? null;
        if (!el || !el.isConnected) {
          el = null;
          if (pin.selector) {
            try {
              const matches = doc.querySelectorAll(pin.selector);
              if (matches.length > 0) {
                el = matches[pin.domIndex ?? 0] ?? matches[0];
                if (el) pinElementsRef.current.set(pin.id, el);
              }
            } catch {
              el = null;
            }
          }
        }

        if (el && isElementVisible(el, win)) {
          const r = el.getBoundingClientRect();
          next[pin.id] = {
            x: round2(r.left),
            y: round2(r.top),
            w: round2(r.width),
            h: round2(r.height),
            visible: true,
          };
        } else {
          next[pin.id] = { x: pin.rect.x, y: pin.rect.y, w: pin.rect.w, h: pin.rect.h, visible: false };
          hidden.add(pin.id);
        }
      } else if (pin.scrollOrigin) {
        // HTML 頁面上的自由框選／點位：扣掉頁面捲動差值，跟著樣本一起滑動
        next[pin.id] = {
          x: round2(pin.rect.x - (scrollX - pin.scrollOrigin.x)),
          y: round2(pin.rect.y - (scrollY - pin.scrollOrigin.y)),
          w: pin.rect.w,
          h: pin.rect.h,
          visible: true,
        };
      } else {
        next[pin.id] = {
          x: pin.rect.x,
          y: pin.rect.y,
          w: pin.rect.w,
          h: pin.rect.h,
          visible: true,
        };
      }
    }

    setLivePositions(next);
    onHiddenPinsChange?.(hidden);
  }, [onHiddenPinsChange]);

  // 點選右側清單條目時，自動把 HTML 樣本捲動到該標註元素位置
  useEffect(() => {
    if (!selectedPinId || focusTick === 0) return;
    const el = pinElementsRef.current.get(selectedPinId);
    if (el && el.isConnected) {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        window.setTimeout(syncLivePositions, 180);
      } catch {
        // 略過
      }
    }
  }, [selectedPinId, focusTick, syncLivePositions]);

  // pins 變動時立刻同步一次座標
  useEffect(() => {
    syncLivePositions();
  }, [pins, iframeLoadTick, syncLivePositions]);

  // 全域滑鼠拖曳平移／放開監聽（避免滑鼠拖進 iframe 或離開畫布時卡住）
  useEffect(() => {
    const onWinMove = (e: MouseEvent) => {
      if (panDragRef.current) {
        setPan({
          x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
          y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
        });
      }
    };
    const onWinUp = () => {
      panDragRef.current = null;
    };
    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, []);

  // 同源 iframe 掛載：DOM 探針 + 即時捲動/變動連動引擎 + 中鍵平移/Ctrl滾輪縮放轉發
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !source || source.type === 'image') {
      return undefined;
    }

    let doc: Document | null = null;
    let win: Window | null = null;
    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
    } catch {
      setCrossOriginFallback(true);
      onStatus('此網頁屬外部跨網域，無法讀取 DOM，已改用「框選／點位」標註層');
      return undefined;
    }
    if (!doc || !win || !doc.documentElement) return undefined;

    setCrossOriginFallback(false);

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncLivePositions();
      });
    };

    // 1. 探針滑過與點擊（僅 probe 模式攔截）
    const onMove = (ev: MouseEvent) => {
      // 若正在中鍵拖曳平移，從 iframe 座標換算成外層螢幕座標持續平移
      if (panDragRef.current) {
        const ir = iframe.getBoundingClientRect();
        const screenX = ir.left + ev.clientX * scaleRef.current;
        const screenY = ir.top + ev.clientY * scaleRef.current;
        setPan({
          x: panDragRef.current.origX + (screenX - panDragRef.current.startX),
          y: panDragRef.current.origY + (screenY - panDragRef.current.startY),
        });
        return;
      }

      if (toolMode !== 'probe') return;
      const target = ev.target as Element | null;
      if (!target || target === doc?.documentElement || target === doc?.body) {
        setHoveredEl(null);
        return;
      }
      const r = target.getBoundingClientRect();
      const text = (target.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32);
      setHoveredEl({
        x: round2(r.left),
        y: round2(r.top),
        w: round2(r.width),
        h: round2(r.height),
        selector: buildCssSelector(target),
        tagName: target.tagName.toLowerCase(),
        textSnippet: text,
      });
    };

    const onClick = (ev: MouseEvent) => {
      if (toolMode !== 'probe' || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const target = ev.target as Element | null;
      if (!target || target === doc?.documentElement || !doc) return;
      const r = target.getBoundingClientRect();
      const selector = buildCssSelector(target);
      const domIndex = getDomIndex(doc, selector, target);
      const text = (target.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 36);
      pendingBindElRef.current = target;
      onAddPin({
        space: '2d',
        kind: 'dom',
        selector,
        domIndex,
        tagName: target.tagName.toLowerCase(),
        textSnippet: text || undefined,
        rect: makeRect2D(r.left, r.top, r.width, r.height, source.width, source.height),
        instruction: '',
      });
      onStatus(`已標註 DOM：${selector}`);
    };

    // 2. iframe 內中鍵平移 + 連點中鍵歸位
    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button === 1) {
        ev.preventDefault();
        const now = Date.now();
        if (now - lastMiddleClickRef.current < 320) {
          fitToView(source.width, source.height);
          lastMiddleClickRef.current = 0;
          return;
        }
        lastMiddleClickRef.current = now;
        const ir = iframe.getBoundingClientRect();
        const screenX = ir.left + ev.clientX * scaleRef.current;
        const screenY = ir.top + ev.clientY * scaleRef.current;
        panDragRef.current = {
          startX: screenX,
          startY: screenY,
          origX: panRef.current.x,
          origY: panRef.current.y,
        };
      }
    };

    const onMouseUp = () => {
      panDragRef.current = null;
    };

    // 3. Ctrl + 滾輪縮放外層畫布；直接滾輪讓網頁自然捲動且透過 capture scroll 同步標註
    const onWheel = (ev: WheelEvent) => {
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        const ir = iframe.getBoundingClientRect();
        const screenX = ir.left + ev.clientX * scaleRef.current;
        const screenY = ir.top + ev.clientY * scaleRef.current;
        zoomAtViewportPoint(screenX, screenY, ev.deltaY);
      } else {
        scheduleSync();
      }
    };

    const onLeave = () => setHoveredEl(null);

    doc.addEventListener('mousemove', onMove, true);
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('mousedown', onMouseDown, true);
    doc.addEventListener('mouseup', onMouseUp, true);
    doc.addEventListener('mouseleave', onLeave, true);
    doc.addEventListener('wheel', onWheel, { passive: false, capture: true });

    // 關鍵：capture=true 捕捉任何內部 overflow 捲動容器的 scroll 事件
    doc.addEventListener('scroll', scheduleSync, true);
    win.addEventListener('scroll', scheduleSync, { passive: true });
    win.addEventListener('resize', scheduleSync);
    doc.addEventListener('transitionend', scheduleSync, true);
    doc.addEventListener('animationend', scheduleSync, true);

    const mo = new MutationObserver(scheduleSync);
    if (doc.documentElement) {
      mo.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'open', 'aria-hidden', 'aria-expanded', 'data-state'],
      });
    }

    const ro = new ResizeObserver(scheduleSync);
    if (doc.documentElement) ro.observe(doc.documentElement);

    if (doc.body) {
      doc.body.style.cursor = toolMode === 'probe' ? 'crosshair' : '';
    }

    scheduleSync();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      mo.disconnect();
      ro.disconnect();
      try {
        doc?.removeEventListener('mousemove', onMove, true);
        doc?.removeEventListener('click', onClick, true);
        doc?.removeEventListener('mousedown', onMouseDown, true);
        doc?.removeEventListener('mouseup', onMouseUp, true);
        doc?.removeEventListener('mouseleave', onLeave, true);
        doc?.removeEventListener('wheel', onWheel, true);
        doc?.removeEventListener('scroll', scheduleSync, true);
        win?.removeEventListener('scroll', scheduleSync);
        win?.removeEventListener('resize', scheduleSync);
        doc?.removeEventListener('transitionend', scheduleSync, true);
        doc?.removeEventListener('animationend', scheduleSync, true);
        if (doc?.body) doc.body.style.cursor = '';
      } catch {
        // iframe 已卸載
      }
    };
  }, [source, toolMode, iframeLoadTick, onAddPin, onStatus, fitToView, zoomAtViewportPoint, syncLivePositions]);

  const loadImageFile = useCallback(
    (file: File | Blob, label: string) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        onChangeSource({
          type: 'image',
          label,
          url,
          width: img.naturalWidth || 1280,
          height: img.naturalHeight || 720,
        });
        setCrossOriginFallback(false);
        onStatus(`已載入圖片：${label} (${img.naturalWidth}×${img.naturalHeight})`);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        onStatus('圖片讀取失敗');
      };
      img.src = url;
    },
    [onChangeSource, onStatus],
  );

  const loadHtmlFile = useCallback(
    async (file: File) => {
      const htmlContent = await file.text();
      onChangeSource({
        type: 'html_inline',
        label: file.name,
        htmlContent,
        width: 960,
        height: 680,
      });
      setToolMode('probe');
      setCrossOriginFallback(false);
      onStatus(`已載入 HTML：${file.name}（DOM 探針與圖層連動已啟用）`);
    },
    [onChangeSource, onStatus],
  );

  // 全域支援 Ctrl+V 貼上剪貼簿截圖
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            loadImageFile(blob, `剪貼簿截圖_${new Date().toLocaleTimeString('zh-TW', { hour12: false })}`);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadImageFile]);

  const handleLoadFromPath = () => {
    const raw = pathInput.trim().replace(/^["']|["']$/g, '');
    if (!raw) return;
    const lower = raw.toLowerCase();
    const resolved = resolveAssetUrl(raw);
    if (/\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(lower)) {
      const img = new Image();
      img.onload = () => {
        onChangeSource({
          type: 'image',
          label: raw,
          url: resolved,
          width: img.naturalWidth || 1280,
          height: img.naturalHeight || 720,
        });
        setCrossOriginFallback(false);
        onStatus(`已載入圖片：${raw} (${img.naturalWidth}×${img.naturalHeight})`);
      };
      img.onerror = () => onStatus(`找不到或無法載入圖片：${raw}`);
      img.src = resolved;
      return;
    }
    onChangeSource({
      type: 'html_url',
      label: raw,
      url: resolved,
      width: 960,
      height: 680,
    });
    setToolMode('probe');
    setCrossOriginFallback(false);
    onStatus(`已載入網頁：${raw}`);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name)) {
      loadImageFile(file, file.name);
    } else if (/\.html?$/i.test(file.name)) {
      void loadHtmlFile(file);
    } else {
      onStatus('2D 版僅支援圖片（PNG/JPG/WebP/SVG）或 HTML 檔案');
    }
  };

  // 外層畫布中鍵平移與滾輪縮放
  const handleViewportMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      const now = Date.now();
      if (now - lastMiddleClickRef.current < 320 && source) {
        fitToView(source.width, source.height);
        lastMiddleClickRef.current = 0;
        return;
      }
      lastMiddleClickRef.current = now;
      panDragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (!source) return;
    zoomAtViewportPoint(e.clientX, e.clientY, e.deltaY);
  };

  // 圖片／框選覆蓋層：點選與自由拖拉紅框
  const getLocalCoord = (e: ReactMouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(source?.width ?? 0, (e.clientX - r.left) / scale)),
      y: Math.max(0, Math.min(source?.height ?? 0, (e.clientY - r.top) / scale)),
    };
  };

  const commitBoxDraft = useCallback(() => {
    const draft = boxDraftRef.current;
    const src = sourceRef.current;
    if (!draft || !src) return;
    setBoxDraft(null);

    const x = Math.min(draft.startX, draft.curX);
    const y = Math.min(draft.startY, draft.curY);
    const w = Math.abs(draft.curX - draft.startX);
    const h = Math.abs(draft.curY - draft.startY);

    // 若是在 HTML 網頁上拉自由紅框，記住當下捲動偏移以便捲動時連動
    let scrollOrigin: { x: number; y: number } | undefined;
    if (src.type !== 'image' && iframeRef.current) {
      try {
        const win = iframeRef.current.contentWindow;
        const doc = iframeRef.current.contentDocument;
        if (win && doc) {
          scrollOrigin = {
            x: win.scrollX || doc.documentElement?.scrollLeft || 0,
            y: win.scrollY || doc.documentElement?.scrollTop || 0,
          };
        }
      } catch {
        // 跨域不記錄捲動
      }
    }

    if (w >= 8 && h >= 8) {
      onAddPin({
        space: '2d',
        kind: 'image_box',
        scrollOrigin,
        rect: makeRect2D(x, y, w, h, src.width, src.height),
        instruction: '',
      });
      onStatus(`已框選區域 (${Math.round(w)}×${Math.round(h)}px)`);
    } else {
      onAddPin({
        space: '2d',
        kind: 'image_point',
        scrollOrigin,
        rect: makeRect2D(draft.startX, draft.startY, 0, 0, src.width, src.height),
        instruction: '',
      });
      onStatus(`已標註點位 (${Math.round(draft.startX)}, ${Math.round(draft.startY)})`);
    }
  }, [onAddPin, onStatus]);

  // 防止框選拖出覆蓋層外放開滑鼠造成殘留
  useEffect(() => {
    if (!boxDraft) return undefined;
    const onWinUp = () => commitBoxDraft();
    window.addEventListener('mouseup', onWinUp);
    return () => window.removeEventListener('mouseup', onWinUp);
  }, [boxDraft, commitBoxDraft]);

  const handleOverlayMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !source) return;
    const pt = getLocalCoord(e);
    setBoxDraft({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
  };

  const handleOverlayMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!boxDraft) return;
    const pt = getLocalCoord(e);
    setBoxDraft((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
  };

  const isHtmlMode = Boolean(source && source.type !== 'image');
  const showOverlayCapture = Boolean(
    source && (source.type === 'image' || crossOriginFallback || toolMode === 'box'),
  );
  const invPinScale = Math.min(1.6, Math.max(0.65, round2(1 / Math.max(0.2, scale))));

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-slate-950"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* 頂部緊湊工具列 */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs">
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLoadFromPath()}
          placeholder="貼本機 HTML / 圖片路徑（或 Ctrl+V 貼截圖）"
          className="min-w-[140px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleLoadFromPath}
          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
        >
          載入
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
        >
          選檔
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.html,.htm"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (/\.html?$/i.test(file.name)) {
              void loadHtmlFile(file);
            } else {
              loadImageFile(file, file.name);
            }
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => {
            onChangeSource({
              type: 'html_inline',
              label: '範例網頁 (Demo)',
              htmlContent: DEMO_HTML,
              width: 920,
              height: 600,
            });
            setToolMode('probe');
            setCrossOriginFallback(false);
            onStatus('已載入範例網頁：插針後滾動頁面可驗證標註即時跟隨');
          }}
          className="rounded bg-sky-600/20 px-2 py-1 text-sky-300 ring-1 ring-sky-500/40 hover:bg-sky-600/30"
        >
          範例
        </button>

        {isHtmlMode && !crossOriginFallback && (
          <div className="flex rounded-md bg-slate-950 p-0.5 ring-1 ring-slate-800">
            <button
              type="button"
              onClick={() => {
                setToolMode('probe');
                setHoveredEl(null);
              }}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                toolMode === 'probe' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="點選網頁元素抓 CSS Selector 並動態綁定位置"
            >
              探針
            </button>
            <button
              type="button"
              onClick={() => {
                setToolMode('box');
                setHoveredEl(null);
              }}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                toolMode === 'box' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="在網頁上自由拖拉紅框標註"
            >
              框選
            </button>
            <button
              type="button"
              onClick={() => {
                setToolMode('interact');
                setHoveredEl(null);
              }}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                toolMode === 'interact' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="正常點擊網頁按鈕與切分頁，已標註框會即時跟隨"
            >
              互動
            </button>
          </div>
        )}

        {source && (
          <button
            type="button"
            onClick={() => fitToView(source.width, source.height)}
            className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
            title="縮放至全圖（或連點中鍵）"
          >
            {Math.round(scale * 100)}%
          </button>
        )}
      </div>

      {/* 畫布主區域 */}
      <div
        ref={viewportRef}
        className="relative flex-1 overflow-hidden bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:20px_20px]"
        onMouseDown={handleViewportMouseDown}
        onWheel={handleWheel}
      >
        {!source ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-4 p-6 text-center">
            <div className="max-w-sm rounded-2xl border-2 border-dashed border-slate-700 bg-slate-900/60 px-7 py-8">
              <div className="text-base font-semibold text-slate-100">IntentPin 2D 探針 & 截圖標註</div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">
                直接按 <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">Ctrl + V</kbd> 貼上截圖，
                或拖曳圖片／<code className="text-sky-300">.html</code> 進來，也可以等 AI 直接推送預覽。
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  選擇圖片 / HTML
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeSource({
                      type: 'html_inline',
                      label: '範例網頁 (Demo)',
                      htmlContent: DEMO_HTML,
                      width: 920,
                      height: 600,
                    });
                    setToolMode('probe');
                    onStatus('已載入範例網頁，直接點選元素即可插大頭針');
                  }}
                  className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  試玩範例網頁
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              width: source.width,
              height: source.height,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
              transformOrigin: '0 0',
            }}
            className="relative shadow-2xl ring-1 ring-slate-700"
          >
            {source.type === 'image' ? (
              <img
                src={source.url}
                alt={source.label}
                draggable={false}
                onLoad={(e) => {
                  const nw = e.currentTarget.naturalWidth;
                  const nh = e.currentTarget.naturalHeight;
                  if (nw > 0 && nh > 0 && (nw !== source.width || nh !== source.height)) {
                    // 鎖定圖片真實像素寬高，杜絕預覽預設尺寸與實圖比例不符導致標註偏移
                    onChangeSource({ ...source, width: nw, height: nh });
                    fitToView(nw, nh);
                  }
                }}
                className="block h-full w-full select-none bg-slate-900"
              />
            ) : (
              <iframe
                ref={iframeRef}
                title="IntentPin 2D Preview"
                src={source.type === 'html_url' ? source.url : undefined}
                srcDoc={source.type === 'html_inline' ? source.htmlContent : undefined}
                onLoad={() => setIframeLoadTick((t) => t + 1)}
                className="h-full w-full border-0 bg-white"
              />
            )}

            {/* 嚴格對齊樣本邊界並裁切溢出的標註連動圖層 */}
            <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
              {/* DOM 探針懸停高亮框 */}
              {hoveredEl && toolMode === 'probe' && !crossOriginFallback && (
                <div
                  style={{
                    left: hoveredEl.x,
                    top: hoveredEl.y,
                    width: hoveredEl.w,
                    height: hoveredEl.h,
                  }}
                  className="absolute border-2 border-sky-400 bg-sky-400/15"
                >
                  <div className="absolute -top-6 left-0 whitespace-nowrap rounded bg-sky-500 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-950 shadow">
                    {hoveredEl.selector}
                  </div>
                </div>
              )}

              {/* 拖曳框選預覽 */}
              {boxDraft && (
                <div
                  style={{
                    left: Math.min(boxDraft.startX, boxDraft.curX),
                    top: Math.min(boxDraft.startY, boxDraft.curY),
                    width: Math.abs(boxDraft.curX - boxDraft.startX),
                    height: Math.abs(boxDraft.curY - boxDraft.startY),
                  }}
                  className="absolute border-2 border-dashed border-rose-400 bg-rose-500/15"
                />
              )}

              {/* 已插上的 2D 標註大頭針與紅框（HTML 採即時連動座標） */}
              {pins.map((pin) => {
                const live = isHtmlMode ? livePositions[pin.id] : undefined;
                if (live && !live.visible) return null;

                const rx = live ? live.x : pin.rect.x;
                const ry = live ? live.y : pin.rect.y;
                const rw = live ? live.w : pin.rect.w;
                const rh = live ? live.h : pin.rect.h;
                // 若整個標註區域已完全捲出樣本視口外，則暫不繪製避免殘留半顆圓點
                if (
                  rx + Math.max(rw, 4) < 0 ||
                  ry + Math.max(rh, 4) < 0 ||
                  rx > source.width ||
                  ry > source.height
                ) {
                  return null;
                }
                const pinBtnX = Math.max(14, Math.min(source.width - 14, rx));
                const pinBtnY = Math.max(14, Math.min(source.height - 14, ry));
                const selected = pin.id === selectedPinId;
                const hasBox = rw > 2 && rh > 2;

                return (
                  <div key={pin.id} className="pointer-events-none absolute inset-0">
                    {hasBox && (
                      <div
                        style={{
                          left: rx,
                          top: ry,
                          width: rw,
                          height: rh,
                        }}
                        className={`absolute border-2 ${
                          selected
                            ? 'border-amber-400 bg-amber-400/20'
                            : 'border-rose-500/85 bg-rose-500/10'
                        }`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPin(pin.id, false);
                      }}
                      style={{
                        left: pinBtnX,
                        top: pinBtnY,
                        transform: `translate(-50%, -50%) scale(${invPinScale})`,
                      }}
                      className={`pointer-events-auto absolute flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold shadow-lg ring-2 transition ${
                        selected
                          ? 'bg-amber-400 text-slate-950 ring-white'
                          : 'bg-rose-500 text-white ring-slate-950 hover:bg-rose-400'
                      }`}
                    >
                      {pin.id}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* 圖片／框選模式覆蓋層：攔截左鍵拖拉紅框與點選 */}
            {showOverlayCapture && (
              <div
                className="absolute inset-0 z-10 cursor-crosshair"
                onMouseDown={handleOverlayMouseDown}
                onMouseMove={handleOverlayMouseMove}
                onMouseUp={commitBoxDraft}
              />
            )}
          </div>
        )}

        {/* 拖曳提示遮罩 */}
        {isDragOver && (
          <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-sky-950/70 text-sm font-semibold text-sky-200">
            放開即可載入圖片或 HTML 檔案
          </div>
        )}

        {/* 左下角極簡手勢提示 */}
        {source && (
          <div className="pointer-events-none absolute bottom-2 left-2.5 z-30 rounded bg-slate-900/85 px-2 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-800">
            中鍵平移 · {isHtmlMode ? '滾輪捲頁 / Ctrl+滾輪縮放' : '滾輪縮放'} · 連點中鍵歸位
          </div>
        )}
      </div>
    </div>
  );
}
