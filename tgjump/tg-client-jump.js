/**
 * TG 链接跳转第三方客户端 v1.1.0
 * 写入客户端名即可自动识别对应 scheme（内置常见客户端表 + 名称推导 + 多候选依次尝试）。
 * 仅处理 GET 文档导航，其余原样放行。
 */

var TG_JUMP = (function () {
  'use strict';

  var STORE_KEY = 'tg_jump_v1_last';
  var COOLDOWN_MS = 2000;
  var MAX_ATTEMPT = 3;
  var SKIP_EXT = /\.(?:js|css|png|jpe?g|gif|svg|ico|webp|json|woff2?|ttf|map|mp4)$/i;

  // 已确认的客户端 → scheme 候选（顺序即尝试顺序）
  var KNOWN = {
    'tg': ['tg'],
    'telegram': ['tg'],
    'official': ['tg'],
    '官方': ['tg'],
    'telegramx': ['tgx'],
    'tgx': ['tgx'],
    'x': ['tgx'],
    'nicegram': ['ng'],
    'ng': ['ng'],
    'nagram': ['tg'],
    'lingogram': ['lingo'],
    'lingo': ['lingo'],
    'swiftgram': ['sg', 'swiftgram'],
    'sg': ['sg'],
    'turrit': ['turrit'],
    'ime': ['ime'],
    'imemessenger': ['ime'],
    'plus': ['plus'],
    'plusmessenger': ['plus'],
    'owlgram': ['owlgram'],
    'nekogram': ['nekogram'],
    'forkgram': ['forkgram'],
    'cherrygram': ['cherrygram'],
    'bgram': ['bgram'],
    'mdgram': ['mdgram'],
    'catgram': ['catgram'],
    'kutegram': ['kutegram'],
    'unigram': ['unigram'],
    '64gram': ['64gram'],
    'ggram': ['ggram'],
    'telegraph': ['telegraph'],
    'telegrambeta': ['tg'],
    'telegrampremium': ['tg'],
    'telegramplus': ['plus']
  };

  // 仅 Android 存在、iOS 上无对应 App 的客户端（填了也唤不起来，过渡页给出明确提示）
  var ANDROID_ONLY = {
    'nekogram': 'NekoGram',
    'forkgram': 'ForkGram',
    'cherrygram': 'Cherrygram',
    'bgram': 'BGram',
    'mdgram': 'MDGram',
    'catgram': 'CatGram',
    'kutegram': 'KuteGram',
    '64gram': '64Gram',
    'ggram': 'G-Gram',
    'owlgram': 'OwlGram',
    'turrit': 'Turrit'
  };

  // 与官方共用 tg:// 的客户端（无法通过 URL 区分，只能唤起同 scheme 的处理者）
  var SHARED_TG = {
    'nagram': 'Nagram',
    'telegram': 'Telegram',
    '官方': 'Telegram'
  };

  // 名称里可去掉的后缀（"Nicegram Messenger" → "nicegram"）
  var SUFFIX = ['messenger', 'client', 'telegramapp', 'app', 'ios', '官方版', '客户端'];

  function trim(v) {
    return (v === null || v === undefined) ? '' : String(v).replace(/^\s+|\s+$/g, '');
  }

  // 归一化：小写、去掉空格与分隔符
  function norm(v) {
    return String(v).toLowerCase().replace(/[\s_\-.\u00b7\u2022]/g, '');
  }

  function validScheme(s) {
    return /^[a-z][a-z0-9+.\-]*$/.test(s);
  }

  function dec(v) {
    try { return decodeURIComponent(v); } catch (e) { return v; }
  }

  function dedup(arr) {
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (!v || seen[v] || !validScheme(v)) continue;
      seen[v] = 1;
      out.push(v);
    }
    return out;
  }

  /**
   * 客户端名 → scheme 候选列表
   * 1) 直查表；2) 去后缀再查；3) 包含匹配；4) 原样作为 scheme
   */
  function candidates(raw) {
    var s = trim(raw);
    // 未填写：返回空表示不处理（不替用户做决定）
    if (!s || s === '-' || s === '－') return [];

    // 已经是 "xxx://..." 形式则取 scheme
    if (/^[a-z][a-z0-9+.\-]*:\/\//i.test(s)) {
      return [s.replace(/:\/\/.*$/, '').toLowerCase()];
    }

    // 先用归一化原文查表（保留中文键，如「官方」）
    var n0 = norm(s);
    if (KNOWN[n0]) return KNOWN[n0].slice();

    // 再按 ASCII 方案名清洗
    var n = n0.replace(/[^a-z0-9+.\-]/g, '');
    if (!n || !/^[a-z]/.test(n)) return [];
    if (KNOWN[n]) return KNOWN[n].slice();

    // 去后缀
    var derived = [];
    for (var i = 0; i < SUFFIX.length; i++) {
      var suf = SUFFIX[i];
      if (n.length > suf.length + 2 && n.slice(-suf.length) === suf) {
        var base = n.slice(0, -suf.length);
        derived.push(base);
        if (KNOWN[base]) return KNOWN[base].slice();
      }
    }

    // 包含匹配：键长优先，"thenicegramapp" → nicegram
    var keys = Object.keys(KNOWN).sort(function (a, b) { return b.length - a.length; });
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (key.length >= 3 && n.indexOf(key) >= 0) return KNOWN[key].slice();
    }

    // 未知客户端：去掉装饰性后缀后作为 scheme；无后缀则用原名本身
    return dedup(derived.length ? derived : [n]);
  }

  // 判断是否为与官方共用 tg:// 的客户端
  function sharedTg(schemes, rawName) {
    var n = norm(rawName || '');
    if (SHARED_TG[n]) return SHARED_TG[n];
    for (var i = 0; i < schemes.length; i++) {
      if (SHARED_TG[schemes[i]]) return SHARED_TG[schemes[i]];
    }
    // Nagram 被映射成 tg，但要确认用户填的确实是 Nagram 类客户端
    if (/nagram|nekogram|forkgram/i.test(rawName || '')) return String(rawName);
    return '';
  }

  // 判断该 scheme 是否仅 Android 可用
  function androidOnly(schemes) {
    for (var i = 0; i < schemes.length; i++) {
      if (ANDROID_ONLY[schemes[i]]) return ANDROID_ONLY[schemes[i]];
    }
    return '';
  }

  function header(headers, name) {
    if (!headers) return '';
    var lower = name.toLowerCase();
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) {
        var v = headers[keys[i]];
        return (v === null || v === undefined) ? '' : String(v);
      }
    }
    return '';
  }

  function parseArgs(raw) {
    var str = String(raw || '');
    // 兼容 key=value 形式（远程模块使用 jump=... 前缀）
    var m = /(?:^|[|&,;])\s*jump\s*=([^|]*)/i.exec(str);
    if (m) str = m[1] + str.slice(str.indexOf(m[0]) + m[0].length);
    var p = str.split('|');
    var schemes = candidates(p[0]);
    var rawName = trim(p[0]);
    if (!rawName || rawName === '-' || rawName === '－') rawName = '';
    return {
      schemes: schemes,
      displayName: rawName || (schemes[0] || ''),
      configured: schemes.length > 0,
      scheme: schemes[0],
      mode: (function () {
        var m = trim(p[1]).toLowerCase();
        if (!m) return 'auto';
        if (m === 'redirect' || m === 'direct' || m === '直接' || m === '直接跳转' || m === '302') return 'redirect';
        if (m === 'off' || m === 'false' || m === '关闭' || m === '不跳转') return 'off';
        return 'auto';
      })(),
      keepQuery: trim(p[2]).toLowerCase() !== 'false',
      extra: (function () {
        var e = trim(p[3]);
        if (e === '-' || e === '－') return '';
        return e.replace(/^[?&]+/, '');
      })()
    };
  }

  function splitUrl(url) {
    var m = /^([a-z][a-z0-9+.\-]*):\/\/([^\/?#]*)([^?#]*)(?:\?([^#]*))?/i.exec(url);
    if (!m) return null;
    return {
      scheme: m[1].toLowerCase(),
      host: (m[2] || '').toLowerCase(),
      path: m[3] || '/',
      query: m[4] || ''
    };
  }

  function segments(path) {
    var raw = path.replace(/^\/+/, '').split('/');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i] !== '') out.push(dec(raw[i]));
    }
    return out;
  }

  function queryParts(qs) {
    if (!qs) return [];
    var raw = qs.split('&'), out = [];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i]) out.push(raw[i]);
    }
    return out;
  }

  function translate(scheme, u, keepQuery, extra) {
    var segs = segments(u.path);
    var rel = segs.join('/');

    if (segs.length === 0) return scheme + '://';

    if (rel.indexOf('+') === 0) return scheme + '://join?invite=' + encodeURIComponent(rel.slice(1));
    if (rel.indexOf('joinchat/') === 0) return scheme + '://join?invite=' + encodeURIComponent(rel.slice(9));
    if (rel.indexOf('addstickers/') === 0) return scheme + '://addstickers?set=' + encodeURIComponent(rel.slice(12));
    if (rel.indexOf('addemoji/') === 0) return scheme + '://addemoji?set=' + encodeURIComponent(rel.slice(9));
    if (rel.indexOf('addlist/') === 0) return scheme + '://addlist?slug=' + encodeURIComponent(rel.slice(8));
    if (rel === 'proxy' || rel === 'socks') return scheme + '://' + rel + (u.query ? '?' + u.query : '');

    if (segs[0] === 'c' && segs.length >= 3) {
      return scheme + '://privatepost?channel=' + encodeURIComponent(segs[1]) +
        '&post=' + encodeURIComponent(segs[2]);
    }

    var out = scheme + '://resolve?domain=' + encodeURIComponent(segs[0]);
    if (segs.length >= 2) out += '&post=' + encodeURIComponent(segs[1]);

    var comment = segs.length >= 3 ? segs[2] : '';
    if (!comment && u.query) {
      var cq = /(?:^|&)comment=([^&]*)/.exec(u.query);
      if (cq) comment = dec(cq[1]);
    }
    if (comment) out += '&comment=' + encodeURIComponent(comment);

    if (keepQuery) {
      var qs = queryParts(u.query);
      for (var i = 0; i < qs.length; i++) {
        if (/^(?:domain|post|comment)=/i.test(qs[i])) continue;
        out += '&' + qs[i];
      }
    }
    if (extra) out += '&' + extra;
    return out;
  }

  function htmlEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function jsArray(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      out.push("'" + String(arr[i]).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/</g, '\\x3c') + "'");
    }
    return '[' + out.join(',') + ']';
  }

  /**
   * 过渡页：依次尝试候选 scheme，命中后停止；同时保留可点按钮
   */
  function hintPage(targets, official, label, warn) {
    var primary = htmlEscape(targets[0]);
    var off = htmlEscape(official);
    var list = jsArray(targets.slice(0, MAX_ATTEMPT));
    var name = htmlEscape(label);

    var more = '';
    if (targets.length > 1) {
      var items = '';
      for (var i = 1; i < targets.length && i < 4; i++) {
        items += '<a class="m" href="' + htmlEscape(targets[i]) + '">' +
          htmlEscape(String(targets[i]).split('://')[0]) + '</a>';
      }
      more = '<div class="mr">其他候选：' + items + '</div>';
    }

    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
      '<title>正在打开 Telegram</title><style>' +
      'html,body{margin:0;height:100%;background:#0f1621;color:#e8eef7;' +
      'font:16px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}' +
      '.w{max-width:440px;margin:0 auto;padding:14vh 22px 26px;text-align:center}' +
      'h1{font-size:20px;margin:0 0 8px;font-weight:600}' +
      'p.s{color:#8ea1b8;font-size:13px;margin:0 0 26px}' +
      'a.b{display:block;padding:15px;border-radius:14px;background:#2aabee;color:#fff;' +
      'text-decoration:none;font-weight:600;font-size:17px;margin-bottom:12px}' +
      'a.g{display:block;padding:14px;border-radius:14px;background:#1b2534;color:#9fb3ca;' +
      'text-decoration:none;font-size:15px}' +
      'p.w{background:#3a2d12;border:1px solid #5c4720;color:#e0b95c;' +
      'font-size:12.5px;padding:11px 13px;border-radius:10px;margin:0 0 16px;text-align:left;line-height:1.6}' +
      '.mr{margin-top:18px;font-size:12px;color:#6f819a}' +
      'a.m{display:inline-block;margin:6px 4px 0;padding:6px 12px;border-radius:8px;' +
      'background:#18202e;color:#8fa3bb;text-decoration:none}' +
      'code{display:block;margin-top:20px;padding:12px;border-radius:10px;background:#161e2b;' +
      'color:#7d90a8;font-size:11px;line-height:1.5;word-break:break-all;text-align:left}' +
      '</style></head><body><div class="w">' +
      '<h1>正在打开 ' + name + '</h1>' +
      (warn ? '<p class="w">' + htmlEscape(warn) + '</p>' : '') +
      '<p class="s">没反应就点下面的按钮</p>' +
      '<a class="b" href="' + primary + '">用 ' + name + ' 打开</a>' +
      '<a class="g" href="' + off + '">用官方 Telegram 打开</a>' +
      more +
      '<code>' + primary + '</code></div>' +
      '<script>(function(){' +
      'var t=' + list + ',i=0,stop=false;' +
      'function hid(){return document.hidden||document.webkitHidden||document.visibilityState==="hidden";}' +
      'document.addEventListener("visibilitychange",function(){if(hid())stop=true;});' +
      'window.addEventListener("blur",function(){stop=true;});' +
      'function go(){if(stop||i>=t.length)return;var u=t[i++];try{window.location.href=u;}catch(e){}' +
      'setTimeout(go,900);}' +
      'setTimeout(go,30);' +
      '})();</script></body></html>';
  }

  function shouldSkip(u, req) {
    var rel = segments(u.path).join('/');
    if (rel.indexOf('s/') === 0) return true;
    if (rel.indexOf('share') === 0) return true;
    if (rel.indexOf('iv') === 0) return true;
    if (u.host.indexOf('telegram.org') >= 0) return true;

    var headers = req.headers || {};
    var dest = header(headers, 'sec-fetch-dest').toLowerCase();
    if (dest && dest !== 'document' && dest !== 'iframe') return true;
    var accept = header(headers, 'accept');
    if (accept && accept.indexOf('text/html') < 0) return true;
    var purpose = header(headers, 'x-purpose').toLowerCase();
    if (purpose.indexOf('preview') >= 0) return true;
    return false;
  }

  function run(request, argRaw, store) {
    var url = request && request.url ? String(request.url) : '';
    var method = request && request.method ? String(request.method).toUpperCase() : 'GET';
    if (method !== 'GET') return null;

    var u = splitUrl(url);
    if (!u || (u.scheme !== 'http' && u.scheme !== 'https')) return null;
    if (SKIP_EXT.test(u.path)) return null;
    if (shouldSkip(u, request)) return null;

    var opt = parseArgs(argRaw);
    if (opt.mode === 'off') return null;
    // 未填写客户端：不拦截，原样放行
    if (!opt.configured) return null;

    var now = Date.now();
    var last = parseInt((store && store.read(STORE_KEY)) || '0', 10) || 0;
    if (last && now - last < COOLDOWN_MS) return null;
    if (store) store.write(STORE_KEY, String(now));

    var targets = [];
    for (var i = 0; i < opt.schemes.length; i++) {
      var t = translate(opt.schemes[i], u, opt.keepQuery, opt.extra);
      if (t) targets.push(t);
    }
    if (!targets.length) return null;

    var official = translate('tg', u, opt.keepQuery, opt.extra);

    var onlyName = androidOnly(opt.schemes);
    var androidWarn = onlyName
      ? onlyName + ' 目前只有 Android 版，iOS 上没有这个 App，所以点了会回到官方 Telegram。'
      : '';

    // 与官方共用 tg:// 的客户端：无法通过 URL 精确指定
    var shared = sharedTg(opt.schemes, opt.displayName);
    if (!androidWarn && shared) {
      androidWarn = String(shared) + ' 与官方 Telegram 共用 tg:// 这一个 scheme，'
        + 'iOS 只会把它交给其中一个 App，无法通过链接指定。'
        + '若已装多个，实际打开哪个由系统决定。';
    }

    if (opt.mode === 'redirect') {
      return {
        response: {
          status: 302,
          headers: { Location: targets[0], 'Cache-Control': 'no-store' },
          body: ''
        }
      };
    }

    return {
      response: {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        },
        body: hintPage(targets, official, opt.displayName, androidWarn)
      }
    };
  }

  return {
    run: run,
    translate: translate,
    parseArgs: parseArgs,
    splitUrl: splitUrl,
    candidates: candidates,
    androidOnly: androidOnly,
    norm: norm
  };
})();

if (typeof $request !== 'undefined') {
  var __store = {
    read: function (k) {
      if (typeof $persistentStore !== 'undefined') return $persistentStore.read(k);
      if (typeof $prefs !== 'undefined') return $prefs.valueForKey(k);
      return null;
    },
    write: function (k, v) {
      if (typeof $persistentStore !== 'undefined') return $persistentStore.write(String(v), k);
      if (typeof $prefs !== 'undefined') return $prefs.setValueForKey(String(v), k);
      return false;
    }
  };
  var __out = TG_JUMP.run($request, typeof $argument !== 'undefined' ? $argument : '', __store);
  if (__out) $done(__out); else $done({});
} else if (typeof module !== 'undefined' && module.exports) {
  module.exports = TG_JUMP;
}
