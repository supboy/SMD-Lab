import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';

export const DEFAULT_GITHUB_REPO = 'supboy/SMD-Lab';
export const DEFAULT_GITHUB_URL = `https://github.com/${DEFAULT_GITHUB_REPO}`;

const AUTO_CHECK_STORAGE_KEY = 'smd_lab_auto_check_updates';
const LAST_CHECK_AT_STORAGE_KEY = 'smd_lab_last_update_check_at';
const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

interface AppUpdaterPlugin {
  downloadAndInstall(options: {
    url: string;
    fileName: string;
  }): Promise<{
    startedInstaller: boolean;
    needsInstallPermission?: boolean;
  }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: {
      progress: number;
      receivedBytes?: number;
      totalBytes?: number;
    }) => void
  ): Promise<PluginListenerHandle>;
}

const NativeAppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

export interface ReleaseAssetInfo {
  name: string;
  sizeBytes: number;
  downloadUrl: string;
}

export interface UpdateCheckResult {
  repo: string;
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  releasePageUrl: string;
  apkAsset: ReleaseAssetInfo | null;
  fallbackZipUrl: string;
  hasUpdate: boolean;
}

export function getAutoCheckUpdatesEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CHECK_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setAutoCheckUpdatesEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_CHECK_STORAGE_KEY, String(enabled));
  } catch {
    // ignore
  }
}

export function shouldRunAutoCheckNow(): boolean {
  if (!getAutoCheckUpdatesEnabled()) return false;
  try {
    const last = Number(localStorage.getItem(LAST_CHECK_AT_STORAGE_KEY) || 0);
    return !last || Date.now() - last >= AUTO_CHECK_COOLDOWN_MS;
  } catch {
    return true;
  }
}

export function markAutoCheckRan(): void {
  try {
    localStorage.setItem(LAST_CHECK_AT_STORAGE_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}

export function normalizeGitHubRepo(rawInput: string): string | null {
  let trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase() !== 'github.com') {
        return null;
      }
      trimmed = parsed.pathname;
    } catch {
      return null;
    }
  } else if (trimmed.toLowerCase().startsWith('github.com/')) {
    trimmed = trimmed.slice('github.com/'.length);
  }

  const parts = trimmed
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/i, '')
    .split('/')
    .filter(Boolean);

  if (parts.length < 2) return null;
  const slug = `${parts[0]}/${parts[1]}`;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) {
    return null;
  }
  return slug;
}

function isTrustedGitHubHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function parseSemver(raw: string): { nums: [number, number, number]; pre: string } {
  const clean = raw.trim().replace(/^v/i, '');
  const [corePart, prePart = ''] = clean.split('-', 2);
  const segs = corePart.split('.').map((n) => {
    const val = parseInt(n, 10);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  });
  return {
    nums: [segs[0] ?? 0, segs[1] ?? 0, segs[2] ?? 0],
    pre: prePart.trim(),
  };
}

export function compareSemver(remoteRaw: string, localRaw: string): number {
  const a = parseSemver(remoteRaw);
  const b = parseSemver(localRaw);

  for (let i = 0; i < 3; i++) {
    if (a.nums[i] > b.nums[i]) return 1;
    if (a.nums[i] < b.nums[i]) return -1;
  }
  if (!a.pre && b.pre) return 1;
  if (a.pre && !b.pre) return -1;
  if (a.pre === b.pre) return 0;
  return a.pre > b.pre ? 1 : -1;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface GitHubReleaseAssetPayload {
  name?: unknown;
  size?: unknown;
  browser_download_url?: unknown;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  draft?: unknown;
  published_at?: unknown;
  html_url?: unknown;
  zipball_url?: unknown;
  assets?: unknown;
}

export async function checkGitHubReleaseUpdate(
  repoInput: string = DEFAULT_GITHUB_REPO
): Promise<UpdateCheckResult> {
  const repo = normalizeGitHubRepo(repoInput) || DEFAULT_GITHUB_REPO;

  const headers = {
    Accept: 'application/vnd.github+json',
  };

  const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  let releaseData: GitHubReleasePayload | null = null;

  if (resp.status === 404) {
    const listResp = await fetch(
      `https://api.github.com/repos/${repo}/releases?per_page=10`,
      {
        method: 'GET',
        headers,
        cache: 'no-store',
      }
    );
    if (!listResp.ok) {
      if (listResp.status === 404) {
        throw new Error(`未找到仓库「${repo}」或该仓库尚未公开发布 Release。`);
      }
      throw new Error(`查询 GitHub Release 失败 (HTTP ${listResp.status})`);
    }
    const list = (await listResp.json()) as GitHubReleasePayload[];
    releaseData = Array.isArray(list)
      ? list.find((item) => !item.draft && typeof item.tag_name === 'string') || null
      : null;
  } else if (!resp.ok) {
    if (resp.status === 403 || resp.status === 429) {
      throw new Error('GitHub API 请求过于频繁，请稍后再试。');
    }
    throw new Error(`查询 GitHub Release 失败 (HTTP ${resp.status})`);
  } else {
    releaseData = (await resp.json()) as GitHubReleasePayload;
  }

  if (!releaseData || typeof releaseData.tag_name !== 'string') {
    throw new Error(`仓库「${repo}」暂未发布任何 Release 版本。`);
  }

  const tagName = releaseData.tag_name.trim();
  const latestVersion = tagName.replace(/^v/i, '');
  const releaseName =
    typeof releaseData.name === 'string' && releaseData.name.trim()
      ? releaseData.name.trim()
      : tagName;
  const releaseNotes =
    typeof releaseData.body === 'string' ? releaseData.body.trim().slice(0, 1000) : '';
  const publishedAt =
    typeof releaseData.published_at === 'string' ? releaseData.published_at : '';
  const releasePageUrl =
    typeof releaseData.html_url === 'string' && isTrustedGitHubHttpsUrl(releaseData.html_url)
      ? releaseData.html_url
      : `https://github.com/${repo}/releases/latest`;
  const fallbackZipUrl =
    typeof releaseData.zipball_url === 'string' && isTrustedGitHubHttpsUrl(releaseData.zipball_url)
      ? releaseData.zipball_url
      : releasePageUrl;

  let apkAsset: ReleaseAssetInfo | null = null;
  if (Array.isArray(releaseData.assets)) {
    const validAssets = (releaseData.assets as GitHubReleaseAssetPayload[])
      .filter(
        (a) =>
          typeof a?.name === 'string' &&
          typeof a?.browser_download_url === 'string' &&
          isTrustedGitHubHttpsUrl(a.browser_download_url)
      )
      .map((a) => ({
        name: String(a.name),
        sizeBytes: Number(a.size || 0),
        downloadUrl: String(a.browser_download_url),
      }));

    const apkAssets = validAssets.filter((a) => a.name.toLowerCase().endsWith('.apk'));
    apkAsset =
      apkAssets.find((a) => a.name.toLowerCase().includes('release')) ||
      apkAssets[0] ||
      null;
  }

  return {
    repo,
    currentVersion: APP_VERSION,
    latestVersion,
    tagName,
    releaseName,
    releaseNotes,
    publishedAt,
    releasePageUrl,
    apkAsset,
    fallbackZipUrl,
    hasUpdate: compareSemver(latestVersion, APP_VERSION) > 0,
  };
}

export async function downloadAndInstallRelease(options: {
  url: string;
  fileName: string;
  onProgress?: (progress: number) => void;
}): Promise<{
  mode: 'android-installer' | 'browser-download';
  needsInstallPermission?: boolean;
  message: string;
}> {
  const { url, fileName, onProgress } = options;
  if (!isTrustedGitHubHttpsUrl(url)) {
    throw new Error('仅允许从受信任的 GitHub HTTPS 地址下载更新。');
  }

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    let listener: PluginListenerHandle | null = null;
    try {
      if (onProgress) {
        listener = await NativeAppUpdater.addListener('downloadProgress', (evt) => {
          onProgress(Math.max(0, Math.min(100, Number(evt.progress || 0))));
        });
      }
      const res = await NativeAppUpdater.downloadAndInstall({ url, fileName });
      if (res.needsInstallPermission) {
        return {
          mode: 'android-installer',
          needsInstallPermission: true,
          message: '请在系统设置中开启「允许安装来自此来源的应用」后，再点击一次下载更新。',
        };
      }
      return {
        mode: 'android-installer',
        message: '安装包下载完成，已唤起系统安装器。',
      };
    } finally {
      if (listener) {
        await listener.remove().catch(() => {});
      }
    }
  }

  // Web / Desktop browser direct download without window.open
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  return {
    mode: 'browser-download',
    message: `已开始下载 ${fileName}`,
  };
}
