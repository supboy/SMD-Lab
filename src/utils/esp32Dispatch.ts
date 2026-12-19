import type { ComponentItem, Esp32Config } from '../types/inventory';
import { isStandaloneLocalMode } from '../lib/apiClient';

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return { r: 20, g: 184, b: 166 };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export interface TemplateContext {
  binCode: string;
  mode: 'on' | 'off';
  colorHex: string;
  duration: number;
  type: string;
  packageName: string;
  value: string;
  tolerance: string;
  partNumber: string;
  quantity: number;
}

export function renderEsp32Template(template: string, ctx: TemplateContext): string {
  const { r, g, b } = hexToRgb(ctx.colorHex);
  const replacements: Record<string, string> = {
    '{{binCode}}': ctx.binCode,
    '{{mode}}': ctx.mode,
    '{{r}}': String(ctx.mode === 'off' ? 0 : r),
    '{{g}}': String(ctx.mode === 'off' ? 0 : g),
    '{{b}}': String(ctx.mode === 'off' ? 0 : b),
    '{{colorHex}}': ctx.mode === 'off' ? '#000000' : ctx.colorHex,
    '{{duration}}': String(ctx.mode === 'off' ? 0 : ctx.duration),
    '{{type}}': ctx.type,
    '{{package}}': ctx.packageName,
    '{{value}}': ctx.value,
    '{{tolerance}}': ctx.tolerance,
    '{{partNumber}}': ctx.partNumber,
    '{{quantity}}': String(ctx.quantity),
  };

  let output = template;
  for (const [token, val] of Object.entries(replacements)) {
    output = output.split(token).join(val);
  }
  return output;
}

export interface DispatchResult {
  status: 'success' | 'error' | 'sent_opaque';
  httpStatus: number;
  latencyMs: number;
  message: string;
}

export function buildComponentContext(
  component: Pick<ComponentItem, 'binCode' | 'type' | 'package' | 'value' | 'tolerance' | 'partNumber' | 'quantity'>,
  mode: 'on' | 'off',
  colorHex: string,
  duration: number
): TemplateContext {
  return {
    binCode: component.binCode,
    mode,
    colorHex,
    duration,
    type: component.type,
    packageName: component.package,
    value: component.value,
    tolerance: component.tolerance,
    partNumber: component.partNumber,
    quantity: component.quantity,
  };
}

export async function dispatchEsp32Locator(
  config: Esp32Config,
  ctx: TemplateContext
): Promise<DispatchResult> {
  const rawUrl = config.endpointUrl.trim();
  if (!rawUrl) {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: '请先在「系统设置 → ESP32 灯光」中填写控制器接口 URL。',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: 'ESP32 接口 URL 格式无效，需包含 http:// 或 https://。',
    };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: '仅支持 http:// 或 https:// 协议。',
    };
  }

  const template = ctx.mode === 'off' ? config.offPayloadTemplate : config.onPayloadTemplate;
  const renderedPayload = renderEsp32Template(template, ctx);

  let parsedHeaders: Record<string, string> = {};
  if (config.customHeadersJson.trim()) {
    try {
      const h = JSON.parse(config.customHeadersJson);
      if (h && typeof h === 'object' && !Array.isArray(h)) {
        for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
          if (typeof v === 'string') parsedHeaders[k] = v;
        }
      }
    } catch {
      return {
        status: 'error',
        httpStatus: 0,
        latencyMs: 0,
        message: '自定义请求头 JSON 格式有误，请检查后重试。',
      };
    }
  }

  let finalUrl = parsedUrl.toString();
  if (config.method === 'GET') {
    const u = new URL(finalUrl);
    const { r, g, b } = hexToRgb(ctx.colorHex);
    u.searchParams.set('bin', ctx.binCode);
    u.searchParams.set('mode', ctx.mode);
    u.searchParams.set('r', String(ctx.mode === 'off' ? 0 : r));
    u.searchParams.set('g', String(ctx.mode === 'off' ? 0 : g));
    u.searchParams.set('b', String(ctx.mode === 'off' ? 0 : b));
    u.searchParams.set('duration', String(ctx.mode === 'off' ? 0 : ctx.duration));
    finalUrl = u.toString();
  }

  if (config.dispatchMode === 'proxy' && !isStandaloneLocalMode()) {
    const resp = await fetch('/api/dispatch-bin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: finalUrl,
        method: config.method,
        headers: parsedHeaders,
        body: config.method === 'GET' ? undefined : renderedPayload,
      }),
    });

    const data = (await resp.json()) as {
      ok?: boolean;
      httpStatus?: number;
      latencyMs?: number;
      responsePreview?: string;
      error?: string;
    };

    if (!resp.ok || !data.ok) {
      return {
        status: 'error',
        httpStatus: data.httpStatus ?? resp.status,
        latencyMs: data.latencyMs ?? 0,
        message: data.error || data.responsePreview || `接口返回状态 ${data.httpStatus ?? resp.status}`,
      };
    }

    return {
      status: 'success',
      httpStatus: data.httpStatus ?? 200,
      latencyMs: data.latencyMs ?? 0,
      message: data.responsePreview || '已成功发送至接口',
    };
  }

  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const reqHeaders: Record<string, string> = { ...parsedHeaders };
    if (
      config.method !== 'GET' &&
      !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')
    ) {
      reqHeaders['Content-Type'] = 'application/json';
    }

    const resp = await fetch(finalUrl, {
      method: config.method,
      headers: reqHeaders,
      body: config.method === 'GET' ? undefined : renderedPayload,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - startedAt);
    const preview = (await resp.text()).slice(0, 200);
    if (!resp.ok) {
      return {
        status: 'error',
        httpStatus: resp.status,
        latencyMs,
        message: preview || `ESP32 返回 HTTP ${resp.status}`,
      };
    }
    return {
      status: 'success',
      httpStatus: resp.status,
      latencyMs,
      message: preview || `HTTP ${resp.status} OK`,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof TypeError) {
      try {
        const opaqueStart = performance.now();
        await fetch(finalUrl, {
          method: config.method === 'PUT' ? 'POST' : config.method,
          mode: 'no-cors',
          headers: config.method === 'GET' ? undefined : { 'Content-Type': 'text/plain' },
          body: config.method === 'GET' ? undefined : renderedPayload,
        });
        const latencyMs = Math.round(performance.now() - opaqueStart);
        return {
          status: 'sent_opaque',
          httpStatus: 0,
          latencyMs,
          message:
            '信号已以兼容模式发往局域网 ESP32（设备未返回 CORS 响应头，请观察灯珠是否亮起）。',
        };
      } catch {
        const isMixedContent =
          typeof window !== 'undefined' &&
          window.location.protocol === 'https:' &&
          parsedUrl.protocol === 'http:';
        return {
          status: 'error',
          httpStatus: 0,
          latencyMs: Math.round(performance.now() - startedAt),
          message: isMixedContent
            ? '当前网页运行在 HTTPS 环境，浏览器拦截了明文 HTTP 局域网请求。请为 ESP32 配置 HTTPS/内网穿透并切换至服务端代理，或在浏览器站点设置中允许不安全内容。'
            : '无法连接局域网 ESP32，请确认设备在线且与当前终端处于同一 Wi-Fi 下。',
        };
      }
    }

    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: Math.round(performance.now() - startedAt),
      message:
        err instanceof Error && err.name === 'AbortError'
          ? '请求局域网 ESP32 超时（6秒），请检查 IP 地址或设备供电。'
          : err instanceof Error
            ? err.message
            : '局域网直连失败',
    };
  }
}

export async function probeEsp32Connection(
  config: Esp32Config,
  timeoutMs = 4000
): Promise<{ online: boolean; latencyMs: number; message: string }> {
  const rawUrl = config.endpointUrl.trim();
  if (!rawUrl) {
    return { online: false, latencyMs: 0, message: '未配置 ESP32 地址' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { online: false, latencyMs: 0, message: 'ESP32 URL 格式无效' };
  }

  if (config.dispatchMode === 'proxy' && !isStandaloneLocalMode()) {
    const startedAt = performance.now();
    try {
      const resp = await fetch('/api/esp32/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl }),
      });
      const data = (await resp.json()) as {
        online?: boolean;
        latencyMs?: number;
        message?: string;
        error?: string;
      };
      return {
        online: Boolean(data.online),
        latencyMs: data.latencyMs ?? Math.round(performance.now() - startedAt),
        message: data.message || data.error || (data.online ? '在线' : '离线'),
      };
    } catch {
      return {
        online: false,
        latencyMs: Math.round(performance.now() - startedAt),
        message: '代理检测 ESP32 失败',
      };
    }
  }

  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const probeUrl = `${parsedUrl.origin}/`;

  try {
    const resp = await fetch(probeUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    return {
      online: true,
      latencyMs: Math.round(performance.now() - startedAt),
      message: `设备在线 (HTTP ${resp.status})`,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof TypeError) {
      // Browser CORS blocked reading response, try no-cors reachability probe
      const noCorsCtrl = new AbortController();
      const noCorsTimer = setTimeout(() => noCorsCtrl.abort(), Math.min(2500, timeoutMs));
      try {
        await fetch(probeUrl, {
          method: 'GET',
          mode: 'no-cors',
          cache: 'no-store',
          signal: noCorsCtrl.signal,
        });
        clearTimeout(noCorsTimer);
        return {
          online: true,
          latencyMs: Math.round(performance.now() - startedAt),
          message: '局域网设备可达（兼容探测）',
        };
      } catch {
        clearTimeout(noCorsTimer);
        return {
          online: false,
          latencyMs: Math.round(performance.now() - startedAt),
          message: '局域网 ESP32 无响应或处于离线状态',
        };
      }
    }
    return {
      online: false,
      latencyMs: Math.round(performance.now() - startedAt),
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'ESP32 连接超时，已跳过'
          : err instanceof Error
            ? err.message
            : 'ESP32 离线',
    };
  }
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 闪烁目标库位指示灯（默认亮-灭-亮-灭-常亮），提示操作人员将元件放入对应库位
 */
export async function blinkEsp32Locator(
  config: Esp32Config,
  baseCtx: Omit<TemplateContext, 'mode'>,
  options?: { signal?: AbortSignal; flashes?: number; onMs?: number; offMs?: number }
): Promise<DispatchResult> {
  if (!config.endpointUrl.trim()) {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: '未配置 ESP32 接口地址',
    };
  }

  const flashes = Math.max(1, Math.min(4, options?.flashes ?? 2));
  const onMs = options?.onMs ?? 380;
  const offMs = options?.offMs ?? 240;
  const signal = options?.signal;

  let lastResult: DispatchResult = {
    status: 'error',
    httpStatus: 0,
    latencyMs: 0,
    message: '未执行灯光指令',
  };

  for (let i = 0; i < flashes; i++) {
    if (signal?.aborted) return lastResult;
    lastResult = await dispatchEsp32Locator(config, { ...baseCtx, mode: 'on' });
    if (lastResult.status === 'error') {
      return lastResult;
    }
    if (!(await waitAbortable(onMs, signal))) return lastResult;
    await dispatchEsp32Locator(config, { ...baseCtx, mode: 'off' });
    if (!(await waitAbortable(offMs, signal))) return lastResult;
  }

  if (signal?.aborted) return lastResult;
  lastResult = await dispatchEsp32Locator(config, { ...baseCtx, mode: 'on' });
  return lastResult;
}

/**
 * 解析自定义的 ESP32 请求头 JSON
 */
function parseCustomHeaders(customHeadersJson: string): Record<string, string> {
  const parsedHeaders: Record<string, string> = {};
  if (!customHeadersJson.trim()) return parsedHeaders;
  try {
    const h = JSON.parse(customHeadersJson);
    if (h && typeof h === 'object' && !Array.isArray(h)) {
      for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
        if (typeof v === 'string') parsedHeaders[k] = v;
      }
    }
  } catch {
    // 忽略无效头 JSON
  }
  return parsedHeaders;
}

/**
 * 调用 ESP32 / ESP-12F 固件内置的 /api/test 接口启动或停止 1000 灯 RGB 三色流水灯自检
 */
export async function dispatchEsp32ChaseTest(
  config: Esp32Config,
  options?: { action?: 'start' | 'stop'; count?: number; step?: number }
): Promise<DispatchResult> {
  const rawUrl = config.endpointUrl.trim();
  if (!rawUrl) {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: '请先在「系统设置 → ESP32 灯光」中填写控制器接口 URL。',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: 0,
      message: 'ESP32 接口 URL 格式无效，需包含 http:// 或 https://。',
    };
  }

  const action = options?.action ?? 'start';
  const count = options?.count ?? 1000;
  const step = options?.step ?? 5;

  const baseTestUrl = `${parsedUrl.origin}/api/test`;
  const payload = JSON.stringify({ action, count, step });
  const parsedHeaders = parseCustomHeaders(config.customHeadersJson);

  let finalUrl = baseTestUrl;
  if (config.method === 'GET') {
    const u = new URL(baseTestUrl);
    u.searchParams.set('action', action);
    u.searchParams.set('count', String(count));
    u.searchParams.set('step', String(step));
    finalUrl = u.toString();
  }

  if (config.dispatchMode === 'proxy' && !isStandaloneLocalMode()) {
    const resp = await fetch('/api/dispatch-bin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: finalUrl,
        method: config.method,
        headers: parsedHeaders,
        body: config.method === 'GET' ? undefined : payload,
      }),
    });

    const data = (await resp.json()) as {
      ok?: boolean;
      httpStatus?: number;
      latencyMs?: number;
      responsePreview?: string;
      error?: string;
    };

    if (!resp.ok || !data.ok) {
      return {
        status: 'error',
        httpStatus: data.httpStatus ?? resp.status,
        latencyMs: data.latencyMs ?? 0,
        message: data.error || data.responsePreview || `接口返回状态 ${data.httpStatus ?? resp.status}`,
      };
    }

    return {
      status: 'success',
      httpStatus: data.httpStatus ?? 200,
      latencyMs: data.latencyMs ?? 0,
      message: data.responsePreview || '已触发 RGB 流水灯自检',
    };
  }

  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const reqHeaders: Record<string, string> = { ...parsedHeaders };
    if (
      config.method !== 'GET' &&
      !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')
    ) {
      reqHeaders['Content-Type'] = 'application/json';
    }

    const resp = await fetch(finalUrl, {
      method: config.method,
      headers: reqHeaders,
      body: config.method === 'GET' ? undefined : payload,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - startedAt);
    const preview = (await resp.text()).slice(0, 200);
    if (!resp.ok) {
      return {
        status: 'error',
        httpStatus: resp.status,
        latencyMs,
        message: preview || `ESP32 返回 HTTP ${resp.status}`,
      };
    }
    return {
      status: 'success',
      httpStatus: resp.status,
      latencyMs,
      message: preview || `HTTP ${resp.status} OK`,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof TypeError) {
      try {
        const opaqueStart = performance.now();
        await fetch(finalUrl, {
          method: config.method === 'PUT' ? 'POST' : config.method,
          mode: 'no-cors',
          headers: config.method === 'GET' ? undefined : { 'Content-Type': 'text/plain' },
          body: config.method === 'GET' ? undefined : payload,
        });
        return {
          status: 'sent_opaque',
          httpStatus: 0,
          latencyMs: Math.round(performance.now() - opaqueStart),
          message: '流水灯自检信号已以兼容模式发往 ESP32，请观察灯带变化。',
        };
      } catch {
        return {
          status: 'error',
          httpStatus: 0,
          latencyMs: Math.round(performance.now() - startedAt),
          message: '无法连接局域网 ESP32，请确认设备在线且与当前终端处于同一 Wi-Fi 下。',
        };
      }
    }
    return {
      status: 'error',
      httpStatus: 0,
      latencyMs: Math.round(performance.now() - startedAt),
      message:
        err instanceof Error && err.name === 'AbortError'
          ? '请求 ESP32 流水灯接口超时（5秒）'
          : err instanceof Error
            ? err.message
            : '局域网直连失败',
    };
  }
}

/**
 * 兼容旧版固件（无 /api/test 接口时）：通过常规 /api/led 依次点亮测试货位并循环 R/G/B 三色
 */
export async function runEsp32FallbackChase(
  config: Esp32Config,
  bins: string[],
  options?: { signal?: AbortSignal; stepMs?: number }
): Promise<DispatchResult> {
  const uniqueBins = Array.from(new Set(bins.filter((b) => b.trim().length > 0))).slice(0, 12);
  const targetBins =
    uniqueBins.length >= 3
      ? uniqueBins
      : Array.from({ length: 12 }, (_, idx) => `A${String(idx + 1).padStart(4, '0')}`);

  const colors = ['#EF4444', '#10B981', '#3B82F6'];
  const stepMs = options?.stepMs ?? 200;
  const signal = options?.signal;
  const startedAt = performance.now();

  let prevBin: string | null = null;
  let lastResult: DispatchResult = {
    status: 'error',
    httpStatus: 0,
    latencyMs: 0,
    message: '未执行流水灯测试',
  };

  for (let i = 0; i < targetBins.length; i++) {
    if (signal?.aborted) break;
    const binCode = targetBins[i];
    const colorHex = colors[i % colors.length];

    if (prevBin) {
      await dispatchEsp32Locator(config, {
        binCode: prevBin,
        mode: 'off',
        colorHex: '#000000',
        duration: 0,
        type: '自检',
        packageName: '-',
        value: 'RGB',
        tolerance: '-',
        partNumber: 'TEST-CHASE',
        quantity: 0,
      }).catch(() => {});
    }

    lastResult = await dispatchEsp32Locator(config, {
      binCode,
      mode: 'on',
      colorHex,
      duration: 2,
      type: '自检',
      packageName: '-',
      value: 'RGB',
      tolerance: '-',
      partNumber: 'TEST-CHASE',
      quantity: 0,
    });

    if (lastResult.status === 'error') {
      return lastResult;
    }
    prevBin = binCode;
    if (!(await waitAbortable(stepMs, signal))) break;
  }

  if (prevBin) {
    await dispatchEsp32Locator(config, {
      binCode: prevBin,
      mode: 'off',
      colorHex: '#000000',
      duration: 0,
      type: '自检',
      packageName: '-',
      value: 'RGB',
      tolerance: '-',
      partNumber: 'TEST-CHASE',
      quantity: 0,
    }).catch(() => {});
  }

  return {
    status: lastResult.status === 'sent_opaque' ? 'sent_opaque' : 'success',
    httpStatus: lastResult.httpStatus || 200,
    latencyMs: Math.round(performance.now() - startedAt),
    message: signal?.aborted
      ? '已停止兼容流水灯测试'
      : `已完成 ${targetBins.length} 位 R/G/B 兼容流水灯（升级固件至 v1.1.0 可跑全 1000 灯硬件流水灯）`,
  };
}
