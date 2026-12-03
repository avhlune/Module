/*
 * NodeSeek Cookie 捕获 + 每日签到（Surge 版）
 * 原作：Curtinp118 / Nullwhy
 * 来源：https://github.com/Nullwhy/Egern
 * Surge 适配：yiyu12138
 *
 * 通知策略（2026-12 改）：
 *   - Cookie 只在「登录态真的变了」时提示一次，之后浏览页面全静默
 *   - 每日签到成功静默，只有失败（风控 / 500 / 网络 / 缺 Cookie）才推送
 *   - 失败后的第一次成功会补一条「已恢复」，之后继续静默
 *   - 想每天都看成功通知：cron 的 argument 里加 notify_ok=true
 */

const SCRIPT_NAME = "NodeSeek🎉";
const STORE_KEY = "nodeseek_headers";
const FP_KEY = "nodeseek_fingerprint";
const FAIL_KEY = "nodeseek_failed";
const ATTEND_BASE = "https://www.nodeseek.com/api/attendance";

const DEFAULT_HEADERS = {
  Connection: "keep-alive",
  "Accept-Encoding": "gzip, deflate, br",
  Priority: "u=3, i",
  "Content-Type": "text/plain;charset=UTF-8",
  Origin: "https://www.nodeseek.com",
  "refract-sign": "",
  "User-Agent": "Mozilla/5.0",
  "refract-key": "",
  "Sec-Fetch-Mode": "cors",
  Cookie: "",
  Host: "www.nodeseek.com",
  Referer: "https://www.nodeseek.com/",
  "Accept-Language": "zh-CN,zh-Hans;q=0.9",
  Accept: "*/*"
};

const HEADER_KEYS = Object.keys(DEFAULT_HEADERS);

function log(message) {
  console.log(`[${SCRIPT_NAME}] ${message}`);
}

function notify(subtitle, body) {
  log(`${subtitle}: ${body}`);
  $notification.post(SCRIPT_NAME, subtitle, body);
}

function arguments_() {
  const result = {};
  const raw = typeof $argument === "string" ? $argument : "";
  raw.split("&").forEach((item) => {
    const index = item.indexOf("=");
    if (index < 0) return;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    if (key) result[key] = value;
  });
  return result;
}

function isTrue(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

function headerValue(headers, key) {
  return headers[key] || headers[key.toLowerCase()] || headers[key.toUpperCase()] || "";
}

function pickHeaders(headers) {
  const saved = {};
  HEADER_KEYS.forEach((key) => {
    const value = headerValue(headers || {}, key);
    if (value) saved[key] = value;
  });
  return saved;
}

function buildAttendHeaders(saved) {
  const headers = {};
  HEADER_KEYS.forEach((key) => {
    headers[key] = (saved && saved[key]) || DEFAULT_HEADERS[key];
  });
  return headers;
}

// 只比对「登录态」相关的字段。refract-sign / refract-key 每次请求都在变，
// 拿它们做指纹会导致每个页面都判成「Cookie 成功」。
function fingerprintOf(saved) {
  return [saved.Cookie || "", saved["User-Agent"] || "", saved["refract-key"] || ""].join("|");
}

function captureHeaders() {
  const args = arguments_();
  if (args.capture != null && !isTrue(args.capture)) {
    $done({});
    return;
  }

  const saved = pickHeaders($request.headers || {});
  if (!saved.Cookie) {
    log("没有 Cookie（未登录页面），跳过保存");
    $done({});
    return;
  }

  const raw = JSON.stringify(saved);
  if ($persistentStore.read(STORE_KEY) === raw) {
    log("请求头完全一致，无需保存");
    $done({});
    return;
  }

  const fingerprint = fingerprintOf(saved);
  const previous = $persistentStore.read(FP_KEY) || "";

  if (!$persistentStore.write(raw, STORE_KEY)) {
    notify("Cookie 保存失败", "写入持久化存储失败，签到可能会失败");
    $done({});
    return;
  }

  if (fingerprint === previous) {
    log("仅签名类字段变化，已静默更新请求头");
    $done({});
    return;
  }

  $persistentStore.write(fingerprint, FP_KEY);
  $persistentStore.write("", FAIL_KEY);
  notify(
    "Cookie 已更新",
    previous ? "登录态发生变化，已重新保存请求头" : "已保存登录状态，之后不再重复提示"
  );
  $done({});
}

function checkIn() {
  const args = arguments_();
  const fixed = isTrue(args.fixed);
  const notifyOk = isTrue(args.notify_ok);
  const url = `${ATTEND_BASE}?random=${fixed ? "false" : "true"}`;
  const raw = $persistentStore.read(STORE_KEY);

  if (!raw) {
    notify("缺少 Cookie", "请先打开 NodeSeek 个人页保存请求头");
    $done();
    return;
  }

  let saved;
  try {
    saved = JSON.parse(raw);
  } catch (error) {
    $persistentStore.write("", STORE_KEY);
    notify("数据异常", "存储的请求头已损坏，请重新打开 NodeSeek 个人页");
    $done();
    return;
  }

  log(`开始签到（${fixed ? "固定 5 鸡腿" : "随机鸡腿"}）`);
  $httpClient.post(
    {
      url,
      headers: buildAttendHeaders(saved),
      body: "",
      timeout: 10
    },
    (error, response, data) => {
      if (error) {
        $persistentStore.write("1", FAIL_KEY);
        notify("网络错误", String(error));
        $done();
        return;
      }

      const status = response.status || response.statusCode || 0;
      const text = typeof data === "string" ? data : response.body || "";
      let message = "";
      try {
        message = (JSON.parse(text) || {}).message || "";
      } catch (parseError) {}

      const mode = fixed ? "固定" : "随机";

      if (status >= 200 && status < 300) {
        const hadFailed = $persistentStore.read(FAIL_KEY) === "1";
        $persistentStore.write("", FAIL_KEY);
        if (hadFailed) {
          notify(`签到已恢复（${mode}）`, message || "签到完成");
        } else if (notifyOk) {
          notify(`签到成功（${mode}）`, message || "签到完成");
        } else {
          log(`签到成功（${mode}）：${message || "无返回信息"}`);
        }
        $done();
        return;
      }

      $persistentStore.write("1", FAIL_KEY);
      if (status === 403) {
        notify("被风控", "403，请稍后重试");
      } else if (status === 500) {
        notify("服务器错误", "500");
      } else if (status === 401 || status === 302) {
        notify("登录态失效", `HTTP ${status}，请打开 NodeSeek 重新保存 Cookie`);
      } else {
        notify("签到失败", `HTTP ${status}${message ? "：" + message : ""}`);
      }
      $done();
    }
  );
}

if (typeof $request !== "undefined" && $request && ($request.url || $request.headers)) {
  captureHeaders();
} else {
  checkIn();
}
