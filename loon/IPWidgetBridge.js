/*
 * Loon 本地桥接脚本：为 Scripting `ip` 小组件提供当前实际代理节点名
 * 触发地址：http://ip-widget.local/loon-meta（可选 ?group=策略组名）
 * 说明：纯本机 HTTP 拦截返回，不发外网、无需 MitM。
 */

function parseQueryParam(url, key) {
  const idx = String(url || '').indexOf('?');
  if (idx < 0) return '';
  const query = String(url).slice(idx + 1).split('#')[0];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = eq >= 0 ? part.slice(0, eq) : part;
    const v = eq >= 0 ? part.slice(eq + 1) : '';
    try {
      if (decodeURIComponent(k) === key) {
        return decodeURIComponent(v.replace(/\+/g, ' ')).trim();
      }
    } catch (_) {
      if (k === key) return v.trim();
    }
  }
  return '';
}

function parseArgGroup(arg) {
  if (!arg) return '';
  if (typeof arg === 'object') {
    const v = arg.PolicyGroup || arg.policyGroup || arg.group || '';
    return cleanPlaceholder(v);
  }
  const s = String(arg).trim();
  if (!s) return '';
  const m = s.match(/(?:^|[&;,\s])(?:PolicyGroup|policyGroup|group)\s*=\s*([^&;,]+)/i);
  if (m) return cleanPlaceholder(m[1]);
  return cleanPlaceholder(s);
}

function cleanPlaceholder(val) {
  const s = String(val || '').trim();
  if (!s || s === '{PolicyGroup}' || s === '[{PolicyGroup}]' || s === '未设置') return '';
  return s.replace(/^\[|\]$/g, '').trim();
}

function normalizeMode(raw) {
  if (raw === 0 || raw === '0') return 'direct';
  if (raw === 1 || raw === '1') return 'rule';
  if (raw === 2 || raw === '2') return 'global';
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('direct') || s.includes('直连')) return 'direct';
  if (s.includes('global') || s.includes('proxy') || s.includes('全局')) return 'global';
  return 'rule';
}

function normalizeBuiltInName(name) {
  const s = String(name || '').trim();
  const up = s.toUpperCase();
  if (up === 'DIRECT') return '直连';
  if (up === 'REJECT' || up === 'REJECT-TINYGIF' || up === 'REJECT-DROP') return '拒绝';
  return s;
}

function extractGroupMap(allGroups) {
  const map = Object.create(null);
  if (!allGroups) return map;
  if (Array.isArray(allGroups)) {
    for (const item of allGroups) {
      if (!item) continue;
      if (typeof item === 'string') {
        map[item] = '';
      } else if (typeof item === 'object') {
        const name = String(item.name || item.group || '').trim();
        const selected = String(
          item.selected || item.select || item.now || item.policy || item.current || '',
        ).trim();
        if (name) map[name] = selected;
      }
    }
    return map;
  }
  if (typeof allGroups === 'object') {
    for (const [k, v] of Object.entries(allGroups)) {
      const name = String(k || '').trim();
      if (!name) continue;
      if (typeof v === 'string') {
        map[name] = v.trim();
      } else if (v && typeof v === 'object') {
        map[name] = String(v.selected || v.select || v.now || v.policy || v.current || '').trim();
      } else {
        map[name] = '';
      }
    }
  }
  return map;
}

function pickDefaultGroup(cfg, groupMap) {
  const finalName = String(cfg.final || cfg.final_policy || '').trim();
  if (finalName) return finalName;

  const keys = Object.keys(groupMap);
  const preferred = ['Proxy', 'PROXY', '节点选择', '国外流量', '漏网之鱼', 'Final', 'FINAL', 'Select'];
  for (const name of preferred) {
    const hit = keys.find((k) => k.toLowerCase() === name.toLowerCase());
    if (hit) return hit;
  }
  return keys[0] || '';
}

function getSelectedFromLoon(groupName, groupMap) {
  if (!groupName) return '';
  try {
    if (typeof $config !== 'undefined' && typeof $config.getSelectedPolicy === 'function') {
      const sel = $config.getSelectedPolicy(groupName);
      if (typeof sel === 'string' && sel.trim()) return sel.trim();
    }
  } catch (_) {}
  return groupMap[groupName] ? String(groupMap[groupName]).trim() : '';
}

function resolveLoonMeta(reqUrl, rawArg) {
  let cfg = {};
  try {
    if (typeof $config !== 'undefined' && typeof $config.getConfig === 'function') {
      const raw = $config.getConfig();
      cfg = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw && typeof raw === 'object' ? raw : {};
    }
  } catch (_) {
    cfg = {};
  }

  const mode = normalizeMode(cfg.running_model);
  const groupMap = extractGroupMap(cfg.all_policy_groups || cfg.policy_groups);
  const customGroup = parseQueryParam(reqUrl, 'group') || parseArgGroup(rawArg);

  if (!customGroup && mode === 'direct') {
    return {
      ok: true,
      client: 'loon',
      mode,
      group: 'DIRECT',
      policyName: '直连',
      chain: ['DIRECT'],
      ts: Date.now(),
    };
  }

  let start = customGroup;
  if (!start) {
    start =
      mode === 'global'
        ? String(cfg.global_proxy || '').trim() || pickDefaultGroup(cfg, groupMap)
        : pickDefaultGroup(cfg, groupMap);
  }

  if (!start) {
    return {
      ok: true,
      client: 'loon',
      mode,
      group: '',
      policyName: '',
      chain: [],
      ts: Date.now(),
    };
  }

  let cur = start;
  const chain = [cur];
  const visited = new Set([cur]);

  for (let depth = 0; depth < 6; depth++) {
    const upper = cur.toUpperCase();
    if (upper === 'DIRECT' || upper === 'REJECT') break;
    const next = getSelectedFromLoon(cur, groupMap);
    if (!next || next === cur || visited.has(next)) break;
    visited.add(next);
    chain.push(next);
    cur = next;
  }

  return {
    ok: true,
    client: 'loon',
    mode,
    group: start,
    policyName: normalizeBuiltInName(cur),
    chain,
    ts: Date.now(),
  };
}

const ENTRY_STORE_KEY = 'ip_widget_loon_entries';

function readEntries() {
  try {
    const raw = typeof $persistentStore !== 'undefined' ? $persistentStore.read(ENTRY_STORE_KEY) : '';
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch (_) {
    return {};
  }
}

// 长按节点运行：记录「节点名 → 服务器地址」，供小组件显示入口
function finish(title, lines) {
  const html = `<div style="font-family:-apple-system;font-size:large">${lines.join('<br/>')}</div>`;
  $done({ title, htmlMessage: html });
}

function recordEntry() {
  const params = ($environment && $environment.params) || {};
  const node = String(params.node || '').trim();
  const info = params.nodeInfo || {};
  const address = String(info.address || info.server || info.host || '').trim();
  if (!node || !address) {
    finish('记录失败', [
      '没有读到节点地址。',
      `节点：${node || '-'}`,
      `可用字段：${Object.keys(info).join(', ') || '无'}`,
    ]);
    return;
  }
  const entries = readEntries();
  entries[node] = { address, ts: Date.now() };
  $persistentStore.write(JSON.stringify(entries), ENTRY_STORE_KEY);
  finish('已记录为小组件入口', [
    `<b>节点</b>：${node}`,
    `<b>入口</b>：${address}`,
    '回到桌面点小组件刷新按钮即可显示。',
  ]);
}

function main() {
  const reqUrl = typeof $request !== 'undefined' && $request ? $request.url || '' : '';
  const rawArg = typeof $argument !== 'undefined' ? $argument : '';
  let payload;
  try {
    payload = resolveLoonMeta(reqUrl, rawArg);
    const entries = readEntries();
    const name = String(payload.policyName || '');
    const strip = (s) => String(s || '').replace(/[\s\u{1F1E6}-\u{1F1FF}]/gu, '').toLowerCase();
    let hit = entries[name];
    if (!hit) {
      const key = Object.keys(entries).find((k) => strip(k) === strip(name));
      if (key) hit = entries[key];
    }
    payload.entranceHost = hit && hit.address ? hit.address : '';
    payload.recorded = Object.keys(entries);
  } catch (err) {
    payload = {
      ok: false,
      client: 'loon',
      error: String((err && err.message) || err || 'unknown error'),
      ts: Date.now(),
    };
  }

  if (typeof $done === 'function') {
    $done({
      response: {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
        body: JSON.stringify(payload),
      },
    });
  }
}

if (typeof $done === 'function') {
  const isGeneric =
    typeof $request === 'undefined' &&
    typeof $environment !== 'undefined' &&
    $environment &&
    $environment.params &&
    $environment.params.node;
  if (isGeneric) recordEntry();
  else main();
}
