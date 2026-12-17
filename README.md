# SMD Lab Inventory（贴片电子元件库存管理系统）

面向个人电子爱好者、硬件开发者与 DIY 实验室的贴片电子元件库存管理系统。  
**一套代码同时支持电脑/NAS Web 端与 Android 单机离线 APK**，通过个人 NAS 实现多端数据无缝同步，并打通 **离线拍照识图入库 → InteractiveHtmlBom 匹配找料 → ESP32 RGB 亮灯定位货位** 全流程。

---

## 一、核心功能介绍

- **贴片元件精细化管理**
  - 内置并支持自由扩展 **元件类型、封装尺寸（0201~1210、SOT/SOP/QFN/LQFP 等）、精度/耐压（±1%、C0G/X7R 等）** 字典。
  - 支持本地实物照片压缩存储、最低库存预警、入库/出库/盘点流水审计、Excel/CSV 批量导入与导出。
  - **智能参数等效检索**：输入 `104` 自动匹配 `0.1µF` / `100nF`，输入 `103` 同时匹配 `10kΩ` 电阻与 `10nF` 电容，支持 `4K7` / `R47` / `1000` 等工程师习惯写法。
- **离线拍照 OCR 识图入库**
  - 内置本地 **PaddleOCR（PP-OCRv4 ONNX）** 模型，完全离线运行于前端 Web Worker。
  - 拍摄编带或元器件标签后自动识别型号、容阻感值、封装与料号，支持一键预填建档、快速累加已有库存或直接亮灯定位。
- **InteractiveHtmlBom 匹配找料 & 双向联动**
  - 直接导入 KiCad / EasyEDA 导出的 `ibom.html`（支持 LZString 压缩格式与普通表格）。
  - 自动换算 BOM 参数并匹配本地 SQLite 库存，支持手动绑定覆盖、按焊接套数计算缺料与一键批量扣减库存。
  - **左右双向点击高亮**：点击左侧 BOM/库存行，右侧 iBOM 图纸自动定位高亮对应焊盘；点击右侧 PCB 焊盘或表格行，左侧库存列表自动高亮并滚动聚焦。
  - **焊板步进亮灯**：支持「上一个 / 下一个并亮灯」逐行引导焊板，或一键依次点亮全部匹配货位。
- **ESP32 RGB 亮灯找料**
  - 任意元件或 BOM 行一键触发 ESP32 控制器对应货位的 RGB LED 指示灯（支持开灯、关灯、颜色预设与延时自动熄灭）。
  - 支持自定义 HTTP 请求方式（`POST` / `PUT` / `GET`）、请求头与 JSON 负载模板。
- **多端数据持久化与个人 NAS 同步**
  - **电脑 / NAS Web 端**：基于 Node.js 原生 SQLite（`smd_inventory.db`）持久化存储。
  - **手机单机版 APK**：内置 WebAssembly 版 SQLite（`sql.js` + IndexedDB），完全断网可用，支持导出/导入标准 `.db` 数据库文件。
  - **个人 NAS 共用同步**：支持 **WebDAV** 或 **NAS SQLite Docker 同步接口**，按时间戳自动双向合并（Last-Write-Wins），电脑与手机数据随时保持一致。

---

## 二、手机端（Android 单机版 APK）安装与打包

> 本项目已通过 Capacitor v8 适配 Android 15 / 16（`targetSdkVersion 36`）Edge-to-Edge 安全区，状态栏、挖孔屏与底部手势导航条均做了自动避让与图标反色同步，并内置相机权限及局域网明文 HTTP 支持。

### 方式 1：GitHub Actions 云端自动编译并发布 Release（推荐，无需安装 Android Studio）
1. 推送代码到 `main` / `master` 分支时，工作流会自动读取当前版本号并按修订号递增（例如 `v1.0.1`、`v1.0.2`……），同时将该版本号写入前端构建与 Android `versionName`/`versionCode`，编译完成后自动发布到仓库的 **GitHub Releases** 并附带 `SMD-Lab-vX.Y.Z.apk`（若提交信息包含 `[skip release]` 则仅生成 CI 构建产物不发版）。
2. 如需发布主版本或次版本（如 `v1.1.0`），可直接推送对应 `v*` Git Tag，或在 Actions 页点击 **Run workflow** 手动指定版本号。
3. 手机端在 **「系统设置 → 外观与更新」** 中已内置官方仓库 `supboy/SMD-Lab` 的自动更新检测，检测到新版本后可一键下载并唤起安装器升级。
4. **签名一致提示（重要）**：若希望手机每次直接覆盖安装而不提示“签名冲突”，建议在 GitHub 仓库 `Settings → Secrets and variables → Actions` 中配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 四个密钥，工作流会自动签名正式版 Release APK（未配置时默认使用 Debug 签名构建）。

### 方式 2：使用 Android Studio 本地打包
前置环境：**Node.js 22+**、**JDK 21**、**Android Studio**。

```bash
# 1. 安装依赖（因 Vite 8 / ESLint peer 版本约束，请附带 --legacy-peer-deps）
npm install --legacy-peer-deps

# 2. 构建前端资源并同步到 Android 原生工程
npm run cap:sync

# 3. 打开 Android Studio
npm run cap:open
```

在 Android Studio 中等待 Gradle 同步完成后，点击菜单 **Build → Build Bundle(s) / APK(s) → Build APK(s)** 生成安装包。

---

## 三、NAS / 电脑端部署说明

### 方式 1：NAS / 电脑 Docker 一键部署 Web 服务端 + 自动更新（推荐）
适用群晖、威联通、飞牛 fnOS、Unraid 或任意装有 Docker 的主机。  
GitHub Actions 每次发版时会自动构建并推送多架构（`linux/amd64` + `linux/arm64`）镜像到 `ghcr.io/supboy/smd-lab:latest`，配合 `docker-compose.nas.yml` 内置的 Watchtower（仅监听本服务容器标签，不影响其他容器）即可实现 NAS 端定时自动拉取新版并重启，同时完整保留 `./smd_web_data` 中的 SQLite 数据：

```bash
docker compose -f docker-compose.nas.yml up -d
```

- 默认端口：`3000`（浏览器访问 `http://NAS_IP:3000`）
- 数据持久化路径：宿主机 `./smd_web_data/smd_inventory.db`（容器内 `/app/data/smd_inventory.db`）
- 如需手动立即升级：`docker compose -f docker-compose.nas.yml pull && docker compose -f docker-compose.nas.yml up -d`
- 如需本地从源码构建：取消 `docker-compose.nas.yml` 中的 `build: .` 注释并运行 `docker compose -f docker-compose.nas.yml up -d --build`
- 环境变量：
  - `NODE_ENV=production`
  - `SQLITE_DB_PATH=/app/data/smd_inventory.db`

### 方式 2：电脑端直接通过 Node.js 运行
前置环境：**Node.js 22+**（使用了内置 `node:sqlite`）。

```bash
npm install --legacy-peer-deps
npm run build
npm start
```

开发调试模式可使用 `npm run dev`（同时启动 Express API 与 Vite 前端中间件，监听 `3000` 端口）。

### 方式 3：仅将 NAS 作为同步服务器（手机单机 APK + 电脑共用）
在应用内进入 **「NAS 与数据库」** 页面，支持以下两种同步协议：

1. **WebDAV 协议（最简单）**
   - 在群晖 / 飞牛 / 威联通 / Alist 中开启 WebDAV 并新建专用目录（如 `http://192.168.1.100:5005/smd-lab`）。
   - 在应用内填入目录 URL、用户名、密码与同步文件名（默认 `smd-inventory-sync.json`）。
2. **NAS SQLite 同步服务（Docker 3800 端口）**
   - 打开应用内 **「NAS 与数据库」** 页面底部展开脚本，将 `docker-compose.yml` 与 `nas-sync-server.mjs` 复制到 NAS 目录并启动，即可在 `3800` 端口提供带 Bearer Token 鉴权的独立 SQLite 快照同步接口：
   ```yaml
   services:
     smd-nas-sync:
       image: node:22-alpine
       container_name: smd-nas-sync
       restart: unless-stopped
       ports:
         - "3800:3800"
       volumes:
         - ./smd_data:/app/data
         - ./nas-sync-server.mjs:/app/server.mjs:ro
       environment:
         - SYNC_TOKEN=change-this-secret-token
       command: ["node", "/app/server.mjs"]
   ```

---

## 四、必要配置说明

### 1. NAS 同步网络通道配置
| 运行端 | NAS 地址类型 | 推荐通道配置 | 说明 |
| --- | --- | --- | --- |
| **手机单机版 APK** | 局域网 IP / 公网 DDNS | 自动锁定 **手机单机直连** | 内置 Capacitor 原生 HTTP 通道，无浏览器跨域（CORS）限制 |
| **电脑 / NAS Web 版** | 局域网 IP（如 `192.168.x.x`） | **局域网浏览器直连模式** | 服务端代理默认拦截私有内网地址以防 SSRF；直连需 NAS 开启对应 CORS 头 |
| **电脑 / NAS Web 版** | 公网域名 / DDNS（`https://...`） | **服务端代理模式** | 由 `server.ts` 统一代发请求，无需在 NAS 额外配置跨域 |

> **同步策略建议**：日常多端共用请点击 **「双向合并同步」**，系统会按每条元件的 `updatedAt` 时间戳自动保留最新修改，并对流水去重合并，避免覆盖丢失数据。

### 2. ESP32 亮灯控制器配置
在 **「ESP32 灯光」** 页面完成如下配置后即可使用「测试亮灯」验证：
- **接口地址（Endpoint URL）**：例如 `http://192.168.1.88/api/led`
- **下发模式**：
  - 局域网本地 ESP32 请选择 **「局域网浏览器直连」**（手机 APK 端自动走原生 HTTP，无跨域拦截）。
  - 公网穿透域名可选择 **「服务端代理转发」**。
- **支持模板占位符**（可在开灯/关灯 JSON 模板中自由组合）：
  - `{{binCode}}`：货位编号（如 `A-01`）
  - `{{mode}}`：`on` 或 `off`
  - `{{r}}` / `{{g}}` / `{{b}}`：RGB 分量（`0–255`）
  - `{{colorHex}}`：十六进制颜色（如 `#14B8A6`）
  - `{{duration}}`：亮灯持续秒数（`0` 表示常亮）
  - `{{type}}` / `{{package}}` / `{{value}}` / `{{tolerance}}` / `{{partNumber}}` / `{{quantity}}`

默认开灯请求体示例：
```json
{
  "bin": "{{binCode}}",
  "mode": "{{mode}}",
  "r": {{r}},
  "g": {{g}},
  "b": {{b}},
  "color": "{{colorHex}}",
  "duration": {{duration}},
  "component": "{{type}} {{package}} {{value}}"
}
```

### 3. 手机权限与离线资源说明
- **Android 权限**：`CAMERA`（拍照识图入库）、`INTERNET`（局域网连接 ESP32 与 NAS），`usesCleartextTraffic=true`（允许局域网 `http://` 设备通信）。
- **离线模型与 WASM**：OCR 模型（`/ocr-models`）、ONNX Runtime（`/ort`）与 `sql.js`（`/sqljs`）在 `npm run build` 时会自动打包进 `dist/`，APK 与离线 PWA 均无需联网即可使用。

---

## 五、相关文档

- `ANDROID_APK_GUIDE.md`：手机单机版 APK + 电脑共用 NAS 快速操作指引
- `DEVELOPMENT.md`：完整架构说明、数据库表结构与面向 AI 智能体的二次开发规范
