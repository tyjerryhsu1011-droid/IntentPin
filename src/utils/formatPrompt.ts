import type { PinItem } from '../types';

export interface PinsExportPayload {
  updatedAt: string;
  sourceLabel?: string;
  pins: Array<Record<string, unknown>>;
}

export function buildPinsPayload(pins: PinItem[], sourceLabel?: string): PinsExportPayload {
  return {
    updatedAt: new Date().toISOString(),
    ...(sourceLabel ? { sourceLabel } : {}),
    pins: pins.map((pin) => {
      if (pin.space === '2d') {
        const base: Record<string, unknown> = {
          id: pin.id,
          space: '2d',
          kind: pin.kind,
          instruction: pin.instruction || '(尚未填寫說明)',
          px: { x: pin.rect.x, y: pin.rect.y, w: pin.rect.w, h: pin.rect.h },
          pct: { x: pin.rect.normX, y: pin.rect.normY, w: pin.rect.normW, h: pin.rect.normH },
        };
        if (pin.selector) base.cssSelector = pin.selector;
        if (pin.tagName) base.tag = pin.tagName;
        if (pin.textSnippet) base.text = pin.textSnippet;
        return base;
      }

      return {
        id: pin.id,
        space: '3d',
        meshName: pin.meshName,
        hitPoint: pin.hitPoint,
        faceNormal: pin.faceNormal,
        ...(pin.bboxSize ? { bboxSize: pin.bboxSize } : {}),
        instruction: pin.instruction || '(尚未填寫說明)',
      };
    }),
  };
}

/**
 * 輸出極度精簡、省 Token 且可直接貼進對話框給 AI 執行的標註清單。
 */
export function formatPromptForAI(pins: PinItem[], sourceLabel?: string): string {
  if (pins.length === 0) {
    return '（目前尚無標註）';
  }

  const lines: string[] = [
    `請依據以下精確標註位置修改${sourceLabel ? `（目標：${sourceLabel}）` : ''}：`,
    '',
  ];

  for (const pin of pins) {
    const note = pin.instruction.trim() || '(請依此位置處理)';
    if (pin.space === '2d') {
      if (pin.kind === 'dom') {
        lines.push(
          `- [${pin.id}] DOM \`${pin.selector}\`${pin.textSnippet ? ` ("${pin.textSnippet}")` : ''} @ (${pin.rect.x}, ${pin.rect.y}, ${pin.rect.w}×${pin.rect.h}px): ${note}`,
        );
      } else if (pin.kind === 'image_box') {
        lines.push(
          `- [${pin.id}] 框選區域 (${pin.rect.normX}%, ${pin.rect.normY}%, 寬 ${pin.rect.normW}% × 高 ${pin.rect.normH}% | ${pin.rect.x},${pin.rect.y},${pin.rect.w}×${pin.rect.h}px): ${note}`,
        );
      } else {
        lines.push(
          `- [${pin.id}] 點位 (${pin.rect.normX}%, ${pin.rect.normY}% | ${pin.rect.x}, ${pin.rect.y}px): ${note}`,
        );
      }
    } else {
      const hp = `[${pin.hitPoint.join(', ')}]`;
      const fn = `[${pin.faceNormal.join(', ')}]`;
      lines.push(`- [${pin.id}] 3D Mesh \`${pin.meshName}\` @ hitPoint=${hp}, faceNormal=${fn}: ${note}`);
    }
  }

  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(buildPinsPayload(pins, sourceLabel), null, 2));
  lines.push('```');

  return lines.join('\n');
}
