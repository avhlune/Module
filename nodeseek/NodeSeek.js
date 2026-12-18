/*
 * NodeSeek Cookie 捕获 + 每日签到（Surge 增强版）
 * 原作：Curtinp118 / Nullwhy
 * 来源：https://github.com/Nullwhy/Egern
 * 增强参考：zhiaon v1.0.2（https://github.com/zhiaon/Modules）的 Telegram 推送 / 手动 Cookie / 每日去重
 * Surge 本地化：avhlune
 *
 * 通知策略：
 *   - Cookie 首次保存提示一次；之后浏览页面（含 Cookie/签名轮换）全静默，只更新存储
 *   - 签到遇到登录态失效（401/302）后，重新抓到 Cookie 时补一条「登录态已恢复」
 *   - 每日签到成功静默，只有失败（风控 / 500 / 网络 / 缺 Cookie）才推送
 *   - 失败后的第一次成功会补一条「已恢复」，之后继续静默
 *   - 想每天都看成功通知：argument 里 notify_ok=true
 *
 * argument（& 分隔，旧写法 fixed=… / notify_ok=… / capture=… 继续有效）：
 *   capture=true|false     Cookie 抓取开关（抓取脚本用）
 *   fixed=true|false       true 固定鸡腿，false 随机鸡腿（默认随机）
 *   notify_ok=true|false   成功也通知
 *   dedupe=true|false      每日去重（默认 true）：同一账号北京时间当天已签到成功则不再发请求
 *   tg_token=<token>       Telegram Bot Token，- 或留空表示不推送
 *   tg_chat=<chat_id>      Telegram Chat ID，- 或留空表示不推送
 *   cookie=<完整 Cookie>   手动 Cookie，- 或留空用自动抓取值；必须放在最后（值里可含 & = ;）
 *
 * 存储键：沿用 nodeseek_headers / nodeseek_fingerprint / nodeseek_failed（不影响已有登录态）；
 *         新增 nodeseek_ext_daily（每日去重记录）。
 */

const SCRIPT_NAME = "NodeSeek🎉";
const STORE_KEY = "nodeseek_headers";
const FP_KEY = "nodeseek_fingerprint";
const FAIL_KEY = "nodeseek_failed";
const DAILY_KEY = "nodeseek_ext_daily";
const ATTEND_BASE = "https://www.nodeseek.com/api/attendance";
const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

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
const pending = [];
let finished = false;

function log(message) {
  console.log(`[${SCRIPT_NAME}] ${message}`);
}

function blank(value) {
  const v = String(value == null ? "" : value).trim();
  return v === "" || v === "-" || v === '""' || /^\{\{\{.*\}\}\}$/.test(v);
}

function arguments_() {
  const result = {};
  let raw = typeof $argument === "string" ? $argument : "";
  // cookie= 必须在最后：其后全部内容都算 Cookie，避免 Cookie 里的 & 被拆开
  const cookieAt = raw.search(/(^|&)cookie=/);
  if (cookieAt >= 0) {
    const start = raw.indexOf("cookie=", cookieAt) + "cookie=".length;
    result.cookie = raw.slice(start).trim();
    raw = raw.slice(0, cookieAt);
  }
  raw.split("&").forEach((item) => {
    const index = item.indexOf("=");
    if (index < 0) return;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    if (key) result[key] = value;
  });
  return result;
}

const ARGS = arguments_();

function isTrue(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

function isFalse(value) {
  return ["0", "false", "no", "off"].includes(String(value || "").trim().toLowerCase());
}

function tgConfig() {
  const token = blank(ARGS.tg_token) ? "" : String(ARGS.tg_token).trim();
  const chat = blank(ARGS.tg_chat) ? "" : String(ARGS.tg_chat).trim();
  if (!token || !chat) return null;
  if (!/^[0-9]+:[A-Za-z0-9_-]{20,}$/.test(token)) {
    log("TG_Bot_Token 格式不对，跳过 Telegram 推送");
    return null;
  }
  return { token, chat };
}

function tgPush(subtitle, body) {
  const tg = tgConfig();
  if (!tg) return;
  pending.push(
    new Promise((resolve) => {
      try {
        $httpClient.post(
          {
            url: `https://api.telegram.org/bot${tg.token}/sendMessage`,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: tg.chat,
              text: `${SCRIPT_NAME}\n${subtitle}\n${body}`,
              disable_web_page_preview: true
            }),
            timeout: 8
          },
          (error, response) => {
            const status = response ? response.status || response.statusCode : 0;
            if (error || status !== 200) log(`Telegram 推送失败：${error ? String(error) : "HTTP " + status}`);
            resolve();
          }
        );
      } catch (e) {
        log(`Telegram 推送异常：${e}`);
        resolve();
      }
    })
  );
}

function notify(subtitle, body) {
  log(`${subtitle}: ${body}`);
  $notification.post(SCRIPT_NAME, subtitle, body);
  tgPush(subtitle, body);
}

// 等 Telegram 推送发完（最多 9 秒）再结束脚本
function finish(value) {
  if (finished) return;
  const done = () => {
    if (finished) return;
    finished = true;
    if (value === undefined) $done();
    else $done(value);
  };
  if (!pending.length) {
    done();
    return;
  }
  const timer = setTimeout(done, 9000);
  Promise.all(pending).then(() => {
    clearTimeout(timer);
    done();
  });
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

// 登录态只看 Cookie（按字段排序后），refract-sign / refract-key 每次请求都在变，不参与比较。
function normalizeCookie(cookie) {
  return String(cookie || "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .sort()
    .join("; ");
}

function fingerprintOf(saved) {
  return hashOf(normalizeCookie(saved.Cookie || ""));
}

// 去重用的短指纹：只看 Cookie，不把 Cookie 原文写进去重记录
function hashOf(text) {
  let h = 0x811c9dc5;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

function dayCN() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function readDaily() {
  try {
    return JSON.parse($persistentStore.read(DAILY_KEY) || "null");
  } catch (e) {
    return null;
  }
}

function manualCookie() {
  if (blank(ARGS.cookie)) return "";
  const cookie = String(ARGS.cookie).replace(/^cookie\s*:\s*/i, "").trim();
  if (/[\r\n\x00]/.test(cookie) || cookie.indexOf("=") < 0) {
    notify("手动 Cookie 无效", "请填写完整单行 Cookie 请求头内容；本次改用自动抓取值");
    return "";
  }
  return cookie;
}

function captureHeaders() {
  if (ARGS.capture != null && !isTrue(ARGS.capture)) {
    finish({});
    return;
  }

  const saved = pickHeaders($request.headers || {});
  if (!saved.Cookie) {
    log("没有 Cookie（未登录页面），跳过保存");
    finish({});
    return;
  }

  const raw = JSON.stringify(saved);
  if ($persistentStore.read(STORE_KEY) === raw) {
    log("请求头完全一致，无需保存");
    finish({});
    return;
  }

  const fingerprint = fingerprintOf(saved);
  const previousRaw = $persistentStore.read(STORE_KEY) || "";
  const failed = $persistentStore.read(FAIL_KEY) || "";

  if (!$persistentStore.write(raw, STORE_KEY)) {
    notify("Cookie 保存失败", "写入持久化存储失败，签到可能会失败");
    finish({});
    return;
  }

  $persistentStore.write(fingerprint, FP_KEY);

  if (!previousRaw) {
    // 首次保存：提示一次，之后浏览页面静默更新
    let body = "已保存登录状态，之后不再重复提示";
    if (manualCookie()) body += "（当前优先使用手动 Cookie 参数）";
    notify("Cookie 已保存", body);
    finish({});
    return;
  }

  if (failed === "login") {
    $persistentStore.write("", FAIL_KEY);
    let body = "登录态已恢复，已重新保存请求头";
    if (manualCookie()) body += "（当前优先使用手动 Cookie 参数）";
    notify("Cookie 已更新", body);
    finish({});
    return;
  }

  // Cookie 的轮换字段 / 签名类字段 / 不同接口的差异字段都不提示，静默更新
  log("仅签名或 Cookie 变化，已静默更新请求头");
  finish({});
}

function checkIn() {
  const fixed = isTrue(ARGS.fixed);
  const notifyOk = isTrue(ARGS.notify_ok);
  const dedupe = !isFalse(ARGS.dedupe);
  const url = `${ATTEND_BASE}?random=${fixed ? "false" : "true"}`;
  const raw = $persistentStore.read(STORE_KEY);
  const manual = manualCookie();

  let saved = {};
  if (raw) {
    try {
      saved = JSON.parse(raw) || {};
    } catch (error) {
      $persistentStore.write("", STORE_KEY);
      if (!manual) {
        notify("数据异常", "存储的请求头已损坏，请重新打开 NodeSeek 个人页");
        finish();
        return;
      }
      saved = {};
    }
  }

  if (manual) {
    saved = Object.assign({}, saved, { Cookie: manual });
    if (!saved["User-Agent"]) saved["User-Agent"] = MOBILE_UA;
  }

  if (!saved.Cookie) {
    notify("缺少 Cookie", "请先打开 NodeSeek 个人页保存请求头，或在模块参数里手动填写 Cookie");
    finish();
    return;
  }

  const today = dayCN();
  const account = hashOf(saved.Cookie);
  const daily = readDaily();
  if (dedupe && daily && daily.day === today && daily.account === account && daily.status === "ok") {
    log(`今日（${today}）该账号已签到，跳过请求`);
    finish();
    return;
  }

  const source = manual ? "手动 Cookie" : "自动抓取 Cookie";
  log(`开始签到（${fixed ? "固定鸡腿" : "随机鸡腿"}，${source}）`);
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
        finish();
        return;
      }

      const status = response.status || response.statusCode || 0;
      const text = typeof data === "string" ? data : response.body || "";
      let message = "";
      try {
        message = (JSON.parse(text) || {}).message || "";
      } catch (parseError) {}

      const mode = fixed ? "固定" : "随机";
      const already = /已完成签到|已签到|重复/.test(message);

      if ((status >= 200 && status < 300) || already) {
        const hadFailed = ($persistentStore.read(FAIL_KEY) || "") !== "";
        $persistentStore.write("", FAIL_KEY);
        $persistentStore.write(JSON.stringify({ day: today, account, status: "ok", at: Date.now() }), DAILY_KEY);
        if (already) {
          log(`今日已签到：${message}`);
          if (hadFailed) notify(`签到已恢复（${mode}）`, message);
        } else if (hadFailed) {
          notify(`签到已恢复（${mode}）`, message || "签到完成");
        } else if (notifyOk) {
          notify(`签到成功（${mode}）`, message || "签到完成");
        } else {
          log(`签到成功（${mode}）：${message || "无返回信息"}`);
        }
        finish();
        return;
      }

      $persistentStore.write(JSON.stringify({ day: today, account, status: "fail", http: status, at: Date.now() }), DAILY_KEY);
      if (status === 401 || status === 302) {
        $persistentStore.write("login", FAIL_KEY);
        notify("登录态失效", `HTTP ${status}，请打开 NodeSeek 重新保存 Cookie${manual ? "或更新手动 Cookie 参数" : ""}`);
      } else if (status === 403) {
        $persistentStore.write("1", FAIL_KEY);
        notify("被风控", "403，请稍后重试");
      } else if (status === 500) {
        $persistentStore.write("1", FAIL_KEY);
        notify("服务器错误", `500${message ? "：" + message : ""}`);
      } else {
        $persistentStore.write("1", FAIL_KEY);
        notify("签到失败", `HTTP ${status}${message ? "：" + message : ""}`);
      }
      finish();
    }
  );
}

if (typeof $request !== "undefined" && $request && ($request.url || $request.headers)) {
  captureHeaders();
} else {
  checkIn();
}
