# SMD Lab：电脑 + 手机单机版 APK 共用个人 NAS 部署指南

## 一、总体架构（方案一）
- **手机端（单机版 APK）**：通过 Capacitor 打包的原生 Android 应用。
  - 完全离线可用：内置 WebAssembly 版 **SQLite**（持久化于设备 IndexedDB），支持随时导出/导入标准 `.db` 文件。
  - 本地离线识图：内置 PP-OCRv4 模型，不联网也能拍照识别元件与编带文字。
  - 直连 NAS 与 ESP32：内置 Capacitor 原生 HTTP 通道，同 Wi-Fi 下或通过公网 DDNS 可直接读写个人 NAS（WebDAV 或 Docker 3800 同步接口），无浏览器跨域限制。
- **电脑 / NAS 端（Web 版）**：运行 `server.ts`（Express + Node.js 原生 SQLite），电脑浏览器和局域网平板可直接访问，同样支持一键与个人 NAS 双向合并同步。

---

## 二、在电脑或个人 NAS 上运行 Web 版

```bash
docker compose -f docker-compose.nas.yml up -d --build
```

启动后在电脑浏览器访问 `http://NAS_IP:3000` 即可，数据库持久化保存在 `./smd_web_data/smd_inventory.db`。

若使用「NAS SQLite 同步服务（Docker API）」模式在 NAS 独立部署同步节点，可在应用内 **「NAS 与 SQLite」** 页面展开底部脚本一键部署 `3800` 端口容器；也可直接使用群晖 / 威联通 / 飞牛 NAS 自带的 **WebDAV** 目录进行双向合并同步。

---

## 三、打包手机单机版 Android APK

### 方式 A：使用 Android Studio 本地打包
1. 在项目根目录执行：
   ```bash
   npm install
   npm run build
   npx cap add android   # 若尚未生成 android 目录
   npm run cap:sync
   npm run cap:open
   ```
2. 在 Android Studio 中确认 `android/app/src/main/AndroidManifest.xml` 已包含相机权限与局域网明文 HTTP 支持：
   - `<uses-permission android:name="android.permission.CAMERA" />`
   - `<uses-permission android:name="android.permission.INTERNET" />`
   - `<application android:usesCleartextTraffic="true" ...>`
3. 点击菜单 **Build → Build Bundle(s) / APK(s) → Build APK(s)** 即可生成安装包。

### 方式 B：使用 GitHub Actions 云端自动打包（无需本地装 Android Studio）
1. 将本项目代码推送到 GitHub 仓库的 `main` 分支（或手动触发 `Build Android APK` workflow）。
2. 等待 Actions 运行完成后，在任务详情页下载 **`smd-lab-android-debug`** 产物解压安装即可。

---

## 四、电脑与手机共用 NAS 同步说明
1. **推荐使用「双向合并同步」**：
   - 手机单机 APK 与电脑 Web 端均按每条元件、图片的 `updatedAt` 时间戳（Last-Write-Wins）与流水 ID 自动合并，不会互相覆盖丢失新增记录。
   - 在手机单机 APK 中，「网络传输通道」会自动固定为 **手机单机直连 NAS**；在电脑 Web 端如访问局域网 NAS IP，同样可选择直连或通过容器代理访问公网 DDNS。
