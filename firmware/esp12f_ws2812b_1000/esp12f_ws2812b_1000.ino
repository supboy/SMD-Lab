/**
 * SMD Lab Inventory — ESP-12F (ESP8266) 1000x WS2812B 元件盒控制器固件
 *
 * 兼容上位机：SMD Lab Web / NAS / Android APK (v1.0+)
 * 默认接口：http://<设备IP>/api/led  (同时支持 POST / PUT / GET，含 CORS 跨域头)
 * 在线 OTA：
 *   1) 网页端 OTA：浏览器打开 http://<设备IP>/update 上传编译后的 .bin 固件
 *   2) ArduinoOTA：Arduino IDE / PlatformIO 选择网络端口 "smd-lab-esp12f" 无线烧录
 *
 * 依赖库（请在 Arduino IDE 库管理器安装）：
 *   1. NeoPixelBus by Makuna (>= 2.7.0)  —— 使用硬件 DMA 驱动，避免 1000 颗灯珠刷新阻塞 Wi-Fi
 *   2. ArduinoJson by Benoit Blanchon (>= 7.0.0)
 *
 * Arduino IDE 开发板设置建议：
 *   - 开发板：NodeMCU 1.0 (ESP-12E Module) 或 Generic ESP8266 Module
 *   - CPU Frequency：160 MHz（推荐，1000 灯刷新与网页响应更流畅）
 *   - Flash Size：4MB (FS:2MB OTA:~1019KB) —— 必须留足 OTA 双分区空间
 *
 * 硬件接线（重要）：
 *   - WS2812B DIN 数据线  --->  GPIO2 (D4)  [默认启用 UART1 硬件驱动，不阻塞 Wi-Fi；注意上电瞬间勿将 GPIO2 强下拉接地]
 *   - WS2812B VCC (5V)    --->  独立 5V 大电流电源正极（1000 颗切勿从 ESP-12F 3.3V/USB 取电，需多点补电）
 *   - WS2812B GND         --->  5V 电源负极 与 ESP-12F GND 共地
 *   - 建议在 DIN 串入 330Ω 电阻，并用 3.3V->5V 电平转换（如 74AHCT125）提升长灯带信号稳定性
 */

#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266mDNS.h>
#include <ESP8266HTTPUpdateServer.h>
#include <ArduinoOTA.h>
#include <ArduinoJson.h>
#include <NeoPixelBus.h>

// ===================== 用户配置区 =====================
#define FW_VERSION        "1.1.1"

// 1. Wi-Fi 无线网络配置
const char* WIFI_SSID     = "PDCN";
const char* WIFI_PASS     = "zw976431258";

// 2. 设备 mDNS 域名与 OTA 安全认证
const char* HOSTNAME      = "smd-lab-esp12f";     // 局域网可访问 http://smd-lab-esp12f.local
const char* OTA_USER      = "admin";              // 网页 /update 登录用户名
const char* OTA_PASS      = "smdlab123";          // 网页 /update 与 ArduinoOTA 密码

// 3. WS2812B 灯珠数量与安全限流
constexpr uint16_t LED_COUNT      = 1000;         // 总灯珠数量（对应 A0001 ~ A1000）
constexpr uint8_t  MAX_BRIGHTNESS = 128;          // 全局亮度上限 (0~255)，128 约 50% 功耗更安全
constexpr uint16_t MAX_LIT_LEDS   = 80;           // 同时亮灯数量软上限，防止电源过载（0 表示不限制）
constexpr bool     STARTUP_CHASE_ENABLED = true;  // 开机启动后是否自动跑一遍三色流水灯自检

// 4. 默认启用 GPIO2 (D4 / UART1 硬件驱动)；若改接 GPIO3 (RX / I2S DMA) 可注释下一行
#define USE_UART1_GPIO2
// ======================================================

#ifdef USE_UART1_GPIO2
  // 固定使用 GPIO2 (NodeMCU D4)
  NeoPixelBus<NeoGrbFeature, NeoEsp8266Uart1800KbpsMethod> strip(LED_COUNT);
  const char* LED_PIN_DESC = "GPIO2 (D4 / UART1)";
#else
  // 默认：固定使用 GPIO3 (NodeMCU RX / RXD0) I2S DMA，彻底不关闭系统中断
  NeoPixelBus<NeoGrbFeature, NeoEsp8266Dma800KbpsMethod> strip(LED_COUNT);
  const char* LED_PIN_DESC = "GPIO3 (RX / I2S DMA)";
#endif

ESP8266WebServer server(80);
ESP8266HTTPUpdateServer httpUpdater;

// 每个货位的自动熄灭时间戳（0 表示不自动定时熄灭，需上位机发送 mode=off 关闭）
unsigned long ledOffAtMs[LED_COUNT];
bool ledActive[LED_COUNT];
bool ledDirty = false;
unsigned long lastShowMs = 0;
unsigned long lastWifiCheckMs = 0;

// 非阻塞三色流水灯自检状态机（红/绿/蓝各 6 颗灯珠同时扫过全部 1000 灯，仅 18 颗同时亮起，低功耗不阻塞 Wi-Fi/OTA）
bool chaseActive = false;
int chaseHead = 0;
int chaseEndIdx = LED_COUNT - 1;
int chaseStep = 5;
unsigned long lastChaseMs = 0;
constexpr uint16_t CHASE_FRAME_INTERVAL_MS = 35;
constexpr int CHASE_SEG_LEN = 6;

// -------------------- 工具函数 --------------------

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
}

uint8_t scaleChannel(int raw) {
  int clamped = constrain(raw, 0, 255);
  return static_cast<uint8_t>((static_cast<uint16_t>(clamped) * MAX_BRIGHTNESS) / 255);
}

bool parseHexColor(const String& hex, int& r, int& g, int& b) {
  String s = hex;
  s.trim();
  if (s.startsWith("#")) s.remove(0, 1);
  if (s.length() != 6) return false;
  long val = strtol(s.c_str(), nullptr, 16);
  r = (val >> 16) & 0xFF;
  g = (val >> 8) & 0xFF;
  b = val & 0xFF;
  return true;
}

/**
 * 将库位编号映射为灯珠索引 (0 ~ LED_COUNT - 1)
 * 默认规则：提取末尾连续数字并减 1
 *   - "A0001" -> 0
 *   - "A0012" -> 11
 *   - "A1000" -> 999
 *   - "A-05"  -> 4
 *
 * 若你按多柜分区（如 A0001~A0250 为 0~249，B0001~B0250 为 250~499），可按下方注释扩展前缀偏移。
 */
int mapBinCodeToLedIndex(const String& rawBin) {
  String s = rawBin;
  s.trim();
  s.toUpperCase();
  if (s.length() == 0) return -1;

  // 提取末尾连续数字
  int endIdx = s.length() - 1;
  while (endIdx >= 0 && !isDigit(s[endIdx])) {
    endIdx--;
  }
  if (endIdx < 0) return -1;

  int startIdx = endIdx;
  while (startIdx > 0 && isDigit(s[startIdx - 1])) {
    startIdx--;
  }

  long num = s.substring(startIdx, endIdx + 1).toInt();
  if (num <= 0) return -1;

  // 可选：多字母分区偏移示例（如每组 250 个库位：A=0, B=250, C=500, D=750）
  // char prefix = s[0];
  // if (prefix >= 'A' && prefix <= 'D') {
  //   long idx = static_cast<long>(prefix - 'A') * 250L + (num - 1L);
  //   return (idx >= 0 && idx < LED_COUNT) ? static_cast<int>(idx) : -1;
  // }

  long idx = num - 1L;
  if (idx < 0 || idx >= LED_COUNT) return -1;
  return static_cast<int>(idx);
}

uint16_t countLitLeds() {
  uint16_t count = 0;
  for (uint16_t i = 0; i < LED_COUNT; i++) {
    if (ledActive[i]) count++;
  }
  return count;
}

void clearAllLeds() {
  for (uint16_t i = 0; i < LED_COUNT; i++) {
    ledActive[i] = false;
    ledOffAtMs[i] = 0;
  }
  strip.ClearTo(RgbColor(0, 0, 0));
  ledDirty = true;
}

void setBinLed(int idx, bool turnOn, uint8_t r, uint8_t g, uint8_t b, unsigned long durationSec) {
  if (idx < 0 || idx >= LED_COUNT) return;

  if (!turnOn) {
    ledActive[idx] = false;
    ledOffAtMs[idx] = 0;
    strip.SetPixelColor(static_cast<uint16_t>(idx), RgbColor(0, 0, 0));
    ledDirty = true;
    return;
  }

  // 安全限流：若同时亮灯数量达到上限，先关闭最早过期的灯或拒绝新增
  if (MAX_LIT_LEDS > 0 && !ledActive[idx] && countLitLeds() >= MAX_LIT_LEDS) {
    for (uint16_t i = 0; i < LED_COUNT; i++) {
      if (ledActive[i]) {
        ledActive[i] = false;
        ledOffAtMs[i] = 0;
        strip.SetPixelColor(i, RgbColor(0, 0, 0));
        break;
      }
    }
  }

  ledActive[idx] = true;
  ledOffAtMs[idx] = (durationSec > 0) ? (millis() + durationSec * 1000UL) : 0;
  strip.SetPixelColor(static_cast<uint16_t>(idx), RgbColor(scaleChannel(r), scaleChannel(g), scaleChannel(b)));
  ledDirty = true;
}

void stopChaseTest(bool clearStrip = true) {
  if (!chaseActive) return;
  chaseActive = false;
  if (clearStrip) {
    clearAllLeds();
  }
}

void startChaseTest(int count, int step) {
  clearAllLeds();
  int clampedCount = constrain(count, 1, static_cast<int>(LED_COUNT));
  chaseEndIdx = clampedCount - 1;
  chaseStep = constrain(step, 1, 20);
  chaseHead = 0;
  chaseActive = true;
  lastChaseMs = 0;
  Serial.printf("[TEST] Start RGB chase: count=%d step=%d\n", clampedCount, chaseStep);
}

void updateChaseTest(unsigned long now) {
  if (!chaseActive) return;
  if (!strip.CanShow() || (now - lastChaseMs < CHASE_FRAME_INTERVAL_MS)) return;
  lastChaseMs = now;

  // 清除上一帧尾迹（全清缓冲区耗时极短，DMA 在下方统一发送）
  strip.ClearTo(RgbColor(0, 0, 0));

  int totalTail = CHASE_SEG_LEN * 3;
  uint8_t hi = scaleChannel(255);
  for (int offset = 0; offset < totalTail; offset++) {
    int idx = chaseHead - offset;
    if (idx < 0 || idx > chaseEndIdx) continue;
    if (offset < CHASE_SEG_LEN) {
      strip.SetPixelColor(static_cast<uint16_t>(idx), RgbColor(hi, 0, 0));   // 红
    } else if (offset < CHASE_SEG_LEN * 2) {
      strip.SetPixelColor(static_cast<uint16_t>(idx), RgbColor(0, hi, 0));   // 绿
    } else {
      strip.SetPixelColor(static_cast<uint16_t>(idx), RgbColor(0, 0, hi));   // 蓝
    }
  }

  strip.Show();
  lastShowMs = now;
  chaseHead += chaseStep;

  if (chaseHead - totalTail > chaseEndIdx) {
    chaseActive = false;
    strip.ClearTo(RgbColor(0, 0, 0));
    strip.Show();
    ledDirty = false;
    Serial.println("[TEST] RGB chase completed");
  }
}

void startupSelfTest() {
  strip.ClearTo(RgbColor(0, 0, 0));
  strip.Show();

  if (STARTUP_CHASE_ENABLED) {
    // 开机自动跑一遍三色（红/绿/蓝）流水灯自检（约 7 秒，覆盖全部 1000 颗灯珠）
    Serial.println("[BOOT] Running startup RGB chase self-test...");
    startChaseTest(LED_COUNT, chaseStep);
    while (chaseActive) {
      updateChaseTest(millis());
      yield();
      delay(2);
    }
    Serial.println("[BOOT] Startup RGB chase self-test done");
  } else {
    // 快速首尾闪绿指示
    strip.SetPixelColor(0, RgbColor(0, scaleChannel(180), scaleChannel(140)));
    strip.SetPixelColor(LED_COUNT - 1, RgbColor(0, scaleChannel(180), scaleChannel(140)));
    strip.Show();
    delay(350);
    strip.ClearTo(RgbColor(0, 0, 0));
    strip.Show();
  }
}

// -------------------- HTTP 接口处理 --------------------

void handleRoot() {
  sendCorsHeaders();
  String html;
  html.reserve(1600);
  html += F("<!DOCTYPE html><html lang='zh-CN'><head><meta charset='utf-8'>");
  html += F("<meta name='viewport' content='width=device-width,initial-scale=1'>");
  html += F("<title>SMD Lab ESP-12F 亮灯控制器</title>");
  html += F("<style>body{font-family:system-ui,sans-serif;background:#0b1117;color:#e2e8f0;padding:24px;max-width:640px;margin:0 auto}");
  html += F(".card{background:#141d29;border:1px solid #233044;border-radius:12px;padding:18px;margin-bottom:16px}");
  html += F("button,a.btn{display:inline-block;background:#0f766e;color:#fff;border:none;border-radius:8px;padding:8px 14px;text-decoration:none;cursor:pointer;margin-right:8px;margin-top:8px;font-size:13px}");
  html += F("button.danger{background:#be123c}code{background:#0b1117;padding:2px 6px;border-radius:4px}</style></head><body>");
  html += F("<h2>SMD Lab ESP-12F WS2812B 控制器</h2><div class='card'>");
  html += "<div>固件版本: <code>v" FW_VERSION "</code></div>";
  html += "<div>设备地址: <code>http://" + WiFi.localIP().toString() + "</code> (<code>http://" + String(HOSTNAME) + ".local</code>)</div>";
  html += "<div>信号引脚: <code>" + String(LED_PIN_DESC) + "</code> | 总灯数: <code>" + String(LED_COUNT) + "</code></div>";
  html += "<div>当前点亮: <code>" + String(countLitLeds()) + "</code> | 剩余内存: <code>" + String(ESP.getFreeHeap()) + " B</code></div>";
  html += "<div>信号强度: <code>" + String(WiFi.RSSI()) + " dBm</code></div>";
  html += F("</div><div class='card'><div><b>调试与在线升级：</b></div>");
  html += F("<button onclick=\"fetch('/api/led?bin=A0001&mode=on&r=20&g=184&b=166&duration=5')\">测试点亮 A0001 (5秒)</button>");
  html += F("<button onclick=\"fetch('/api/test?action=start',{method:'POST'})\">RGB 流水灯自检</button>");
  html += F("<button class='danger' onclick=\"fetch('/api/clear',{method:'POST'})\">全部熄灭</button>");
  html += F("<a class='btn' href='/update'>Web 在线 OTA 升级 (.bin)</a>");
  html += F("</div></body></html>");
  server.send(200, "text/html; charset=utf-8", html);
}

void handleLedControl() {
  sendCorsHeaders();
  if (server.method() == HTTP_OPTIONS) {
    server.send(204);
    return;
  }

  String bin = "";
  String mode = "on";
  int r = 20, g = 184, b = 166;
  unsigned long duration = 0;

  if (server.method() == HTTP_GET) {
    bin = server.arg("bin");
    if (bin.length() == 0) bin = server.arg("binCode");
    if (server.hasArg("mode")) mode = server.arg("mode");
    if (server.hasArg("color")) parseHexColor(server.arg("color"), r, g, b);
    if (server.hasArg("r")) r = server.arg("r").toInt();
    if (server.hasArg("g")) g = server.arg("g").toInt();
    if (server.hasArg("b")) b = server.arg("b").toInt();
    if (server.hasArg("duration")) duration = static_cast<unsigned long>(max(0L, server.arg("duration").toInt()));
  } else {
    String body = server.arg("plain");
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, body);
    if (err) {
      server.send(400, "application/json", "{\"ok\":false,\"error\":\"Invalid JSON body\"}");
      return;
    }

    if (doc["bin"].is<const char*>()) bin = doc["bin"].as<const char*>();
    else if (doc["binCode"].is<const char*>()) bin = doc["binCode"].as<const char*>();

    if (doc["mode"].is<const char*>()) mode = doc["mode"].as<const char*>();
    if (doc["color"].is<const char*>()) parseHexColor(String(doc["color"].as<const char*>()), r, g, b);
    if (!doc["r"].isNull()) r = doc["r"].as<int>();
    if (!doc["g"].isNull()) g = doc["g"].as<int>();
    if (!doc["b"].isNull()) b = doc["b"].as<int>();
    if (!doc["duration"].isNull()) duration = doc["duration"].as<unsigned long>();
  }

  mode.toLowerCase();
  bin.trim();

  // 支持通过 /api/led?mode=chase 触发流水灯自检
  if (mode == "chase" || mode == "test" || mode == "rainbow") {
    startChaseTest(LED_COUNT, chaseStep);
    server.send(200, "application/json", "{\"ok\":true,\"chaseActive\":true,\"leds\":" + String(LED_COUNT) + "}");
    return;
  }

  // 收到常规亮灭指令时自动退出流水灯自检
  stopChaseTest(true);

  // 支持 bin=ALL 一键全灭
  String binUpper = bin;
  binUpper.toUpperCase();
  if (binUpper == "ALL" && mode == "off") {
    clearAllLeds();
    server.send(200, "application/json", "{\"ok\":true,\"clearedAll\":true}");
    return;
  }

  int ledIdx = mapBinCodeToLedIndex(bin);
  if (ledIdx < 0) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Invalid binCode (expected A0001..A1000)\"}");
    return;
  }

  bool turnOn = (mode != "off");
  setBinLed(ledIdx, turnOn, static_cast<uint8_t>(constrain(r, 0, 255)), static_cast<uint8_t>(constrain(g, 0, 255)), static_cast<uint8_t>(constrain(b, 0, 255)), duration);

  Serial.printf("[LED] bin=%s -> idx=%d mode=%s rgb=(%d,%d,%d) dur=%lus\n",
                bin.c_str(), ledIdx, mode.c_str(), r, g, b, duration);

  String resp = "{\"ok\":true,\"bin\":\"" + bin + "\",\"ledIndex\":" + String(ledIdx) +
                ",\"mode\":\"" + mode + "\",\"litCount\":" + String(countLitLeds()) + "}";
  server.send(200, "application/json", resp);
}

void handleLedTest() {
  sendCorsHeaders();
  if (server.method() == HTTP_OPTIONS) {
    server.send(204);
    return;
  }

  String action = "start";
  int count = static_cast<int>(LED_COUNT);
  int step = 5;

  if (server.method() == HTTP_GET) {
    if (server.hasArg("action")) action = server.arg("action");
    if (server.hasArg("count")) count = server.arg("count").toInt();
    if (server.hasArg("step")) step = server.arg("step").toInt();
  } else {
    String body = server.arg("plain");
    if (body.length() > 0) {
      JsonDocument doc;
      if (!deserializeJson(doc, body)) {
        if (doc["action"].is<const char*>()) action = doc["action"].as<const char*>();
        if (!doc["count"].isNull()) count = doc["count"].as<int>();
        if (!doc["step"].isNull()) step = doc["step"].as<int>();
      }
    }
  }

  action.toLowerCase();
  if (action == "stop" || action == "off") {
    stopChaseTest(true);
    clearAllLeds();
    Serial.println("[TEST] RGB chase stopped");
    server.send(200, "application/json", "{\"ok\":true,\"chaseActive\":false}");
    return;
  }

  startChaseTest(count, step);
  String resp = "{\"ok\":true,\"chaseActive\":true,\"count\":" + String(chaseEndIdx + 1) +
                ",\"step\":" + String(chaseStep) + "}";
  server.send(200, "application/json", resp);
}

void handleClearAll() {
  sendCorsHeaders();
  if (server.method() == HTTP_OPTIONS) {
    server.send(204);
    return;
  }
  stopChaseTest(false);
  clearAllLeds();
  Serial.println("[LED] Clear all");
  server.send(200, "application/json", "{\"ok\":true,\"litCount\":0}");
}

void handleHealth() {
  sendCorsHeaders();
  String resp = "{\"ok\":true,\"chip\":\"ESP-12F\",\"fw\":\"" FW_VERSION "\",\"leds\":" +
                String(LED_COUNT) + ",\"litCount\":" + String(countLitLeds()) +
                ",\"chaseActive\":" + String(chaseActive ? "true" : "false") +
                ",\"freeHeap\":" + String(ESP.getFreeHeap()) +
                ",\"rssi\":" + String(WiFi.RSSI()) + "}";
  server.send(200, "application/json", resp);
}

// -------------------- OTA 初始化 --------------------

void setupOta() {
  // 1) Web 浏览器 OTA: http://<IP>/update
  httpUpdater.setup(&server, "/update", OTA_USER, OTA_PASS);

  // 2) ArduinoOTA (IDE / espota.py 无线调试烧录)
  ArduinoOTA.setHostname(HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASS);

  ArduinoOTA.onStart([]() {
    stopChaseTest(false);
    clearAllLeds();
    strip.SetPixelColor(0, RgbColor(0, 0, 40));
    strip.Show();
    Serial.println("[OTA] Start updating...");
  });

  ArduinoOTA.onEnd([]() {
    strip.SetPixelColor(0, RgbColor(0, 60, 0));
    strip.Show();
    Serial.println("\n[OTA] Update complete, rebooting...");
  });

  ArduinoOTA.onProgress([](unsigned int progress, unsigned int total) {
    static unsigned int lastPct = 999;
    unsigned int pct = (total > 0) ? (progress * 100U) / total : 0;
    if (pct != lastPct && (pct % 10 == 0 || pct == 100)) {
      lastPct = pct;
      Serial.printf("[OTA] Progress: %u%%\n", pct);
      // 0 号灯珠随升级进度由蓝变青绿
      strip.SetPixelColor(0, RgbColor(0, static_cast<uint8_t>(pct / 2), 40));
      if (strip.CanShow()) strip.Show();
    }
  });

  ArduinoOTA.onError([](ota_error_t error) {
    strip.SetPixelColor(0, RgbColor(80, 0, 0));
    strip.Show();
    Serial.printf("[OTA] Error[%u]\n", error);
  });

  ArduinoOTA.begin();
}

// -------------------- 启动与主循环 --------------------

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.hostname(HOSTNAME);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  Serial.printf("Connecting to WiFi: %s", WIFI_SSID);
  unsigned long startMs = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startMs < 20000) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("WiFi connected! IP: %s\n", WiFi.localIP().toString().c_str());
    if (MDNS.begin(HOSTNAME)) {
      MDNS.addService("http", "tcp", 80);
      Serial.printf("mDNS ready: http://%s.local\n", HOSTNAME);
    }
  } else {
    Serial.println("WiFi connect timeout, will keep retrying in loop...");
  }
}

void setup() {
  // 注意：若使用 GPIO3 (RX) 驱动 DMA WS2812B，串口只启用 TX (GPIO1) 用于打印调试日志，避免冲突
#ifdef USE_UART1_GPIO2
  Serial.begin(115200);
#else
  Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);
#endif
  delay(100);
  Serial.println("\n=== SMD Lab ESP-12F RGB Locator Booting ===");

  for (uint16_t i = 0; i < LED_COUNT; i++) {
    ledActive[i] = false;
    ledOffAtMs[i] = 0;
  }

  strip.Begin();
  startupSelfTest();

  connectWifi();

  server.on("/", HTTP_GET, handleRoot);
  server.on("/api/health", HTTP_GET, handleHealth);
  server.on("/api/led", HTTP_ANY, handleLedControl);
  server.on("/api/test", HTTP_ANY, handleLedTest);
  server.on("/api/clear", HTTP_ANY, handleClearAll);
  server.onNotFound([]() {
    sendCorsHeaders();
    if (server.method() == HTTP_OPTIONS) {
      server.send(204);
      return;
    }
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"Not Found\"}");
  });

  setupOta();
  server.begin();
  Serial.printf("HTTP Server ready on port 80 (%s)\n", LED_PIN_DESC);
  Serial.printf("Web OTA page: http://%s/update\n", WiFi.localIP().toString().c_str());
}

void loop() {
  server.handleClient();
  ArduinoOTA.handle();
  MDNS.update();

  unsigned long now = millis();

  // 流水灯自检非阻塞刷新（优先于常规单灯刷新）
  if (chaseActive) {
    updateChaseTest(now);
  } else {
    // 检查自动熄灭定时器（millis 溢出安全差值判断）
    for (uint16_t i = 0; i < LED_COUNT; i++) {
      if (ledActive[i] && ledOffAtMs[i] != 0 && static_cast<long>(now - ledOffAtMs[i]) >= 0) {
        ledActive[i] = false;
        ledOffAtMs[i] = 0;
        strip.SetPixelColor(i, RgbColor(0, 0, 0));
        ledDirty = true;
      }
    }

    // 非阻塞刷新灯带（1000 颗 WS2812B UART1 耗时约 30ms）
    if (ledDirty && strip.CanShow() && (now - lastShowMs >= 15)) {
      strip.Show();
      ledDirty = false;
      lastShowMs = now;
    }
  }

  // 断网兜底重连监控
  if (now - lastWifiCheckMs >= 10000) {
    lastWifiCheckMs = now;
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[WiFi] Disconnected, reconnecting...");
      WiFi.reconnect();
    }
  }
}
