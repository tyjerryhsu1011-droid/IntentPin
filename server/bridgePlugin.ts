import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

const INTENT_DIR = '.intentboard';
const PREVIEW_FILE = 'preview_manifest.json';
const PINS_FILE = 'pins.json';

export const WS_PREVIEW_UPDATED = 'intentpin:preview-updated';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.stl': 'model/stl',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body, null, 2));
}

async function readBody(req: IncomingMessage, maxBytes = 8 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload exceeds 8MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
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

async function readPreviewWithVersion(filePath: string): Promise<{ preview: unknown | null; version: string }> {
  try {
    const stat = await fsp.stat(filePath);
    const raw = await fsp.readFile(filePath, 'utf-8');
    const preview = raw.trim() ? JSON.parse(raw) : null;
    return { preview, version: `${filePath}:${stat.mtimeMs}:${stat.size}` };
  } catch {
    return { preview: null, version: '' };
  }
}

export function intentPinBridgePlugin(): Plugin {
  return {
    name: 'intentpin-bridge',
    apply: 'serve',

    configureServer(server: ViteDevServer) {
      const rootDir = server.config.root;
      const intentDir = path.join(rootDir, INTENT_DIR);
      const previewFile = path.join(intentDir, PREVIEW_FILE);
      const pinsFile = path.join(intentDir, PINS_FILE);

      fs.mkdirSync(intentDir, { recursive: true });

      let debounce: NodeJS.Timeout | null = null;
      const broadcastPreview = async () => {
        const { preview } = await readPreviewWithVersion(previewFile);
        server.ws.send({
          type: 'custom',
          event: WS_PREVIEW_UPDATED,
          data: { preview, updatedAt: new Date().toISOString() },
        });
      };

      server.watcher.add(intentDir);
      const onFsEvent = (changedPath: string) => {
        if (path.resolve(changedPath).toLowerCase() !== path.resolve(previewFile).toLowerCase()) {
          return;
        }
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => {
          debounce = null;
          void broadcastPreview();
        }, 120);
      };
      server.watcher.on('add', onFsEvent);
      server.watcher.on('change', onFsEvent);

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const url = new URL(rawUrl, 'http://localhost');

        try {
          // 開發環境靜默提供空的 /preload.js，正式 Sidecar 環境由 sidecar_sdk 接管
          if (url.pathname === '/preload.js' && req.method === 'GET') {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.end('// dev stub\n');
            return;
          }

          if (url.pathname === '/api/health' && req.method === 'GET') {
            sendJson(res, 200, { ok: true, workspaceRoot: rootDir, dir: intentDir });
            return;
          }

          if (url.pathname === '/api/workspace' && req.method === 'POST') {
            sendJson(res, 200, { ok: true });
            return;
          }

          if (url.pathname === '/api/preview' && req.method === 'GET') {
            const { preview, version } = await readPreviewWithVersion(previewFile);
            sendJson(res, 200, { ok: true, preview, version });
            return;
          }

          if (url.pathname === '/api/pins' && req.method === 'POST') {
            const raw = await readBody(req);
            const parsed = JSON.parse(raw);
            await writeJsonAtomic(pinsFile, parsed);
            sendJson(res, 200, { ok: true, path: `${INTENT_DIR}/${PINS_FILE}` });
            return;
          }

          if (url.pathname === '/api/asset' && req.method === 'GET') {
            const rel = url.searchParams.get('path')?.trim();
            if (!rel) {
              sendJson(res, 400, { ok: false, error: 'Missing path parameter' });
              return;
            }
            const resolvedRoot = path.resolve(rootDir);
            const target = path.resolve(resolvedRoot, rel);
            const isInside =
              target.toLowerCase() === resolvedRoot.toLowerCase() ||
              target.toLowerCase().startsWith(`${resolvedRoot.toLowerCase()}${path.sep}`);
            if (!isInside) {
              sendJson(res, 403, { ok: false, error: 'Access outside workspace is blocked' });
              return;
            }
            if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
              sendJson(res, 404, { ok: false, error: `File not found: ${rel}` });
              return;
            }
            const ext = path.extname(target).toLowerCase();
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_MAP[ext] ?? 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-store');
            fs.createReadStream(target).pipe(res);
            return;
          }
        } catch (err) {
          sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }

        next();
      });
    },
  };
}
