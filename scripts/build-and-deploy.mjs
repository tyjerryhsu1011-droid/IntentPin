/**
 * 使用 Vite Programmatic API 分別建置 2D 與 3D 兩個獨立經典 IIFE 單檔，
 * 徹底移除 type="module" 與 crossorigin，完全相容 Antigravity Sidecar Webview，
 * 並同步部署至 ~/.gemini/config/plugins/intentpin/。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const sidecarServerSrc = path.join(projectRoot, 'sidecar', 'server.mjs');
const sidecarCadConverterSrc = path.join(projectRoot, 'sidecar', 'cadConverter.mjs');
const sidecarIptScriptSrc = path.join(projectRoot, 'sidecar', 'ipt_export.ps1');
const occtPkgSrc = path.join(projectRoot, 'node_modules', 'occt-import-js');
const pluginRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'intentpin');

function writeText(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf-8');
}

function copyDirClean(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function makeClassicHtml({ title, cssFile, jsFile }) {
  return `<!doctype html>
<html lang="zh-Hant">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <script src="/preload.js"></script>
    <link rel="stylesheet" href="/${cssFile}" />
    <style>
      html, body, #root { width: 100%; height: 100%; margin: 0; overflow: hidden; background: #020617; color: #e2e8f0; }
      #boot-fallback { display: flex; align-items: center; justify-content: center; height: 100%; font: 13px/1.6 system-ui, sans-serif; color: #94a3b8; padding: 20px; text-align: center; }
    </style>
  </head>
  <body>
    <div id="root"><div id="boot-fallback">正在啟動 ${title}…</div></div>
    <script>
      (function () {
        function showBootErr(msg) {
          if (!msg || String(msg).indexOf('ResizeObserver loop') !== -1) return;
          // 僅在 React 尚未成功掛載時才顯示啟動錯誤，絕不清空已渲染的主畫面
          var el = document.getElementById('boot-fallback');
          if (el) {
            el.style.color = '#fda4af';
            el.style.whiteSpace = 'pre-wrap';
            el.style.textAlign = 'left';
            el.textContent = 'IntentPin 啟動錯誤：\\n' + msg;
          }
        }
        window.addEventListener('error', function (e) {
          showBootErr((e && (e.message || (e.error && e.error.stack))) || '');
        });
        window.addEventListener('unhandledrejection', function (e) {
          var r = e && e.reason;
          showBootErr((r && (r.stack || r.message)) || String(r || ''));
        });
      })();
    </script>
    <script src="/${jsFile}"></script>
  </body>
</html>
`;
}

async function buildSingleEntry({ entry, jsName, cssName, outSubDir }) {
  const tmpOut = path.join(distDir, outSubDir);
  await build({
    root: projectRoot,
    configFile: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: tmpOut,
      emptyOutDir: true,
      cssCodeSplit: false,
      sourcemap: false,
      lib: {
        entry: path.resolve(projectRoot, entry),
        name: jsName.replace(/[^a-zA-Z0-9]/g, '_'),
        formats: ['iife'],
        fileName: () => jsName,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          assetFileNames: (assetInfo) => {
            if (assetInfo.name && assetInfo.name.endsWith('.css')) return cssName;
            return 'assets/[name][extname]';
          },
        },
      },
    },
  });

  // 搬移到 dist 根目錄固定檔名
  const builtJs = path.join(tmpOut, jsName);
  const builtCss = path.join(tmpOut, cssName);
  fs.copyFileSync(builtJs, path.join(distDir, jsName));
  if (fs.existsSync(builtCss)) {
    fs.copyFileSync(builtCss, path.join(distDir, cssName));
  } else {
    // 若 Vite 產出 style.css 預設檔名則相容接取
    const fallbackCss = fs.readdirSync(tmpOut).find((f) => f.endsWith('.css'));
    if (fallbackCss) {
      fs.copyFileSync(path.join(tmpOut, fallbackCss), path.join(distDir, cssName));
    }
  }
  fs.rmSync(tmpOut, { recursive: true, force: true });
}

// 1. TypeScript 嚴格檢查
console.log('[1/4] TypeScript typecheck...');
execFileSync('cmd.exe', ['/c', 'npx', 'tsc', '-b', '--noEmit'], {
  cwd: projectRoot,
  stdio: 'inherit',
});

// 2. 清空 dist 並建置純 2D（零 Three.js）與獨立 3D 兩個經典 IIFE 套件
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

console.log('[2/4] Building classic IIFE bundle for IntentPin 2D...');
await buildSingleEntry({
  entry: 'src/main2d.tsx',
  jsName: 'app-2d.js',
  cssName: 'styles-2d.css',
  outSubDir: '_tmp_2d',
});

console.log('[3/4] Building classic IIFE bundle for IntentPin 3D...');
await buildSingleEntry({
  entry: 'src/main3d.tsx',
  jsName: 'app-3d.js',
  cssName: 'styles-3d.css',
  outSubDir: '_tmp_3d',
});

// 產出與官方 Sidecar 完全一致的經典 HTML（無 type="module"、無 crossorigin）
writeText(
  path.join(distDir, '2d.html'),
  makeClassicHtml({
    title: 'IntentPin 2D — 網頁探針 & 截圖標註',
    cssFile: 'styles-2d.css',
    jsFile: 'app-2d.js',
  }),
);
writeText(
  path.join(distDir, '3d.html'),
  makeClassicHtml({
    title: 'IntentPin 3D — 點面法向量標註',
    cssFile: 'styles-3d.css',
    jsFile: 'app-3d.js',
  }),
);

// 驗證 2D 包絕未混入 Three.js
const js2dText = fs.readFileSync(path.join(distDir, 'app-2d.js'), 'utf-8');
const js2dSizeKB = (Buffer.byteLength(js2dText) / 1024).toFixed(1);
const js3dSizeKB = (fs.statSync(path.join(distDir, 'app-3d.js')).size / 1024).toFixed(1);
const leakedThree = /GLTFLoader|OrbitControls|THREE\.WebGLRenderer/.test(js2dText);
if (leakedThree) {
  throw new Error('偵測到 app-2d.js 混入 Three.js 依賴，中止部署！');
}
console.log(`Bundle verified: app-2d.js=${js2dSizeKB}KB (Three.js=false) | app-3d.js=${js3dSizeKB}KB`);

// 3. 部署至 Antigravity 插件目錄
console.log('[4/4] Deploying Antigravity plugin...');
writeText(
  path.join(pluginRoot, 'plugin.json'),
  `${JSON.stringify(
    {
      name: 'intentpin',
      version: '2.1.0',
      displayName: 'IntentPin 標註工具',
      description:
        '極簡雙版本 Antigravity 側邊欄標註工具：IntentPin 2D（網頁 DOM 探針與截圖框選）與 IntentPin 3D（Inventor 手感 .step / .ipt 點面法向量標註），按需調用。',
      logo: 'assets/logo.svg',
    },
    null,
    2,
  )}\n`,
);

writeText(
  path.join(pluginRoot, 'assets', 'logo.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#0f172a"/>
  <circle cx="32" cy="24" r="12" fill="#38bdf8"/>
  <circle cx="32" cy="24" r="5" fill="#0f172a"/>
  <path d="M32 36L32 54" stroke="#f43f5e" stroke-width="5" stroke-linecap="round"/>
</svg>
`,
);

copyDirClean(distDir, path.join(pluginRoot, 'shared', 'dist'));
fs.mkdirSync(path.join(pluginRoot, 'shared'), { recursive: true });
fs.copyFileSync(sidecarServerSrc, path.join(pluginRoot, 'shared', 'server.mjs'));
fs.copyFileSync(sidecarCadConverterSrc, path.join(pluginRoot, 'shared', 'cadConverter.mjs'));
fs.copyFileSync(sidecarIptScriptSrc, path.join(pluginRoot, 'shared', 'ipt_export.ps1'));
if (fs.existsSync(occtPkgSrc)) {
  copyDirClean(occtPkgSrc, path.join(pluginRoot, 'shared', 'node_modules', 'occt-import-js'));
}

const nodeExePath = process.execPath;
const sidecarSpecs = [
  {
    id: 'pin2d',
    mode: '2d',
    displayName: 'IntentPin 2D',
    title: 'IntentPin 2D',
    description: '2D 網頁 DOM 探針與截圖框選標註面板（純 2D 輕量無 WebGL 負載，支援捲動即時連動）。',
  },
  {
    id: 'pin3d',
    mode: '3d',
    displayName: 'IntentPin 3D',
    title: 'IntentPin 3D',
    description: '3D 點面法向量標註面板（Autodesk Inventor 手感，原生支援 .step / .stp / .ipt，亦相容 .glb / .stl）。',
  },
];

for (const spec of sidecarSpecs) {
  const scDir = path.join(pluginRoot, 'sidecars', spec.id);
  writeText(
    path.join(scDir, 'sidecar.json'),
    `${JSON.stringify(
      {
        command: nodeExePath,
        args: ['main.mjs'],
        restart_policy: 'always',
        display_name: spec.displayName,
        description: spec.description,
        has_web_ui: true,
        agent_permissions: {
          allows_user_interactions: true,
        },
        ui_config: {
          display_name: spec.displayName,
          views: [
            {
              path: '/',
              entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
              title: spec.title,
            },
          ],
        },
      },
      null,
      2,
    )}\n`,
  );

  writeText(
    path.join(scDir, 'main.mjs'),
    `import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIntentPinSidecar } from '../../shared/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', '..', 'shared', 'dist');

await startIntentPinSidecar({
  mode: '${spec.mode}',
  distDir,
  defaultProjectDir: ${JSON.stringify(projectRoot)},
});
`,
  );
}

writeText(
  path.join(pluginRoot, 'skills', 'intentpin-2d', 'SKILL.md'),
  `---
name: intentpin-2d
description: 開啟或推送 2D 網頁／截圖到 IntentPin 2D 側邊欄面板讓使用者點選 DOM 元素或框選標註修改位置。
---

# IntentPin 2D 側邊欄標註工具

當使用者想針對網頁 UI、HTML 預覽或圖片截圖進行視覺定位標註時：

1. **推送 2D 預覽**（可選）：將預覽清單寫入 \`.intentboard/preview_manifest.json\`（工作區根目錄或 IntentPin 專案目錄下皆可），側邊欄會在 1.5 秒內自動熱更新：
   \`\`\`json
   {
     "mode": "2d",
     "sourceType": "html_url",
     "sourceUri": ".intentboard/preview.html",
     "title": "預覽標題",
     "viewport": { "width": 960, "height": 680 }
   }
   \`\`\`
2. **提供一鍵開啟側邊欄膠囊**：
   [IntentPin 2D](sidecar://intentpin/pin2d/)
3. **讀取使用者標註**：直接讀取使用者送回對話的結構化標註，或讀取 \`.intentboard/pins.json\`。
`,
);

writeText(
  path.join(pluginRoot, 'skills', 'intentpin-3d', 'SKILL.md'),
  `---
name: intentpin-3d
description: 開啟或推送 3D CAD 模型（.step / .stp / .ipt，亦相容 .glb / .stl）到 IntentPin 3D 側邊欄面板讓使用者以 Inventor 手感點選表面與法向量標註修改位置。
---

# IntentPin 3D 側邊欄標註工具

當使用者想針對 3D CAD 模型（\`.step\`、\`.stp\`、Autodesk Inventor \`.ipt\`，或 \`.glb\` / \`.stl\`）進行點面座標與法向量標註時：

1. **推送 3D 預覽**（可選）：將預覽清單寫入 \`.intentboard/preview_manifest.json\`（後端會自動即時解析 \`.step\` / \`.ipt\`）：
   \`\`\`json
   {
     "mode": "3d",
     "sourceType": "step",
     "sourceUri": ".intentboard/part.step",
     "title": "零件預覽 v1"
   }
   \`\`\`
   （Inventor 原生零件設 \`"sourceType": "ipt"\`，亦支援 \`"gltf"\` / \`"stl"\`。）
2. **提供一鍵開啟側邊欄膠囊**：
   [IntentPin 3D](sidecar://intentpin/pin3d/)
3. **讀取使用者標註**：直接讀取使用者送回對話的結構化座標（\`meshName\`、\`hitPoint\`、\`faceNormal\`，單位 mm），或讀取 \`.intentboard/pins.json\`。
`,
);

console.log(`Deployed cleanly to ${pluginRoot}`);
