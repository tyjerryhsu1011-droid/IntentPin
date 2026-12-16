# IntentPin — 2D 探針 & 3D 點面雙獨立側邊欄工具

拆分為 **IntentPin 2D**（網頁 DOM 探針與截圖框選，零 3D 負載）與 **IntentPin 3D**（Autodesk Inventor 手感點面法向量標註）兩個獨立按需調用的 Antigravity 側邊欄工具，無需開終端機或瀏覽器。

## 入口與建置指令
- **Antigravity 側邊欄入口**：已安裝於全域插件 `intentpin`，分別透過側邊欄面板 **IntentPin 2D** 與 **IntentPin 3D** 按需開啟。
- **建置與更新側邊欄插件**：
```powershell
npm.cmd install
npm.cmd run build
```

## 紅線與已知的坑
- Windows PowerShell 一律用 `npm.cmd`（勿直接用 `npm`）。
- 2D 版與 3D 版為獨立經典單檔（IIFE，`app-2d.js` / `app-3d.js`），切勿改回 `<script type="module" crossorigin>`，否則會在 Antigravity 側邊欄環境被封鎖變白板。
- 勿在 `App2D` 或 `Stage2D` 引入 `three` / `@react-three/*` 以維持 2D 秒開輕量。
- Sidecar `sidecar.json` 須直接指向 `node.exe` 本體（由 `scripts/build-and-deploy.mjs` 自動寫入 `process.execPath`），避免 Windows 中文家目錄路徑下啟動 shim 失敗。
