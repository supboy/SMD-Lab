# SMD Lab Inventory — 开发与架构指南（供 AI 智能体与开发者使用）

> **项目名称**：SMD Lab Inventory（贴片电子元件库存管理系统）  
> **适用对象**：WorkBuddy 等 AI 编程智能体及后续二次开发工程师  
> **核心定位**：一套代码同时支持 **PC / NAS Docker Web 服务端运行** 与 **Android 离线单机 APK（Capacitor + WASM SQLite）**，支持个人 NAS 双向同步、拍照离线 OCR 识图入库、InteractiveHtmlBom 交互图纸匹配与双向点击联动，以及 ESP32 RGB 亮灯找料。

---

## 1. 技术栈总览

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| 前端框架 | React 19 + TypeScript + Vite 8 | SPA 单页应用，开启 `vite-plugin-pwa` |
| UI 样式 | Tailwind CSS v4 (`@tailwindcss/vite`) + `lucide-react` | 支持浅色/深色主题与多种强调色预设，样式定义在 `src/index.css` |
| Web 后端 | Express 4 + Node.js 22 内置 `node:sqlite` (`DatabaseSync`) | 入口为 `server.ts`，生产/开发均监听 `3000` 端口 |
| 手机单机存储 | `sql.js` (SQLite WASM) + IndexedDB (`smd_lab_client_sqlite`) | 离线本地全功能数据库，支持导出/导入标准 `.db` 文件 |
| 原生外壳 | Capacitor v8 (`@capacitor/core`, `@capacitor/android`) | 开启 `CapacitorHttp`，可直连局域网 NAS 与 ESP32 无跨域限制 |
| 本地离线 OCR | `@gutenye/ocr-browser` + `@gutenye/ocr-models` (PP-OCRv4) + `onnxruntime-web` | 运行在独立 Web Worker (`src/workers/ocr.worker.ts`) |
| 交互 BOM | 纯 TS LZString 解压 + `pcbdata` 解析 + `postMessage` 双向桥接 | 支持 KiCad / EasyEDA `InteractiveHtmlBom` `.html` |

---

## 2. 核心架构：双端同源与存储自动路由

本项目采用 **“一套前端 UI + 双存储实现自动路由”** 架构：

```text
React UI (src/App.tsx, src/components/*)
          │
          ▼
   src/lib/apiClient.ts  ── 探测运行环境 (resolveStorageBackend)
          │
          ├─── [PC Web / NAS Docker] ──► Express REST API (server.ts) ──► Node SQLite (data/smd_inventory.db)
          │
          └─── [Capacitor APK / 纯静态离线] ──► src/lib/localClientDb.ts ──► sql.js WASM + IndexedDB
```

### 路由规则（`src/lib/apiClient.ts`）
1. 若 `Capacitor.isNativePlatform()` 为 `true`，直接锁定 `local-client` 模式。
2. 否则向 `/api/health` 发起请求（超时 2.5s）：
   - 返回 `{ ok: true, storage: 'sqlite' }` → 使用 `server` 模式（读写服务端 SQLite）。
   - 请求失败或返回非 SQLite 标识 → 自动降级为 `local-client` 模式（浏览器/PWA 本地 `sql.js`）。

> **重要开发约束**：凡是涉及数据结构、增删改查接口或同步快照格式（`SyncSnapshot`）的改动，**必须同步修改以下 4 处**，否则 Web 端与 Android 单机 APK 端会出现行为不一致：
> 1. `src/types/inventory.ts`（TS 类型定义）
> 2. `src/server/sqliteDb.ts`（服务端 `node:sqlite` 建表与业务逻辑）
> 3. `src/lib/localClientDb.ts`（客户端 `sql.js` 建表与业务逻辑）
> 4. `src/lib/apiClient.ts` & `server.ts`（接口分发与 Express 路由）

---

## 3. 目录结构与关键文件

```text
.
├── server.ts                         # Express 服务端入口（API、代理、生产静态托管、开发 Vite 中间件）
├── vite.config.ts                    # Vite + PWA + OCR/ORT/sql.js 静态资源复制 + js-clipper UTF-8 修复插件
├── capacitor.config.ts               # Capacitor 配置 (appId: com.smdlab.inventory, CapacitorHttp enabled)
├── Dockerfile & docker-compose.nas.yml # NAS / PC Docker 部署配置
├── .github/workflows/build-android-apk.yml # GitHub Actions 自动构建 Android Debug APK
├── ANDROID_APK_GUIDE.md              # 面向最终用户的打包与 NAS 共用部署说明
├── android/                          # Capacitor 生成的原生 Android 工程
└── src/
    ├── App.tsx                       # 全局状态容器、顶部操作栏、模态框调度、主题与 Toast
    ├── index.css                     # Tailwind v4 全局样式与 CSS 变量主题配色
    ├── types/
    │   ├── inventory.ts              # 核心领域模型、内置字典、ESP32 默认模板
    │   └── ocr.ts                    # OCR 任务与结果类型
    ├── lib/
    │   ├── apiClient.ts              # 统一数据访问层（自动路由 server / local-client）
    │   └── localClientDb.ts          # 浏览器 / APK 端 sql.js + IndexedDB 完整数据库引擎
    ├── server/
    │   └── sqliteDb.ts               # Node.js 服务端 node:sqlite 数据库引擎
    ├── components/
    │   ├── InventoryView.tsx         # 库存主列表、智能参数检索、快捷亮灯/出入库
    │   ├── IbomViewerView.tsx        # InteractiveHtmlBom 导入、匹配、步进亮灯、批量出库与左右双向联动
    │   ├── CameraOcrModal.tsx        # 相机拍照/选图 + 离线 OCR 识别预填表单
    │   ├── ComponentFormModal.tsx    # 新增/编辑元件（含实物图压缩上传）
    │   ├── ComponentDetailDrawer.tsx # 元件详情抽屉（含高清实物图懒加载）
    │   ├── StockAdjustModal.tsx      # 入库 / 出库 / 盘点数量调整弹窗
    │   ├── CsvImportModal.tsx        # CSV 批量导入导出
    │   ├── TransactionsView.tsx      # 出入库流水记录
    │   ├── DictionariesView.tsx      # 自定义元件类型 / 封装 / 精度字典管理
    │   ├── Esp32SettingsView.tsx     # ESP32 接口配置、JSON 负载模板与下发日志
    │   ├── NasSyncView.tsx           # 个人 NAS 同步（WebDAV / Docker 3800 API）与 .db 导入导出
    │   ├── SystemSettingsModal.tsx   # 主题模式与强调色设置
    │   ├── Sidebar.tsx / MobileBottomNav.tsx # 桌面侧边栏与移动端底部导航
    │   ├── PWAInstallButton.tsx / OfflineIndicator.tsx / ErrorBoundary.tsx
    ├── services/
    │   └── localOcr.ts               # 离线 PaddleOCR Worker 调用封装
    ├── workers/
    │   └── ocr.worker.ts             # ONNX Runtime Web OCR 推理 Worker
    ├── hooks/
    │   ├── useThemeSettings.ts       # 主题持久化 Hook
    │   ├── useOnlineStatus.ts        # 在线/离线状态检测
    │   └── usePWAInstall.ts          # PWA 安装提示拦截
    └── utils/
        ├── componentValue.ts         # 容阻感参数标准化与等价换算引擎（104 <-> 0.1µF <-> 100nF）
        ├── ibomParser.ts             # iBOM 解析、LZString 解压、自动匹配与双向 postMessage 桥接注入
        ├── ibomStorage.ts            # 最近导入的 iBOM 文件及手动绑定缓存 (IndexedDB: smd_lab_ibom_cache)
        ├── esp32Dispatch.ts          # ESP32 HTTP 下发、模板渲染、直连/代理调度
        ├── ocrComponentParser.ts     # 从 OCR 文本提取元件类型/值/封装/料号
        ├── imagePreprocess.ts        # OCR 前图像灰度/对比度/裁剪预处理
        ├── imageCompress.ts          # 实物照片客户端压缩（Base64 < 120KB）
        ├── csv.ts                    # CSV 解析与导出
        └── validation.ts             # 表单与输入校验
```

---

## 4. 数据库 Schema 与同步机制

### 4.1 SQLite 表结构（服务端与客户端完全一致）
1. `components`：元件主表（`id`, `type`, `package`, `value`, `tolerance`, `bin_code`, `part_number`, `brand`, `quantity`, `min_stock`, `has_photo`, `photo_url`, `notes`, `created_at`, `updated_at`）。
2. `component_photos`：元件实物照片表（`component_id` 外键级联删除、`image_data` DataURL、`updated_at`）。列表查询不返回图片正文，详情/编辑时通过 `fetchComponentPhoto(id)` 按需加载。
3. `dictionaries`（单例 `id=1`）：用户扩展的 `custom_types_json`、`custom_packages_json`、`custom_tolerances_json`。
4. `transactions`：出入库与盘点流水（`action` 仅限 `'IN' | 'OUT' | 'ADJUST'`，`delta`, `before_qty`, `after_qty`, `reason`）。
5. `esp32_config`（单例 `id=1`）：ESP32 接口地址、请求方式、直连/代理模式、默认 RGB 颜色、亮灯时长及开/关灯 JSON 模板。
6. `dispatch_logs`：ESP32 亮灯下发日志。
7. `nas_config`（单例 `id=1`）：NAS 同步协议（`webdav` | `api`）、通道模式（`proxy` | `direct`）、地址、用户名、密钥（API 返回时不回传明文 `secret`，仅返回 `hasSecret`）及最近同步状态。

### 4.2 多端同步（`SyncSnapshot`）合并逻辑
当执行 **NAS 双向合并（`merge`）** 时：
- `components` & `component_photos`：按 `id` 对比 `updatedAt`，采用 **Last-Write-Wins**（时间戳较新的保留）。
- `dictionaries`：取三类自定义列表的去重并集。
- `transactions`：按 `id` 去重合并并按时间倒序保留。
- **拉取覆盖（`pull`）**：使用远端快照整体替换本地数据（`strategy: 'replace'`）。
- **单机版直连说明**：在手机单机 APK 模式下（`isStandaloneLocalMode()`），`NasSyncView.tsx` 直接在前端组装 `SyncSnapshot` 并通过 `fetch`（由 `CapacitorHttp` 原生网络栈接管）读写 NAS WebDAV 或 NAS Docker `3800` 端口 `/sync` 接口。

---

## 5. 核心功能模块开发约定

### 5.1 元件参数智能解析与检索（`src/utils/componentValue.ts`）
- **核心函数**：
  - `parseAndStandardizeValue(rawValue, componentType)`：将 `104` / `0.1uF` / `100nF` 均标准化为基准物理量（电容 `pF`、电阻 `Ω`、电感 `nH`），保留后缀如 `/ 50V`、`/` 功率等。
  - `getSearchInterpretations(query)`：针对模糊输入（如 `103` 可能代表 `10nF` 电容或 `10kΩ` 电阻；`4K7` 代表 `4.7kΩ`）生成多域候选解释，同时用于库存搜索与 iBOM 匹配。

### 5.2 InteractiveHtmlBom 解析与左右双向联动
- **解析流程（`src/utils/ibomParser.ts`）**：
  1. `parseInteractiveHtmlBom(html, fileName)` 兼容多种格式：
     - 标准 KiCad iBOM v2.5+（识别 `LZString.decompressFromBase64("...")` 压缩的 `pcbdata` 或明文 `var pcbdata = {...}`）。
     - EasyEDA / 简化版 iBOM HTML 表格兜底解析。
  2. 提取封装并推断元件类型（`inferTypeFromBom`），随后调用 `matchBomRowToInventory(row, inventory)` 进行料号、物理参数等效换算、封装与类型打分匹配。
  3. 允许用户通过手动绑定弹窗覆盖自动匹配结果，会话缓存在 IndexedDB `smd_lab_ibom_cache`（`src/utils/ibomStorage.ts`）。
- **沙箱与双向联动机制**：
  - 右侧预览 `<iframe title="InteractiveHtmlBom 交互预览" sandbox="allow-scripts" srcDoc={bridgedHtml} />` **严禁添加 `allow-same-origin`**，防止恶意或第三方 HTML 访问父页面 `IndexedDB` / `localStorage`。
  - `injectIbomInteractionBridge(rawHtml)` 会在 HTML 末尾注入轻量脚本，通过 `window.postMessage` 通信：
    - **左 → 右**：父组件发送 `{ type: 'smd-ibom-highlight', refs, value, footprint }`。内置示例通过 `window.__smdSelectRefs` 直接高亮 SVG 焊盘与表格行；外部 KiCad/EasyEDA iBOM 则通过列头识别位号列并触发对应 `<tr>` 点击与滚动，同时用 `suppressOutboundUntil` 防回环。
    - **右 → 左**：iframe 内点击焊盘（`<svg>`/`<canvas>`）或 BOM 行时，通过 `MutationObserver` 与点击监听提取高亮位号并发送 `{ type: 'smd-ibom-selected', refs }`。父组件 `IbomViewerView.tsx` 严格校验 `event.source === iframeRef.current?.contentWindow` 及 `Array.isArray(data.refs)` 后，自动高亮左侧对应元件并滚动到可视区（若被筛选隐藏则自动切回「全部」并清空搜索）。

### 5.3 ESP32 RGB 亮灯找料（`src/utils/esp32Dispatch.ts`）
- **模板占位符**：`{{binCode}}`, `{{mode}}`, `{{r}}`, `{{g}}`, `{{b}}`, `{{colorHex}}`, `{{duration}}`, `{{type}}`, `{{package}}`, `{{value}}`, `{{tolerance}}`, `{{partNumber}}`, `{{quantity}}`。
- **下发通道**：
  - `direct`（直连）：浏览器或 Capacitor 原生网络直接向 ESP32 发送 HTTP 请求（浏览器端跨域未开 CORS 时会自动回退 `no-cors` 并记录为 `sent_opaque`）。
  - `proxy`（代理）：通过服务端 `POST /api/dispatch-bin` 转发。**安全策略**：`server.ts` 中的 `isPrivateOrBlockedHost()` 禁止服务端代理访问私有内网 IP（防 SSRF）；局域网内控制 ESP32 请保持使用 `direct` 直连模式或 APK 单机模式。

### 5.4 本地离线 OCR（`src/services/localOcr.ts` & `vite.config.ts`）
- 模型文件（`ch_PP-OCRv4_det_infer.onnx`, `ch_PP-OCRv4_rec_infer.onnx`, `ppocr_keys_v1.txt`）与 ONNX Runtime / `sql.js` WASM 由 `vite.config.ts` 的自定义插件在开发期代理并在 `vite build` 时复制到 `dist/ocr-models/`、`dist/ort/`、`dist/sqljs/`。
- `vite.config.ts` 中的 `fixClipperUtf8Plugin()` 用于修复 `js-clipper/clipper.js` 在 Rollup/Vite 8 下的字符编码问题，**请勿移除**。

---

## 6. 本地开发、构建与打包命令

| 命令 | 用途 |
| --- | --- |
| `npm install --legacy-peer-deps` | 安装依赖（已生成 `package-lock.json`，因 Vite 8 / ESLint peer 版本约束需带 `--legacy-peer-deps`） |
| `npm run dev` | 启动 `tsx server.ts`（同时挂载 Express API 与 Vite 开发中间件，端口 `3000`） |
| `npm run lint` | 运行 `tsc --noEmit` 进行全量 TypeScript 类型检查 |
| `npm run build` | 执行 `vite build` 生成 `dist/`（含 PWA、OCR 模型、ORT 与 sql.js 资源） |
| `npm start` | 生产模式运行 `node server.ts`（需 Node 22+ 以支持 `node:sqlite`） |
| `npm run cap:sync` | 构建 Web 产物并同步至 `android/app/src/main/assets/public` |
| `npm run cap:open` | 在 Android Studio 中打开 `android/` 工程 |

### Docker / NAS 部署
```bash
docker compose -f docker-compose.nas.yml up -d --build
```
数据库默认持久化在宿主机 `./smd_web_data/smd_inventory.db`。

### GitHub Actions 云端打包 APK
- 工作流文件：`.github/workflows/build-android-apk.yml`
- 环境要求：Node 22 + Java 21（Temurin），使用 `actions/checkout@v6`、`actions/setup-node@v6`（已设置 `package-manager-cache: false`，且根目录已附带 `package-lock.json`）、`actions/setup-java@v5`、`actions/upload-artifact@v6`。
- 推送到 `main` / `master` 或手动触发后产出 `smd-lab-android-debug` (`app-debug.apk`)。

---

## 7. 给后续 AI 智能体的避坑与安全清单

1. **禁止破坏离线单机兼容性**：不要在前端组件中直接写死依赖 `/api/*` 且无降级路径；所有数据读写必须经由 `src/lib/apiClient.ts`。
2. **禁止在 iBOM `<iframe>` 上启用 `allow-same-origin`**：必须维持 `sandbox="allow-scripts"`，且仅通过校验 `event.source` 的 `postMessage` 交互。
3. **保留 `/@vite/client` HMR 禁用存根**：`server.ts` 在 `DISABLE_HMR === 'true'` 时接管 `/@vite/client` 并返回空 HMR stub，防止容器/反代预览环境报错 `WebSocket closed without opened`。
4. **注意 `metadata.json` 与 `capacitor.config.ts` 一致性**：若修改权限或原生插件，需重新执行 `npm run cap:sync` 并检查 `android/app/src/main/AndroidManifest.xml`。
5. **每次提交前建议验证**：
   ```bash
   npm run lint && npm run build
   ```
   若改动涉及移动端 UI 或前端逻辑，追加运行 `npx cap sync android` 确保安卓工程内嵌资源同步更新。
