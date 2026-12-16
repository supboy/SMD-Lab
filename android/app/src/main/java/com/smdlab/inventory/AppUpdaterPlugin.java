package com.smdlab.inventory;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private boolean isAllowedGitHubHost(String host) {
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        return (
            lower.equals("github.com") ||
            lower.equals("api.github.com") ||
            lower.equals("objects.githubusercontent.com") ||
            lower.equals("release-assets.githubusercontent.com") ||
            lower.endsWith(".githubusercontent.com")
        );
    }

    private String sanitizeApkName(String raw) {
        String base = (raw == null ? "smd-lab-update.apk" : raw.trim())
            .replaceAll("[^a-zA-Z0-9._-]", "_");
        if (base.isEmpty()) base = "smd-lab-update.apk";
        if (!base.toLowerCase(Locale.US).endsWith(".apk")) {
            base = base + ".apk";
        }
        return base;
    }

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String fileName = sanitizeApkName(call.getString("fileName", "smd-lab-update.apk"));

        if (rawUrl == null || !rawUrl.startsWith("https://")) {
            call.reject("仅支持从 HTTPS 安全地址下载更新包。");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(permIntent);

                JSObject res = new JSObject();
                res.put("startedInstaller", false);
                res.put("needsInstallPermission", true);
                call.resolve(res);
                return;
            }
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL currentUrl = new URL(rawUrl);
                if (!isAllowedGitHubHost(currentUrl.getHost())) {
                    call.reject("下载地址仅限 GitHub 官方发布域。");
                    return;
                }

                for (int redirectCount = 0; redirectCount < 6; redirectCount++) {
                    conn = (HttpURLConnection) currentUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("Accept", "application/octet-stream");
                    conn.setRequestProperty("User-Agent", "SMD-Lab-Android-Updater");

                    int status = conn.getResponseCode();
                    if (
                        status == HttpURLConnection.HTTP_MOVED_TEMP ||
                        status == HttpURLConnection.HTTP_MOVED_PERM ||
                        status == HttpURLConnection.HTTP_SEE_OTHER ||
                        status == 307 ||
                        status == 308
                    ) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (location == null || !location.startsWith("https://")) {
                            call.reject("更新包重定向地址协议不安全。");
                            return;
                        }
                        URL nextUrl = new URL(currentUrl, location);
                        if (!isAllowedGitHubHost(nextUrl.getHost())) {
                            call.reject("更新包重定向域不受信任: " + nextUrl.getHost());
                            return;
                        }
                        currentUrl = nextUrl;
                        continue;
                    }
                    break;
                }

                if (conn == null || conn.getResponseCode() >= 400) {
                    int code = conn == null ? 0 : conn.getResponseCode();
                    call.reject("下载安装包失败 (HTTP " + code + ")");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                File updateDir = new File(getContext().getCacheDir(), "updates");
                if (!updateDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    updateDir.mkdirs();
                }
                File targetFile = new File(updateDir, fileName);
                if (targetFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(targetFile)
                ) {
                    byte[] buffer = new byte[16384];
                    long received = 0;
                    int lastPercent = -1;
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        received += read;
                        if (totalBytes > 0) {
                            int percent = (int) Math.min(100L, (received * 100L) / totalBytes);
                            if (percent != lastPercent) {
                                lastPercent = percent;
                                JSObject evt = new JSObject();
                                evt.put("progress", percent);
                                evt.put("receivedBytes", received);
                                evt.put("totalBytes", totalBytes);
                                notifyListeners("downloadProgress", evt);
                            }
                        }
                    }
                    out.flush();
                }

                Uri contentUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    targetFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getContext().startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("startedInstaller", true);
                res.put("needsInstallPermission", false);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "下载更新包失败");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }
}
