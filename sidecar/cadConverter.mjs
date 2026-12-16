/**
 * IntentPin 3D CAD 轉換管線：
 * - .step / .stp：使用 OpenCASCADE WASM (occt-import-js) 在本機後端零依賴解析
 * - .ipt：呼叫本機 Autodesk Inventor ApprenticeServer 無頭快速抽取網格（免啟動 Inventor 主程式）
 * 兩者統一封裝為標準 glTF 2.0 Binary (.glb)，保留零件名稱、顏色、真實座標（mm）與平滑法向量。
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IPT_SCRIPT_PATH = path.join(__dirname, 'ipt_export.ps1');

const CAD_EXTS = new Set(['.step', '.stp', '.ipt']);
const MAX_CACHE_ENTRIES = 12;

/** @type {Map<string, Buffer>} */
const fileGlbCache = new Map();
/** @type {Map<string, { buf: Buffer, name: string }>} */
const uploadGlbStore = new Map();

let occtPromise = null;

export function isCadExtension(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  return CAD_EXTS.has(ext);
}

function setLru(map, key, val) {
  map.delete(key);
  map.set(key, val);
  if (map.size > MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function getUploadedGlb(id) {
  return uploadGlbStore.get(id) || null;
}

/** 載入 occt-import-js（同時支援插件 shared/node_modules 與開發專案 node_modules） */
async function getOcct() {
  if (!occtPromise) {
    occtPromise = (async () => {
      const candidates = [
        path.resolve(__dirname, 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.js'),
        path.resolve(__dirname, '..', 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.js'),
      ];
      let mod = null;
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          mod = await import(pathToFileURL(candidate).href);
          break;
        }
      }
      if (!mod) {
        mod = await import('occt-import-js');
      }
      const factory = mod.default || mod;
      return await factory();
    })();
  }
  return occtPromise;
}

/** 若法向量缺失或全為 0，依三角形面自動重算平滑法向量 */
function ensureNormals(positions, normals, indices) {
  let hasValid = false;
  if (normals && normals.length === positions.length) {
    for (let i = 0; i < Math.min(normals.length, 60); i++) {
      if (Math.abs(normals[i]) > 1e-6) {
        hasValid = true;
        break;
      }
    }
  }
  if (hasValid) return normals;

  const out = new Float32Array(positions.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ux = positions[ib] - positions[ia];
    const uy = positions[ib + 1] - positions[ia + 1];
    const uz = positions[ib + 2] - positions[ia + 2];
    const vx = positions[ic] - positions[ia];
    const vy = positions[ic + 1] - positions[ia + 1];
    const vz = positions[ic + 2] - positions[ia + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    out[ia] += nx; out[ia + 1] += ny; out[ia + 2] += nz;
    out[ib] += nx; out[ib + 1] += ny; out[ib + 2] += nz;
    out[ic] += nx; out[ic + 1] += ny; out[ic + 2] += nz;
  }
  for (let i = 0; i + 2 < out.length; i += 3) {
    const len = Math.hypot(out[i], out[i + 1], out[i + 2]);
    if (len > 1e-8) {
      out[i] /= len;
      out[i + 1] /= len;
      out[i + 2] /= len;
    } else {
      out[i + 1] = 1;
    }
  }
  return out;
}

/**
 * 將多個三角網格打包為標準 glTF 2.0 Binary (.glb)
 * @param {Array<{ name: string, positions: Float32Array, normals?: Float32Array, indices: Uint32Array, color?: [number, number, number] }>} meshes
 */
export function buildGlbFromMeshes(meshes) {
  const validMeshes = meshes.filter(
    (m) => m.positions && m.positions.length >= 9 && m.indices && m.indices.length >= 3,
  );
  if (validMeshes.length === 0) {
    throw new Error('模型中找不到有效的 3D 三角網格幾何資料');
  }

  /** @type {Buffer[]} */
  const binChunks = [];
  let binOffset = 0;

  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const gltfMeshes = [];
  const nodes = [];

  const appendAligned = (typedArray, target) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const byteOffset = binOffset;
    binChunks.push(raw);
    if (pad > 0) binChunks.push(Buffer.alloc(pad, 0));
    binOffset += raw.length + pad;
    const bvIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      ...(target ? { target } : {}),
    });
    return bvIndex;
  };

  for (let mIdx = 0; mIdx < validMeshes.length; mIdx++) {
    const m = validMeshes[mIdx];
    const positions = m.positions instanceof Float32Array ? m.positions : new Float32Array(m.positions);
    const indices = m.indices instanceof Uint32Array ? m.indices : new Uint32Array(m.indices);
    const normals = ensureNormals(
      positions,
      m.normals ? (m.normals instanceof Float32Array ? m.normals : new Float32Array(m.normals)) : null,
      indices,
    );

    const vCount = Math.floor(positions.length / 3);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    const posBv = appendAligned(positions, 34962); // ARRAY_BUFFER
    const normBv = appendAligned(normals, 34962);
    const idxBv = appendAligned(indices, 34963); // ELEMENT_ARRAY_BUFFER

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126, // FLOAT
      count: vCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });

    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: 5125, // UNSIGNED_INT
      count: indices.length,
      type: 'SCALAR',
    });

    const c = m.color || [0.64, 0.72, 0.80];
    const matIdx = materials.length;
    materials.push({
      name: `${m.name || `Part_${mIdx + 1}`}_Mat`,
      pbrMetallicRoughness: {
        baseColorFactor: [c[0], c[1], c[2], 1.0],
        metallicFactor: 0.35,
        roughnessFactor: 0.42,
      },
      doubleSided: true,
    });

    const meshName = (m.name && m.name.trim()) || `Part_${mIdx + 1}`;
    const meshIdx = gltfMeshes.length;
    gltfMeshes.push({
      name: meshName,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc },
          indices: idxAcc,
          material: matIdx,
        },
      ],
    });

    nodes.push({
      name: meshName,
      mesh: meshIdx,
    });
  }

  const binBuf = Buffer.concat(binChunks);
  const gltfJson = {
    asset: { version: '2.0', generator: 'IntentPin CAD Converter' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltfJson), 'utf-8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad > 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

/** 解析 .step / .stp 檔案轉為 .glb Buffer */
export async function convertStepBufferToGlb(fileBuf, fallbackName = 'STEP_Model') {
  const occt = await getOcct();
  const result = occt.ReadStepFile(new Uint8Array(fileBuf), {
    linearUnit: 'millimeter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: 0.002,
    angularDeflection: 0.35,
  });

  if (!result || !result.success || !Array.isArray(result.meshes) || result.meshes.length === 0) {
    throw new Error('STEP 檔案解析失敗或未包含任何 3D 實體');
  }

  const baseName = path.basename(fallbackName, path.extname(fallbackName)) || 'STEP_Part';
  const meshes = result.meshes.map((m, idx) => {
    const rawPos = m.attributes?.position?.array || [];
    const rawNorm = m.attributes?.normal?.array || null;
    const rawIdx = m.index?.array || [];
    let color = undefined;
    if (Array.isArray(m.color) && m.color.length >= 3) {
      const r = Number(m.color[0]);
      const g = Number(m.color[1]);
      const b = Number(m.color[2]);
      const scale = r > 1 || g > 1 || b > 1 ? 1 / 255 : 1;
      color = [r * scale, g * scale, b * scale];
    }
    return {
      name: (m.name && m.name.trim()) || (result.meshes.length === 1 ? baseName : `${baseName}_${idx + 1}`),
      positions: new Float32Array(rawPos),
      normals: rawNorm ? new Float32Array(rawNorm) : undefined,
      indices: new Uint32Array(rawIdx),
      color,
    };
  });

  return buildGlbFromMeshes(meshes);
}

/** 解析 ipt_export.ps1 產出的緊湊二進位檔並組裝為 .glb */
function parseIptBinaryToGlb(binBuf) {
  let offset = 0;
  const meshCount = binBuf.readUInt32LE(offset);
  offset += 4;
  const meshes = [];

  for (let m = 0; m < meshCount; m++) {
    const nameLen = binBuf.readUInt32LE(offset);
    offset += 4;
    const name = binBuf.subarray(offset, offset + nameLen).toString('utf-8');
    offset += nameLen;

    const vCount = binBuf.readUInt32LE(offset);
    offset += 4;
    const idxCount = binBuf.readUInt32LE(offset);
    offset += 4;

    const posBytes = vCount * 3 * 4;
    const positions = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount * 3; i++) {
      positions[i] = binBuf.readFloatLE(offset + i * 4);
    }
    offset += posBytes;

    const normals = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount * 3; i++) {
      normals[i] = binBuf.readFloatLE(offset + i * 4);
    }
    offset += posBytes;

    const indices = new Uint32Array(idxCount);
    for (let i = 0; i < idxCount; i++) {
      indices[i] = binBuf.readUInt32LE(offset + i * 4);
    }
    offset += idxCount * 4;

    meshes.push({ name, positions, normals, indices });
  }

  return buildGlbFromMeshes(meshes);
}

/** 呼叫本機 Autodesk Inventor ApprenticeServer 無頭轉換 .ipt 為 .glb */
export async function convertIptFileToGlb(filePath, displayName = '') {
  if (!fs.existsSync(IPT_SCRIPT_PATH)) {
    throw new Error(`找不到 IPT 轉換腳本：${IPT_SCRIPT_PATH}`);
  }
  const tmpId = `intentpin_ipt_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const jobPath = path.join(os.tmpdir(), `${tmpId}.json`);
  const outBinPath = path.join(os.tmpdir(), `${tmpId}.bin`);
  const fallbackName = displayName || path.basename(filePath, path.extname(filePath));

  await fsp.writeFile(
    jobPath,
    JSON.stringify({ inputPath: path.resolve(filePath), outputPath: outBinPath, displayName: fallbackName }),
    'utf-8',
  );

  try {
    await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', IPT_SCRIPT_PATH, '-JobPath', jobPath],
        { timeout: 45000, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            const detail = (stderr || stdout || err.message || '').trim();
            reject(
              new Error(
                `Inventor IPT 解析失敗（請確認本機已安裝相容版本 Inventor，或先另存為 .step）：${detail.slice(0, 240)}`,
              ),
            );
            return;
          }
          resolve();
        },
      );
    });

    const binBuf = await fsp.readFile(outBinPath);
    return parseIptBinaryToGlb(binBuf);
  } finally {
    await fsp.unlink(jobPath).catch(() => undefined);
    await fsp.unlink(outBinPath).catch(() => undefined);
  }
}

/** 依本機路徑轉換 .step / .stp / .ipt 並啟用 mtime LRU 快取 */
export async function convertCadFileToGlb(filePath) {
  const resolved = path.resolve(filePath);
  const stat = await fsp.stat(resolved);
  const cacheKey = `${resolved.toLowerCase()}:${stat.mtimeMs}:${stat.size}`;
  const cached = fileGlbCache.get(cacheKey);
  if (cached) return cached;

  const ext = path.extname(resolved).toLowerCase();
  let glbBuf;
  if (ext === '.step' || ext === '.stp') {
    const raw = await fsp.readFile(resolved);
    glbBuf = await convertStepBufferToGlb(raw, path.basename(resolved));
  } else if (ext === '.ipt') {
    glbBuf = await convertIptFileToGlb(resolved);
  } else {
    throw new Error(`不支援的 CAD 副檔名：${ext}`);
  }

  setLru(fileGlbCache, cacheKey, glbBuf);
  return glbBuf;
}

/** 給前端拖曳／選檔上傳使用：轉換後存入短效記憶體快取並回傳可供 GLTFLoader 讀取的 id */
export async function convertUploadedCadToStore(filename, rawBuffer) {
  const safeName = path.basename(filename || 'model.step');
  const ext = path.extname(safeName).toLowerCase();
  let glbBuf;

  if (ext === '.step' || ext === '.stp') {
    glbBuf = await convertStepBufferToGlb(rawBuffer, safeName);
  } else if (ext === '.ipt') {
    const tmpPath = path.join(
      os.tmpdir(),
      `intentpin_up_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.ipt`,
    );
    await fsp.writeFile(tmpPath, rawBuffer);
    try {
      const displayName = path.basename(safeName, ext);
      glbBuf = await convertIptFileToGlb(tmpPath, displayName);
    } finally {
      await fsp.unlink(tmpPath).catch(() => undefined);
    }
  } else {
    throw new Error(`僅支援轉換 .step / .stp / .ipt，收到：${ext}`);
  }

  const id = crypto.randomBytes(8).toString('hex');
  setLru(uploadGlbStore, id, { buf: glbBuf, name: safeName });
  return { id, url: `/api/converted?id=${id}`, bytes: glbBuf.length };
}
