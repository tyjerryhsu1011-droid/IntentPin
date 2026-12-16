export type AppMode = '2d' | '3d';

export type Vec3 = [number, number, number];

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 相對於整個畫布／圖片寬高的百分比 (0~100) */
  normX: number;
  normY: number;
  normW: number;
  normH: number;
}

export interface Pin2D {
  id: string;
  space: '2d';
  kind: 'dom' | 'image_point' | 'image_box';
  instruction: string;
  selector?: string;
  tagName?: string;
  textSnippet?: string;
  /** 同 selector 多元素時的索引，協助 DOM 重建後精準重新掛回 */
  domIndex?: number;
  /** HTML 上自由框選／點位建立當下的捲動偏移，捲動頁面時用來連動位置 */
  scrollOrigin?: { x: number; y: number };
  rect: Rect2D;
}

export interface Pin3D {
  id: string;
  space: '3d';
  instruction: string;
  meshName: string;
  hitPoint: Vec3;
  faceNormal: Vec3;
  bboxSize?: Vec3;
}

export type PinItem = Pin2D | Pin3D;

export interface Source2D {
  type: 'html_inline' | 'html_url' | 'image';
  label: string;
  url?: string;
  htmlContent?: string;
  width: number;
  height: number;
}

export interface Source3D {
  type: 'demo' | 'gltf' | 'stl';
  label: string;
  url?: string;
}

export interface PreviewManifest {
  mode?: AppMode;
  sourceType: 'html_inline' | 'html_url' | 'image' | 'svg' | 'step' | 'ipt' | 'gltf' | 'stl';
  sourceUri: string;
  htmlContent?: string;
  title?: string;
  viewport?: { width?: number; height?: number };
}

export function resolveAssetUrl(uri: string): string {
  const trimmed = uri.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/api/')
  ) {
    return trimmed;
  }
  return `/api/asset?path=${encodeURIComponent(trimmed)}`;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
