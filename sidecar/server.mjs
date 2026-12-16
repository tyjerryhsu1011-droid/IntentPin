/**
 * IntentPin Antigravity Sidecar 共用核心伺服器
 * 支援 2D 與 3D 兩個獨立按需版本，零外部 npm 依賴，只用 Node 內建模組與官方 sidecar_sdk。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SidecarApp, Response } from 'sidecar_sdk';
import {
  convertCadFileToGlb,
  convertUploadedCadToStore,
  getUploadedGlb,
  isCadExtension,
} from './cadConverter.mjs';

const INTENT_DIR = '.intentboard';
const PREVIEW_FILE = 'preview_manifest.json';
const PINS_FILE = 'pins.json';

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.stl': 'model/stl',
  '.wasm': 'application/wasm',
};

function getMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

function isPathInside(candidate, root) {
  const normCandidate = path.resolve(candidate).toLowerCase();
  const normRoot = path.resolve(root).toLowerCase();
  return normCandidate === normRoot || normCandidate.startsWith(`${normRoot}${path.sep}`);
}

function fileUriToPath(raw) {
  if (!raw.startsWith('file://')) return raw;
  try {
    const u = new URL(raw);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return path.normalize(p);
  } catch {
    return raw;
  }
}

async function writeJsonAtomic(filePath, data) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, text, 'utf-8');
  try {
    await fsp.rename(tmp, filePath);
  } catch {
    await fsp.writeFile(filePath, text, 'utf-8');
    await fsp.unlink(tmp).catch(() => undefined);
  }
}

function walkFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ urlPath: `/${rel}`, filePath: full });
    }
  }
  return results;
}

/**
 * 啟動 IntentPin Sidecar（mode = '2d' | '3d'）
 */
export async function startIntentPinSidecar({ mode, distDir, defaultProjectDir }) {
  const app = new SidecarApp();
  const entryHtml = mode === '3d' ? '3d.html' : '2d.html';
  const entryFile = path.join(distDir, entryHtml);

  const fallbackRoot = path.resolve(defaultProjectDir);
  /** @type {string[]} */
  let workspaceRoots = [];
  let activeManifestRoot = fallbackRoot;

  function getSearchRoots() {
    const seen = new Set();
    const roots = [];
    for (const r of [...workspaceRoots, fallbackRoot]) {
      const resolved = path.resolve(r);
      const key = resolved.toLowerCase();
      if (!seen.has(key) && fs.existsSync(resolved)) {
        seen.add(key);
        roots.push(resolved);
      }
    }
    return roots;
  }

  function getAllowedRoots() {
    return getSearchRoots();
  }

  async function findLatestPreview() {
    let best = null;
    for (const root of getSearchRoots()) {
      const candidate = path.join(root, INTENT_DIR, PREVIEW_FILE);
      try {
        const stat = await fsp.stat(candidate);
        if (!best || stat.mtimeMs > best.mtimeMs) {
          const raw = await fsp.readFile(candidate, 'utf-8');
          const parsed = raw.trim() ? JSON.parse(raw) : null;
          if (parsed) {
            best = {
              root,
              filePath: candidate,
              mtimeMs: stat.mtimeMs,
              version: `${candidate}:${stat.mtimeMs}:${stat.size}`,
              preview: parsed,
            };
          }
        }
      } catch {
        // 該根目錄無預覽清單或尚未寫完
      }
    }
    if (best) activeManifestRoot = best.root;
    return best;
  }

  // 1. 掛載主頁與 dist 內所有編譯靜態資產（不覆蓋 sidecar_sdk 內建的 /preload.js）
  const serveFile = (filePath) => {
    const buf = fs.readFileSync(filePath);
    return new Response(buf, {
      contentType: getMime(filePath),
      headers: {
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      },
    });
  };

  app.page('/', () => serveFile(entryFile));
  for (const asset of walkFiles(distDir)) {
    if (asset.urlPath === '/preload.js') continue;
    app.page(asset.urlPath, () => serveFile(asset.filePath));
  }

  // 2. 健康狀態與工作區同步
  app.api(
    '/api/health',
    () => ({
      ok: true,
      mode,
      isSidecar: true,
      workspaceRoot: workspaceRoots[0] || fallbackRoot,
      activeIntentDir: path.join(activeManifestRoot, INTENT_DIR),
    }),
    'GET',
  );

  app.api(
    '/api/workspace',
    (data) => {
      const incoming = Array.isArray(data?.workspaces) ? data.workspaces : [];
      const valid = incoming
        .map((p) => (typeof p === 'string' ? fileUriToPath(p.trim()) : ''))
        .filter((p) => p && fs.existsSync(p));
      if (valid.length > 0) {
        workspaceRoots = valid;
      }
      return { ok: true, workspaces: workspaceRoots };
    },
    'POST',
  );

  // 3. 讀取最新預覽清單（依修改時間自動支援工作區與 IntentPin 目錄）
  app.api(
    '/api/preview',
    async () => {
      const found = await findLatestPreview();
      return {
        ok: true,
        preview: found ? found.preview : null,
        version: found ? found.version : '',
        sourceRoot: found ? found.root : null,
      };
    },
    'GET',
  );

  // 4. 原子寫入標註 JSON（同步寫入最新預覽所在目錄的 .intentboard/pins.json）
  app.api(
    '/api/pins',
    async (data) => {
      const targetRoot = activeManifestRoot || workspaceRoots[0] || fallbackRoot;
      const pinsPath = path.join(targetRoot, INTENT_DIR, PINS_FILE);
      await writeJsonAtomic(pinsPath, data);

      // 若寫在工作區根目錄，額外留一份在 IntentPin 預設目錄相容舊流程
      if (path.resolve(targetRoot).toLowerCase() !== fallbackRoot.toLowerCase()) {
        await writeJsonAtomic(path.join(fallbackRoot, INTENT_DIR, PINS_FILE), data).catch(() => undefined);
      }
      return { ok: true, path: pinsPath };
    },
    'POST',
  );

  // 5. 安全讀取本機預覽資產（支援圖片、HTML、GLB、STL 等二進位檔案）
  app.api(
    '/api/asset',
    async (data) => {
      const rawParam = typeof data?.path === 'string' ? data.path.trim() : '';
      if (!rawParam) {
        return new Response(JSON.stringify({ ok: false, error: 'Missing path parameter' }), {
          status: 400,
          contentType: 'application/json; charset=utf-8',
        });
      }

      const cleaned = fileUriToPath(rawParam.replace(/^["']|["']$/g, ''));
      const allowedRoots = getAllowedRoots();
      let resolvedTarget = null;

      if (path.isAbsolute(cleaned)) {
        const candidate = path.resolve(cleaned);
        if (allowedRoots.some((r) => isPathInside(candidate, r))) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            resolvedTarget = candidate;
          }
        } else {
          return new Response(JSON.stringify({ ok: false, error: 'Access outside workspace is blocked' }), {
            status: 403,
            contentType: 'application/json; charset=utf-8',
          });
        }
      } else {
        const orderedRoots = [activeManifestRoot, ...allowedRoots];
        for (const root of orderedRoots) {
          const candidate = path.resolve(root, cleaned);
          if (
            isPathInside(candidate, root) &&
            fs.existsSync(candidate) &&
            fs.statSync(candidate).isFile()
          ) {
            resolvedTarget = candidate;
            break;
          }
        }
      }

      if (!resolvedTarget) {
        return new Response(JSON.stringify({ ok: false, error: `File not found: ${rawParam}` }), {
          status: 404,
          contentType: 'application/json; charset=utf-8',
        });
      }

      // .step / .stp / .ipt 透明即時轉為標準 .glb 供 Three.js GLTFLoader 直接載入
      if (isCadExtension(resolvedTarget)) {
        try {
          const glbBuf = await convertCadFileToGlb(resolvedTarget);
          return new Response(glbBuf, {
            status: 200,
            contentType: 'model/gltf-binary',
            headers: {
              'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*',
            },
          });
        } catch (err) {
          return new Response(
            JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
            {
              status: 500,
              contentType: 'application/json; charset=utf-8',
            },
          );
        }
      }

      const buf = await fsp.readFile(resolvedTarget);
      return new Response(buf, {
        status: 200,
        contentType: getMime(resolvedTarget),
        headers: { 'Cache-Control': 'no-store' },
      });
    },
    'GET',
  );

  // 6. 拖曳／選檔上傳的 .step / .stp / .ipt 即時轉檔端點
  app.api(
    '/api/convert-3d',
    async (data) => {
      const filename = typeof data?.filename === 'string' ? data.filename : '';
      const dataBase64 = typeof data?.dataBase64 === 'string' ? data.dataBase64 : '';
      if (!filename || !dataBase64) {
        return new Response(JSON.stringify({ ok: false, error: '缺少檔案名稱或檔案內容' }), {
          status: 400,
          contentType: 'application/json; charset=utf-8',
        });
      }
      const rawBuf = Buffer.from(dataBase64, 'base64');
      if (rawBuf.length > 64 * 1024 * 1024) {
        return new Response(JSON.stringify({ ok: false, error: '單一模型檔請小於 64 MB' }), {
          status: 413,
          contentType: 'application/json; charset=utf-8',
        });
      }
      const result = await convertUploadedCadToStore(filename, rawBuf);
      return { ok: true, ...result };
    },
    'POST',
  );

  app.api(
    '/api/converted',
    (data) => {
      const id = typeof data?.id === 'string' ? data.id.trim() : '';
      const hit = getUploadedGlb(id);
      if (!hit) {
        return new Response(JSON.stringify({ ok: false, error: 'Converted model not found or expired' }), {
          status: 404,
          contentType: 'application/json; charset=utf-8',
        });
      }
      return new Response(hit.buf, {
        status: 200,
        contentType: 'model/gltf-binary',
        headers: {
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      });
    },
    'GET',
  );

  await app.run();
}
