/**
 * 小黑盒（Heybox）签到脚本 —— Surge 版
 * 由 Loon 版 heybox.js 转换：适配 Surge API，存储读写加 try/catch，通知内容脱敏。
 * 单文件双模式：
 *   - http-request 抓包：$request 存在时，保存 Cookie 与完整请求 URL（含签名参数）
 *   - cron 定时签到：$request 不存在时，读取已存凭据发起签到
 *
 * 通知策略（2026-12 改）：
 *   - 首次保存 Cookie 提示一次；之后打开 App 浏览时 Cookie 变化全部静默更新，不再重复提示
 *   - 只有签到失败（登录态失效）且随后重新抓到 Cookie 时，补一条「登录已恢复」
 *   - 每日签到成功静默，失败才推送；失败后第一次成功补一条「已恢复」
 *   - 想每天看成功通知：cron 的 argument 里加 notify_ok=true
 */

const cookieKey = "xhh_cookie";
const urlKey = "xhh_sign_url";
const failKey = "xhh_failed";
const scriptName = "小黑盒";

function notify(title, subtitle, body) {
    try {
        if (typeof $notification !== "undefined") {
            $notification.post(String(title), String(subtitle), String(body));
        }
    } catch (e) {}
}

function log(msg) {
    try { console.log("[" + scriptName + "] " + msg); } catch (e) {}
}

// 脱敏：避免异常信息或 URL 意外携带完整 Cookie / 签名被推送到通知
function mask(str) {
    try {
        if (!str) return "";
        const s = String(str);
        if (s.length <= 12) return "***";
        return s.slice(0, 4) + "..." + s.slice(-4);
    } catch (e) {
        return "***";
    }
}

function readVal(key) {
    try {
        if (typeof $persistentStore !== "undefined") return $persistentStore.read(key);
    } catch (e) {}
    return null;
}

function writeVal(val, key) {
    try {
        if (typeof $persistentStore !== "undefined") return $persistentStore.write(String(val), key);
    } catch (e) {}
    return false;
}

function argOf(key) {
    try {
        const raw = typeof $argument === "string" ? $argument : "";
        const parts = raw.split("&");
        for (let i = 0; i < parts.length; i++) {
            const idx = parts[i].indexOf("=");
            if (idx < 0) continue;
            if (parts[i].slice(0, idx).trim() === key) return parts[i].slice(idx + 1).trim();
        }
    } catch (e) {}
    return "";
}

function isTrue(v) {
    return ["1", "true", "yes", "on"].indexOf(String(v || "").trim().toLowerCase()) >= 0;
}

function getCookie() {
    try {
        if ($request && $request.url && $request.headers) {
            const cookie = $request.headers["Cookie"] || $request.headers["cookie"];
            if (cookie) {
                const savedCookie = readVal(cookieKey) || "";
                const failed = readVal(failKey) || "";
                // App 的 Cookie 含会轮换的追踪/风控字段，且不同接口带的 Cookie 不完全相同，
                // 不能拿整串 Cookie 做变更提示，否则每次开 App 都会弹窗。
                // 这里始终静默刷新凭据，只在首次保存或登录失效后重新抓到 Cookie 时提示。
                writeVal(cookie, cookieKey);
                writeVal($request.url, urlKey);
                if (!savedCookie) {
                    notify(scriptName, "凭据已保存 🟢", "已保存 Cookie，之后不再重复提示");
                } else if (failed === "login") {
                    writeVal("", failKey);
                    notify(scriptName, "登录已恢复 🟢", "已重新保存 Cookie，签到任务将恢复");
                } else {
                    log("Cookie 已静默更新");
                }
            }
        }
    } catch (e) {}
    $done();
}

function checkIn() {
    const notifyOk = isTrue(argOf("notify_ok"));
    const cookie = readVal(cookieKey);
    const savedUrl = readVal(urlKey);

    if (!cookie) {
        notify("小黑盒签到", "签到失败 ❌", "未找到 Cookie，请先打开小黑盒 App 触发抓包");
        $done();
        return;
    }

    // 若抓到的就是 task/sign 请求（签名参数最完整），直接复用；否则把 home_v2 换成 task/sign
    let signUrl = "https://api.xiaoheihe.cn/task/sign/";
    if (savedUrl) {
        if (savedUrl.indexOf("/task/sign") !== -1) {
            signUrl = savedUrl;
        } else if (savedUrl.indexOf("/account/home_v2/") !== -1) {
            signUrl = savedUrl.replace("/account/home_v2/", "/task/sign/");
        }
    }

    const request = {
        url: signUrl,
        headers: {
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15",
            "Cookie": cookie,
            "Referer": "http://api.maxjia.com/"
        }
    };

    function fail(subtitle, body, reason) {
        writeVal(reason || "1", failKey);
        notify("小黑盒签到", subtitle, body);
    }

    function ok(subtitle, body) {
        const hadFailed = (readVal(failKey) || "") !== "";
        writeVal("", failKey);
        if (hadFailed) notify("小黑盒签到", "签到已恢复 ✅", body);
        else if (notifyOk) notify("小黑盒签到", subtitle, body);
        else log(subtitle + "：" + body);
    }

    try {
        $httpClient.get(request, (error, response, data) => {
            if (error) {
                fail("网络异常 ❌", mask(error));
            } else {
                try {
                    const res = JSON.parse(data);
                    if (res.status === "ok") {
                        const streak = (res.result && res.result.sign_in_streak) || 1;
                        ok("签到成功 🎉", "已连续签到 " + streak + " 天");
                    } else if (res.status === "login") {
                        fail("登录态失效 ❌", "请打开小黑盒 App 重新触发抓包", "login");
                    } else if (res.msg && res.msg.indexOf("已签到") !== -1) {
                        ok("今日已签到 ℹ️", res.msg);
                    } else {
                        fail("签到异常 ⚠️", res.msg || ("返回状态: " + res.status));
                    }
                } catch (e) {
                    fail("解析失败 ❌", "返回数据非 JSON 格式");
                }
            }
            $done();
        });
    } catch (e) {
        fail("请求异常 ❌", mask(e && e.message ? e.message : e));
        $done();
    }
}

if (typeof $request !== "undefined") {
    getCookie();
} else {
    checkIn();
}
