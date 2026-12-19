import { useEffect, useState, type FormEvent } from 'react';
import {
  Lightbulb,
  PowerOff,
  Save,
  CheckCircle2,
  AlertCircle,
  Send,
  Waves,
  Square,
} from 'lucide-react';
import {
  DEFAULT_OFF_TEMPLATE,
  DEFAULT_ON_TEMPLATE,
  ESP32_RGB_PRESETS,
  type DispatchLog,
  type DispatchMode,
  type Esp32Config,
  type HttpMethod,
} from '../types/inventory';
import { renderEsp32Template } from '../utils/esp32Dispatch';
import { FIELD_LIMITS } from '../utils/validation';
import { isStandaloneLocalMode, resolveStandaloneLocalMode } from '../lib/apiClient';

interface Esp32SettingsViewProps {
  config: Esp32Config;
  logs: DispatchLog[];
  chaseTesting?: boolean;
  onSaveConfig: (next: Omit<Esp32Config, 'updatedAt'>) => Promise<void>;
  onTestDispatch: (
    binCode: string,
    mode: 'on' | 'off',
    colorHex: string,
    draftConfig: Esp32Config
  ) => Promise<void>;
  onTestRgbChase?: (draftConfig?: Esp32Config) => Promise<void>;
}

const TEMPLATE_TOKENS = [
  '{{binCode}}',
  '{{r}}',
  '{{g}}',
  '{{b}}',
  '{{colorHex}}',
  '{{duration}}',
  '{{mode}}',
  '{{type}}',
  '{{package}}',
  '{{value}}',
];

const ESP32_SKETCH_EXAMPLE = `#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>
#include <FastLED.h>

WebServer server(80);

void handleLedControl() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  if (server.method() == HTTP_OPTIONS) { server.send(204); return; }

  StaticJsonDocument<256> doc;
  deserializeJson(doc, server.arg("plain"));
  const char* bin = doc["bin"];
  const char* mode = doc["mode"];
  int r = doc["r"]; int g = doc["g"]; int b = doc["b"];
  int duration = doc["duration"];

  // 根据 bin 映射 LED 索引并设置 CRGB(r, g, b) ...
  server.send(200, "application/json", "{\\"ok\\":true}");
}`;

export function Esp32SettingsView({
  config,
  logs,
  chaseTesting = false,
  onSaveConfig,
  onTestDispatch,
  onTestRgbChase,
}: Esp32SettingsViewProps) {
  const [standalone, setStandalone] = useState<boolean>(() => isStandaloneLocalMode());
  const [endpointUrl, setEndpointUrl] = useState(config.endpointUrl);
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>(
    isStandaloneLocalMode() ? 'direct' : config.dispatchMode
  );
  const [method, setMethod] = useState<HttpMethod>(config.method);
  const [customHeadersJson, setCustomHeadersJson] = useState(config.customHeadersJson);
  const [defaultColorHex, setDefaultColorHex] = useState(config.defaultColorHex);
  const [durationSec, setDurationSec] = useState(String(config.durationSec));
  const [onPayloadTemplate, setOnPayloadTemplate] = useState(config.onPayloadTemplate);
  const [offPayloadTemplate, setOffPayloadTemplate] = useState(config.offPayloadTemplate);

  const [testBin, setTestBin] = useState('A-01-03');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void resolveStandaloneLocalMode().then((isLocal) => {
      setStandalone(isLocal);
      if (isLocal) {
        setDispatchMode('direct');
      }
    });
  }, []);

  useEffect(() => {
    setEndpointUrl(config.endpointUrl);
    setDispatchMode(standalone ? 'direct' : config.dispatchMode);
    setMethod(config.method);
    setCustomHeadersJson(config.customHeadersJson);
    setDefaultColorHex(config.defaultColorHex);
    setDurationSec(String(config.durationSec));
    setOnPayloadTemplate(config.onPayloadTemplate);
    setOffPayloadTemplate(config.offPayloadTemplate);
  }, [config, standalone]);

  const buildDraftConfig = (): Esp32Config => {
    const parsedDuration = Math.max(0, Math.min(3600, Math.round(Number(durationSec) || 0)));
    return {
      endpointUrl: endpointUrl.trim().slice(0, FIELD_LIMITS.endpointUrlMax),
      dispatchMode,
      method,
      customHeadersJson: customHeadersJson.trim().slice(0, FIELD_LIMITS.headersJsonMax),
      defaultColorHex: /^#[0-9a-fA-F]{6}$/.test(defaultColorHex)
        ? defaultColorHex
        : '#14B8A6',
      durationSec: parsedDuration,
      onPayloadTemplate: (onPayloadTemplate.trim() || DEFAULT_ON_TEMPLATE).slice(
        0,
        FIELD_LIMITS.payloadTemplateMax
      ),
      offPayloadTemplate: (offPayloadTemplate.trim() || DEFAULT_OFF_TEMPLATE).slice(
        0,
        FIELD_LIMITS.payloadTemplateMax
      ),
    };
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSaveNotice(null);

    const draft = buildDraftConfig();
    if (draft.endpointUrl && !/^https?:\/\/.+/i.test(draft.endpointUrl)) {
      setErrorMsg('接口地址必须以 http:// 或 https:// 开头。');
      return;
    }
    if (draft.customHeadersJson) {
      try {
        const parsed = JSON.parse(draft.customHeadersJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setErrorMsg('自定义请求头必须是有效的 JSON 对象格式，例如 {"X-API-Key":"123"}。');
          return;
        }
      } catch {
        setErrorMsg('自定义请求头 JSON 格式有误。');
        return;
      }
    }

    setSaving(true);
    try {
      await onSaveConfig(draft);
      setSaveNotice('ESP32 RGB 接口配置已保存至本地 SQLite 数据库。');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (mode: 'on' | 'off') => {
    setErrorMsg(null);
    setTesting(true);
    try {
      const draft = buildDraftConfig();
      await onTestDispatch(testBin.trim() || 'A-01-03', mode, draft.defaultColorHex, draft);
    } finally {
      setTesting(false);
    }
  };

  const previewRendered = renderEsp32Template(onPayloadTemplate, {
    binCode: testBin || 'A-01-03',
    mode: 'on',
    colorHex: defaultColorHex,
    duration: Math.max(0, Math.round(Number(durationSec) || 0)),
    type: '贴片电容',
    packageName: '0603',
    value: '100nF',
    tolerance: 'X7R',
    partNumber: 'CL10B104KB8NNNC',
    quantity: 120,
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <form
          onSubmit={handleSave}
          className="xl:col-span-2 bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-[#233044]">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                ESP32 RGB 指示灯接口配置
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                在库存列表中点击「亮灯」时，将自动按以下规则向 ESP32 传入货位号与 RGB 颜色
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 self-start transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '保存中...' : '保存配置'}</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {saveNotice && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveNotice}</span>
            </div>
          )}

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
              请求发送通道
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDispatchMode('direct')}
                className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  dispatchMode === 'direct'
                    ? 'bg-accent-soft border-accent text-slate-900 dark:text-slate-100'
                    : 'bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <div className="text-xs font-semibold text-accent">
                  局域网浏览器直连模式（推荐家庭 Wi-Fi）
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  由当前手机或电脑直接请求内网 ESP32（如 http://192.168.1.88/api/led），无需公网穿透。
                </p>
              </button>
              <button
                type="button"
                disabled={standalone}
                onClick={() => setDispatchMode('proxy')}
                className={`p-3.5 rounded-lg border text-left transition-colors ${
                  standalone
                    ? 'opacity-50 cursor-not-allowed bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-400'
                    : dispatchMode === 'proxy'
                      ? 'cursor-pointer bg-accent-soft border-accent text-slate-900 dark:text-slate-100'
                      : 'cursor-pointer bg-slate-50 dark:bg-[#0B1117] border-slate-200 dark:border-[#233044] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <div className="text-xs font-semibold text-accent">
                  {standalone
                    ? '服务端代理模式（仅 PC / NAS 网页端可用）'
                    : '服务端代理模式（公网域名 / 内网穿透）'}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {standalone
                    ? '手机单机版 APK 直接通过原生 HTTP 请求局域网 ESP32，无需代理。'
                    : '经应用服务端安全转发请求至外部公网 API 或 MQTT HTTP 网关，彻底解决跨域问题。'}
                </p>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-3 space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                ESP32 / 外部接口地址 (URL)
              </label>
              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="http://192.168.1.88/api/led 或 https://your-tunnel.example/led"
                maxLength={FIELD_LIMITS.endpointUrlMax}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">请求方法</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as HttpMethod)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
              >
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="GET">GET</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                默认 RGB 亮灯颜色
              </label>
              <div className="flex items-center gap-2 flex-wrap p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52]">
                {ESP32_RGB_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    onClick={() => setDefaultColorHex(preset.hex)}
                    style={{ backgroundColor: preset.hex }}
                    className={`w-6 h-6 rounded-full border cursor-pointer ${
                      defaultColorHex.toLowerCase() === preset.hex.toLowerCase()
                        ? 'border-slate-900 dark:border-white scale-110'
                        : 'border-slate-300 dark:border-slate-700 opacity-80 hover:opacity-100'
                    }`}
                  />
                ))}
                <input
                  type="color"
                  value={defaultColorHex}
                  onChange={(e) => setDefaultColorHex(e.target.value)}
                  className="w-7 h-7 rounded bg-transparent border border-slate-300 dark:border-[#2B3B52] cursor-pointer"
                />
                <span className="font-mono-tabular text-xs text-slate-700 dark:text-slate-300 ml-auto">
                  {defaultColorHex.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                自动亮灯持续时长（秒，0 表示常亮）
              </label>
              <input
                type="number"
                min={0}
                max={3600}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                亮灯请求报文模板（JSON）
              </label>
              <div className="flex flex-wrap gap-1">
                {TEMPLATE_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => setOnPayloadTemplate((prev) => `${prev}${tok}`)}
                    className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-[11px] font-mono-tabular text-accent hover:border-accent cursor-pointer"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={6}
              value={onPayloadTemplate}
              onChange={(e) => setOnPayloadTemplate(e.target.value)}
              maxLength={FIELD_LIMITS.payloadTemplateMax}
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[var(--accent-bg)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                熄灯请求报文模板（JSON）
              </label>
              <textarea
                rows={4}
                value={offPayloadTemplate}
                onChange={(e) => setOffPayloadTemplate(e.target.value)}
                maxLength={FIELD_LIMITS.payloadTemplateMax}
                className="w-full p-3 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                自定义请求头（可选 JSON）
              </label>
              <textarea
                rows={4}
                value={customHeadersJson}
                onChange={(e) => setCustomHeadersJson(e.target.value)}
                placeholder='{"X-Device-Token": "my-esp32-secret"}'
                maxLength={FIELD_LIMITS.headersJsonMax}
                className="w-full p-3 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-xs font-mono-tabular text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>
          </div>
        </form>

        <div className="space-y-6">
          <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              发送测试与报文预览
            </h3>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">测试货位号</label>
              <input
                type="text"
                value={testBin}
                onChange={(e) => setTestBin(e.target.value)}
                placeholder="如：A-01-03"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm font-mono-tabular text-accent focus:outline-none focus:border-[var(--accent-bg)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={testing}
                onClick={() => handleTest('on')}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg btn-accent text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>{testing ? '发送中...' : '测试亮灯'}</span>
              </button>
              <button
                type="button"
                disabled={testing}
                onClick={() => handleTest('off')}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-slate-100 dark:bg-[#1A2535] border border-slate-300 dark:border-[#2B3B52] text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-200 dark:hover:bg-[#233247] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <PowerOff className="w-3.5 h-3.5" />
                <span>测试熄灯</span>
              </button>
            </div>

            {onTestRgbChase && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => {
                    setErrorMsg(null);
                    void onTestRgbChase(chaseTesting ? undefined : buildDraftConfig());
                  }}
                  className={`w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                    chaseTesting
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20'
                      : 'bg-slate-50 dark:bg-[#0B1117] border-accent text-accent hover:bg-accent-soft'
                  }`}
                >
                  {chaseTesting ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>停止 RGB 流水灯自检</span>
                    </>
                  ) : (
                    <>
                      <Waves className="w-4 h-4" />
                      <span>检测 RGB 流水灯（红 / 绿 / 蓝）</span>
                    </>
                  )}
                </button>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  调用 <span className="font-mono-tabular">/api/test</span> 触发 1000 灯三色流水自检（旧版固件自动降级用 <span className="font-mono-tabular">/api/led</span> 跑前 12 位兼容流水灯）。
                </p>
              </div>
            )}

            <div className="space-y-1.5 pt-2">
              <div className="text-xs text-slate-500 dark:text-slate-400">实际发出的 JSON 预览</div>
              <pre className="p-3 rounded-lg bg-slate-900 dark:bg-[#0B1117] border border-slate-800 dark:border-[#233044] text-[11px] font-mono-tabular text-slate-200 dark:text-slate-300 overflow-x-auto leading-relaxed">
                {previewRendered}
              </pre>
            </div>
          </div>

          <details className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-5">
            <summary className="text-xs font-medium text-accent cursor-pointer select-none">
              查看 ESP32 Arduino HTTP 接收端代码示例
            </summary>
            <pre className="mt-3 p-3 rounded-lg bg-slate-900 dark:bg-[#0B1117] border border-slate-800 dark:border-[#233044] text-[11px] font-mono-tabular text-slate-200 dark:text-slate-300 overflow-x-auto leading-relaxed">
              {ESP32_SKETCH_EXAMPLE}
            </pre>
          </details>
        </div>
      </div>

      <div className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#233044] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-accent" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              最近 ESP32 接口呼叫记录
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            最近 {logs.length} 条
          </span>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            暂未触发过货位亮灯请求。在库存列表点击「亮灯」或上方「测试亮灯」后将在此显示回执状态。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 dark:bg-[#101722] border-b border-slate-200 dark:border-[#233044] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">时间</th>
                  <th className="px-4 py-2.5 font-medium">货位号</th>
                  <th className="px-4 py-2.5 font-medium">指令</th>
                  <th className="px-4 py-2.5 font-medium">通道</th>
                  <th className="px-4 py-2.5 font-medium">RGB</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 font-medium text-right">耗时</th>
                  <th className="px-4 py-2.5 font-medium">回执摘要</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#233044]">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-[#192434]">
                    <td className="px-4 py-2.5 font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.createdAt
                        ? new Date(log.createdAt).toLocaleTimeString('zh-CN')
                        : '刚刚'}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-accent font-semibold">
                      {log.binCode}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                      {log.actionMode === 'off' ? '熄灯' : '亮灯'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                      {log.dispatchMode === 'direct' ? '局域网直连' : '服务端代理'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-slate-700 dark:text-slate-300">
                        <span
                          className="w-3 h-3 rounded-sm border border-slate-300 dark:border-slate-700 inline-block"
                          style={{ backgroundColor: log.colorHex }}
                        />
                        {log.colorHex}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {log.status === 'success' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          成功 ({log.httpStatus})
                        </span>
                      ) : log.status === 'sent_opaque' ? (
                        <span className="text-accent">已发送 (兼容模式)</span>
                      ) : (
                        <span className="text-rose-600 dark:text-rose-400">失败</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                      {log.latencyMs} ms
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 max-w-[260px] truncate">
                      {log.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
