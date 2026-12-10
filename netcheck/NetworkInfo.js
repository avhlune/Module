/**
 * 网络信息 · IP 纯净度（Surge 面板合并版）
 *
 * 合并功能：
 *   1. 国内直连：优先 myip.ipip.net（失败降级 speedtest.cn），展示本机直连 IP、地区、运营商
 *   2. 代理落地：查询 ip-api.com 获取日常外网真实落地 IP、中文地区、运营商，并反查 Surge 命中策略与可选入口
 *   3. IP 纯净度：查询 IPPure（评分/分档/住宅或机房/原生或广播/ASN）+ RIPEstat 持有者（30 天缓存）
 *      - 与落地 IP 一致：无缝合并展示，不重复列出 IP
 *      - 与落地 IP 不一致：明确标注「与落地不同」，避免机场分流误导
 *
 * 参数（模块里配置）：
 *   Proxy        指定策略组或节点；默认「跟随规则」按 Surge 规则走
 *   MarkIP       IP 打码（true / false），默认 false
 *   ShowDirect   显示国内直连区块（true / false），默认 true
 *   ShowEntrance 显示代理入口区块（true / false），默认 false
 *   ShowIPv6     显示直连与落地 IPv6（true / false），默认 false
 */

const DIRECT_URL = 'https://myip.ipip.net/json';
const DIRECT_FALLBACK_URL = 'https://api-v3.speedtest.cn/ip';
const DIRECT_V6_URL = 'https://ipv6.ddnspod.com';
const LANDING_V6_URL = 'https://ipv6.icanhazip.com';
const IPAPI_FIELDS = 'status,country,countryCode,regionName,city,isp,org,as,hosting,proxy,mobile,query';
const IPPURE_URL = 'https://my.ippure.com/v1/info';
const ASN_URL = 'https://stat.ripe.net/data/as-overview/data.json?resource=AS';

const TIMEOUT = 8;
const SHORT_TIMEOUT = 5;
const ASN_TIMEOUT = 4;
const ASN_TTL = 30 * 24 * 3600 * 1000;
const ASN_RETRY = 3600 * 1000;

const FOLLOW_RULES = '跟随规则';
const DEFAULT_TITLE = '网络信息';
const ICON_SHIELD = 'shield.lefthalf.filled';
const ICON_NETWORK = 'network';
const ICON_ERROR = 'exclamationmark.triangle.fill';
const COLOR_BLUE = '#007AFF';
const COLOR_GRAY = '#8E8E93';
const COLOR_ERROR = '#FF3B30';

// IPPure 官网 6 档分色
const BANDS = [
  { max: 15, name: '极度纯净', color: '#166534' },
  { max: 25, name: '纯净', color: '#22C55E' },
  { max: 40, name: '中性', color: '#84CC16' },
  { max: 50, name: '轻度风险', color: '#EAB308' },
  { max: 70, name: '中度风险', color: '#F97316' },
  { max: 100, name: '极度风险', color: '#DC2626' },
];

const COUNTRY_ZH = {
  HK: '香港', MO: '澳门', TW: '台湾', CN: '中国', JP: '日本', KR: '韩国', SG: '新加坡', MY: '马来西亚',
  TH: '泰国', VN: '越南', PH: '菲律宾', ID: '印尼', IN: '印度', AU: '澳大利亚', NZ: '新西兰', US: '美国',
  CA: '加拿大', MX: '墨西哥', BR: '巴西', AR: '阿根廷', CL: '智利', GB: '英国', IE: '爱尔兰', DE: '德国',
  FR: '法国', NL: '荷兰', BE: '比利时', LU: '卢森堡', CH: '瑞士', AT: '奥地利', IT: '意大利', ES: '西班牙',
  PT: '葡萄牙', SE: '瑞典', NO: '挪威', DK: '丹麦', FI: '芬兰', PL: '波兰', CZ: '捷克', RO: '罗马尼亚',
  BG: '保加利亚', HU: '匈牙利', GR: '希腊', UA: '乌克兰', TR: '土耳其', IL: '以色列', AE: '阿联酋',
  SA: '沙特', QA: '卡塔尔', ZA: '南非', EG: '埃及', NG: '尼日利亚', KZ: '哈萨克斯坦', RU: '俄罗斯',
  PK: '巴基斯坦', BD: '孟加拉',
};

const CN_ISP_MAP = {
  电信: '中国电信',
  联通: '中国联通',
  移动: '中国移动',
  广电: '中国广电',
  铁通: '中国铁通',
  教育网: '中国教育网',
};

// ───────────────────────────── 参数 ─────────────────────────────

function readArgs(input) {
  const keys = ['Proxy', 'MarkIP', 'ShowDirect', 'ShowEntrance', 'ShowIPv6'];
  const args = splitArgs(input, keys);
  const proxy = clean(args.Proxy);
  return {
    policy: !proxy || proxy === FOLLOW_RULES ? '' : proxy,
    markIP: parseBool(args.MarkIP, false),
    showDirect: parseBool(args.ShowDirect, true),
    showEntrance: parseBool(args.ShowEntrance, false),
    showIPv6: parseBool(args.ShowIPv6, false),
  };
}

function splitArgs(input, keys) {
  const out = {};
  let rest = String(input || '');
  for (let i = keys.length - 1; i >= 1; i--) {
    const marker = `&${keys[i]}=`;
    const at = rest.lastIndexOf(marker);
    if (at < 0) continue;
    out[keys[i]] = rest.slice(at + marker.length);
    rest = rest.slice(0, at);
  }
  const first = `${keys[0]}=`;
  out[keys[0]] = rest.startsWith(first) ? rest.slice(first.length) : rest;
  return out;
}

function clean(value) {
  const text = String(value || '').trim();
  return /^\{\{\{.*\}\}\}$/.test(text) ? '' : text;
}

function parseBool(value, fallback) {
  const text = clean(value);
  if (!text) return fallback;
  if (/^(true|1|yes|on)$/i.test(text)) return true;
  if (/^(false|0|no|off)$/i.test(text)) return false;
  return fallback;
}

// ───────────────────────────── 网络 ─────────────────────────────

function httpGet(url, timeout, policy, headers) {
  return new Promise(resolve => {
    const options = {
      url,
      timeout,
      headers: Object.assign({ Accept: 'application/json' }, headers || {}),
      'auto-cookie': false,
    };
    if (policy) options.policy = policy;
    $httpClient.get(options, (error, response, body) => {
      if (error) {
        resolve({ error: String((error && error.message) || error) });
        return;
      }
      const status = Number(response && (response.status || response.statusCode)) || 0;
      resolve({ status, body: String(body || '') });
    });
  });
}

function httpAPI(method, path, body) {
  return new Promise(resolve => {
    if (typeof $httpAPI !== 'function') {
      resolve(null);
      return;
    }
    try {
      $httpAPI(method, path, body || null, result => resolve(result || null));
    } catch {
      resolve(null);
    }
  });
}

// ───────────────────────────── 国内直连 ─────────────────────────────

async function fetchDirect() {
  const primary = await httpGet(DIRECT_URL, SHORT_TIMEOUT, 'DIRECT');
  if (!primary.error && primary.status >= 200 && primary.status < 400) {
    const json = parseJSON(primary.body);
    const data = json && json.data;
    if (data && data.ip) {
      const loc = Array.isArray(data.location) ? data.location : [];
      const country = String(loc[0] || '').trim();
      const province = String(loc[1] || '').trim();
      const city = String(loc[2] || '').trim();
      const rawIsp = String(loc[4] || loc[3] || '').trim();
      const code = country === '中国' || !country ? 'CN' : '';
      return {
        ip: String(data.ip).trim(),
        place: formatPlace(code, country, province, city),
        isp: normalizeCnIsp(rawIsp),
      };
    }
  }

  const fb = await httpGet(DIRECT_FALLBACK_URL, SHORT_TIMEOUT, 'DIRECT');
  if (!fb.error && fb.status >= 200 && fb.status < 400) {
    const json = parseJSON(fb.body);
    const data = json && json.data;
    if (data && data.ip) {
      return {
        ip: String(data.ip).trim(),
        place: formatPlace(data.countryCode || 'CN', data.country, data.province, data.city),
        isp: normalizeCnIsp(data.operator || data.isp || ''),
      };
    }
  }

  return null;
}

// ───────────────────────────── 代理落地与策略 ─────────────────────────────

async function fetchIpApi(ip, policy) {
  const path = ip ? `/${encodeURIComponent(ip)}` : '';
  const url = `http://ip-api.com/json${path}?lang=zh-CN&fields=${IPAPI_FIELDS}`;
  const res = await httpGet(url, TIMEOUT, policy, {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  if (res.error || res.status >= 400) return null;
  const data = parseJSON(res.body);
  if (!data || data.status !== 'success' || !data.query) return null;
  return {
    ip: String(data.query).trim(),
    code: String(data.countryCode || '').trim().toUpperCase(),
    place: formatPlace(data.countryCode, data.country, data.regionName, data.city),
    isp: String(data.isp || data.org || '').trim(),
    asn: extractASN(data.as),
    hosting: Boolean(data.hosting),
    proxy: Boolean(data.proxy),
    mobile: Boolean(data.mobile),
  };
}

async function fetchRecentPolicy() {
  const recent = await httpAPI('GET', '/v1/requests/recent');
  const list = recent && Array.isArray(recent.requests) ? recent.requests : [];
  const hit = list.slice(0, 15).find(r => r && /ip-api\.com/i.test(String(r.URL || '')));
  if (!hit) return { policy: '', entranceIP: '' };
  const rawPolicy = String(hit.policyName || '').trim();
  const policy = rawPolicy === 'DIRECT' ? '直连' : rawPolicy;
  let entranceIP = '';
  const remote = String(hit.remoteAddress || '').trim();
  if (/\(Proxy\)/i.test(remote)) {
    entranceIP = remote.replace(/\s*\(Proxy\)\s*/i, '').trim();
  }
  return { policy, entranceIP };
}

async function fetchLanding(cfg) {
  const info = await fetchIpApi('', cfg.policy);
  let policy = cfg.policy;
  let entranceIP = '';

  if (!policy) {
    const recent = await fetchRecentPolicy();
    policy = recent.policy;
    entranceIP = recent.entranceIP;
  }

  let entrance = null;
  if (cfg.showEntrance && entranceIP && (!info || entranceIP !== info.ip)) {
    const eInfo = await fetchIpApi(entranceIP, cfg.policy);
    entrance = eInfo || { ip: entranceIP, place: '', isp: '' };
  }

  return { info, policy, entrance };
}

// ───────────────────────────── IP 纯净度 ─────────────────────────────

async function fetchPurity(cfg) {
  const res = await httpGet(IPPURE_URL, TIMEOUT, cfg.policy);
  if (res.error) {
    const reason = /timed?\s*out|timeout/i.test(res.error) ? '超时' : '连接失败';
    return { error: reason };
  }
  if (res.status === 429) return { error: '请求频繁' };
  if (res.status === 403) return { error: '请求被拒' };
  if (res.status >= 400) return { error: `HTTP ${res.status}` };

  const data = parseJSON(res.body);
  if (!data || !data.ip) return { error: '无返回数据' };

  const ip = String(data.ip).trim();
  const score = readScore(data.fraudScore);
  const band = score === null ? null : BANDS.find(b => Math.round(score) <= b.max) || BANDS[BANDS.length - 1];
  const asnNum = Number(data.asn);
  const holder = asnNum > 0 ? await fetchAsHolder(cfg, asnNum) : '';
  const code = String(data.countryCode || '').trim().toUpperCase();

  return {
    ip,
    isV6: ip.includes(':'),
    score,
    band,
    asn: asnNum > 0 ? `AS${asnNum}` : '',
    org: holder || String(data.asOrganization || '').trim(),
    residential: readBool(data.isResidential),
    broadcast: readBool(data.isBroadcast),
    place: formatPlace(code, data.country, data.region, data.city),
  };
}

async function fetchAsHolder(cfg, num) {
  const key = `ippure_as_holder_${num}`;
  const now = Date.now();
  const cached = parseJSON(storageRead(key));
  const known = cached && typeof cached === 'object' ? String(cached.name || '') : '';
  if (cached && now - Number(cached.ts || 0) < (cached.failed ? ASN_RETRY : ASN_TTL)) {
    return known;
  }
  const res = await httpGet(ASN_URL + num, ASN_TIMEOUT, cfg.policy);
  const holder = !res.error && res.status < 400 ? (parseJSON(res.body) || {}).data : null;
  if (!holder) {
    storageWrite(key, { name: known, ts: now, failed: true });
    return known;
  }
  const name = cleanHolderName(holder.holder);
  storageWrite(key, { name, ts: now });
  return name;
}

function cleanHolderName(holder) {
  const text = String(holder || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const dash = text.indexOf(' - ');
  if (dash > 0) return text.slice(dash + 3).trim();
  const parts = text.match(/^([A-Z0-9][A-Z0-9_-]*) (.+)$/);
  const rest = parts ? parts[2] : '';
  const name = rest && (/[a-z]/.test(rest) || rest.toUpperCase().includes(parts[1])) ? rest : text;
  return /\d\s*,|^No\.?\s*\d/i.test(name) ? '' : name;
}

// ───────────────────────────── IPv6 ─────────────────────────────

async function fetchIPv6(url, policy) {
  const res = await httpGet(url, SHORT_TIMEOUT, policy, { Accept: 'text/plain' });
  if (res.error || res.status >= 400) return '';
  const ip = String(res.body || '').trim().split(/\s+/)[0] || '';
  return ip.includes(':') ? ip : '';
}

// ───────────────────────────── 面板渲染 ─────────────────────────────

function buildPanel({ cfg, direct, directV6, landing, landingV6, purity }) {
  const hasLanding = Boolean(landing && landing.info);
  const hasPurity = Boolean(purity && !purity.error && purity.ip);

  if (!hasLanding && !hasPurity && !direct) {
    return {
      title: DEFAULT_TITLE,
      content: '网络检测失败，请检查网络连接或分流规则后刷新。',
      icon: ICON_ERROR,
      'icon-color': COLOR_ERROR,
    };
  }

  const fmtIP = ip => (cfg.markIP ? maskIP(ip) : ip);
  const blocks = [];

  // 1. 国内直连区
  if (cfg.showDirect) {
    const lines = [];
    if (direct) {
      lines.push(row('直连', fmtIP(direct.ip)));
      const meta = joinDots([direct.place, direct.isp]);
      if (meta) lines.push(indent(meta));
    } else {
      lines.push(row('直连', '获取失败'));
    }
    if (cfg.showIPv6 && directV6) {
      lines.push(row('直连v6', fmtIP(directV6)));
    }
    blocks.push(lines.join('\n'));
  }

  // 2. 代理入口区（可选）
  if (cfg.showEntrance && landing && landing.entrance) {
    const e = landing.entrance;
    const lines = [row('入口', fmtIP(e.ip))];
    const meta = joinDots([e.place, e.isp]);
    if (meta) lines.push(indent(meta));
    blocks.push(lines.join('\n'));
  }

  // 3. 代理落地 + 纯净度区
  const sameIP = hasLanding && hasPurity && landing.info.ip === purity.ip;

  if (hasLanding) {
    const l = landing.info;
    const lines = [row('落地', fmtIP(l.ip))];
    const orgDisplay = sameIP && purity.org ? purity.org : l.isp;
    const meta = joinDots([l.place, orgDisplay]);
    if (meta) lines.push(indent(meta));
    if (cfg.showIPv6 && landingV6) {
      lines.push(row('落地v6', fmtIP(landingV6)));
    }

    if (sameIP) {
      const traits = joinDots([
        purity.residential === null ? '' : purity.residential ? '住宅宽带' : '机房',
        purity.broadcast === null ? '' : purity.broadcast ? '广播 IP' : '原生 IP',
        purity.asn || l.asn,
      ]);
      if (traits) lines.push(row('属性', traits));
      blocks.push(lines.join('\n'));
    } else if (hasPurity) {
      blocks.push(lines.join('\n'));
      blocks.push(buildSeparatePurityBlock(purity, fmtIP));
    } else {
      const fallbackTag = l.hosting ? '机房' : l.mobile ? '移动网络' : '';
      const errNote = purity && purity.error ? `IPPure ${purity.error}` : '';
      const attr = joinDots([fallbackTag, l.asn, errNote]);
      if (attr) lines.push(row('属性', attr));
      blocks.push(lines.join('\n'));
    }
  } else if (hasPurity) {
    // ip-api 不可用时，回退用 IPPure 兜底展示
    const lines = [row(purity.isV6 ? 'IPv6' : '落地', fmtIP(purity.ip))];
    const meta = joinDots([purity.place, purity.org]);
    if (meta) lines.push(indent(meta));
    const traits = joinDots([
      purity.residential === null ? '' : purity.residential ? '住宅宽带' : '机房',
      purity.broadcast === null ? '' : purity.broadcast ? '广播 IP' : '原生 IP',
      purity.asn,
    ]);
    if (traits) lines.push(row('属性', traits));
    blocks.push(lines.join('\n'));
  }

  // 标题与图标
  const leftTitle = (landing && landing.policy) || DEFAULT_TITLE;
  let rightBadge = '';
  if (hasPurity) {
    if (purity.score !== null && purity.band) {
      rightBadge = `${Math.round(purity.score)}% ${purity.band.name}`;
    } else if (purity.isV6) {
      rightBadge = 'IPv6';
    }
  }
  const title = rightBadge ? `${leftTitle} · ${rightBadge}` : leftTitle;

  const icon = hasPurity ? ICON_SHIELD : ICON_NETWORK;
  const iconColor = hasPurity ? (purity.band ? purity.band.color : COLOR_GRAY) : COLOR_BLUE;

  return {
    title,
    content: blocks.join('\n\n'),
    icon,
    'icon-color': iconColor,
  };
}

function buildSeparatePurityBlock(purity, fmtIP) {
  const verdict =
    purity.score !== null && purity.band
      ? `${Math.round(purity.score)}% ${purity.band.name}`
      : purity.isV6
        ? 'IPv6 不评分'
        : '暂无评分';
  const summary = joinDots([
    verdict,
    purity.residential === null ? '' : purity.residential ? '住宅宽带' : '机房',
    purity.broadcast === null ? '' : purity.broadcast ? '广播 IP' : '原生 IP',
  ]);
  const lines = [
    row('纯净度', summary),
    indent(`${fmtIP(purity.ip)}（与落地不同）`),
  ];
  const orgLine = joinDots([purity.asn, purity.org]);
  if (orgLine) lines.push(indent(orgLine));
  return lines.join('\n');
}

// ───────────────────────────── 工具函数 ─────────────────────────────

// 统一按 4 个汉字宽对齐标签（全角空格 \u3000 约等于 1 个汉字宽，2 个 ASCII 字符约等于 1 个汉字宽）
function visualWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    w += /[\x20-\x7E]/.test(ch) ? 0.5 : 1;
  }
  return Math.ceil(w);
}

function row(label, value) {
  const pad = Math.max(1, 4 - visualWidth(label));
  return `${label}${'\u3000'.repeat(pad)}${value || '-'}`;
}

function indent(value) {
  return `${'\u3000'.repeat(4)}${value}`;
}

function joinDots(items) {
  return items.map(s => String(s || '').trim()).filter(Boolean).join(' · ');
}

function formatPlace(code, country, region, city) {
  const cc = String(code || '').trim().toUpperCase();
  const flag = flagEmoji(cc);
  const countryZh = COUNTRY_ZH[cc] || String(country || '').trim();

  const parts = [];
  if (cc !== 'CN' && countryZh) {
    parts.push(countryZh);
  }

  const cleanRegion = cleanRegionPart(region, countryZh);
  const cleanCity = cleanRegionPart(city, countryZh);

  if (cleanRegion && !samePlace(cleanRegion, countryZh)) {
    parts.push(cleanRegion);
  }
  if (cleanCity && !samePlace(cleanCity, countryZh) && !samePlace(cleanCity, cleanRegion)) {
    parts.push(cleanCity);
  }

  // 若香港/新加坡/澳门等区域和城市都存在且已有具体区名，保留国家+最细城市名，避免「香港 葵青区 葵涌」过长
  if ((cc === 'HK' || cc === 'MO' || cc === 'SG') && parts.length >= 3) {
    parts.splice(1, 1);
  }

  if (parts.length === 0 && countryZh) {
    parts.push(countryZh);
  }

  return [flag, parts.join(' ')].filter(Boolean).join(' ');
}

function cleanRegionPart(raw, countryZh) {
  let text = String(raw || '').trim();
  if (!text) return '';
  text = text.split(/\s+or\s+/i)[0].trim();
  text = text.replace(/^(中国|香港特别行政区|澳门特别行政区)\s*/, '');
  if (countryZh === '中国') {
    text = text.replace(/(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区)$/, '');
  }
  return text.trim();
}

function samePlace(a, b) {
  if (!a || !b) return false;
  const x = String(a).trim().toLowerCase();
  const y = String(b).trim().toLowerCase();
  return x === y || x.includes(y) || y.includes(x);
}

function normalizeCnIsp(isp) {
  const text = String(isp || '').trim();
  if (!text) return '';
  return CN_ISP_MAP[text] || text;
}

function extractASN(asField) {
  const m = String(asField || '').match(/AS\d+/i);
  return m ? m[0].toUpperCase() : '';
}

function maskIP(ip) {
  const text = String(ip || '').trim();
  if (text.includes(':')) {
    const parts = text.split(':').filter(Boolean);
    return parts.length >= 3 ? `${parts[0]}:${parts[1]}:••:${parts[parts.length - 1]}` : text;
  }
  const parts = text.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.••.${parts[3]}` : text;
}

function flagEmoji(code) {
  if (!/^[A-Z]{2}$/.test(code)) return '🌐';
  return String.fromCodePoint(...[...code].map(c => 127397 + c.charCodeAt(0)));
}

function readScore(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
}

function readBool(value) {
  if (value === true || value === 'true' || value === 1) return true;
  if (value === false || value === 'false' || value === 0) return false;
  return null;
}

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function storageRead(key) {
  try {
    return typeof $persistentStore !== 'undefined' ? $persistentStore.read(key) : null;
  } catch {
    return null;
  }
}

function storageWrite(key, value) {
  try {
    if (typeof $persistentStore !== 'undefined') {
      $persistentStore.write(JSON.stringify(value), key);
    }
  } catch {}
}

// ───────────────────────────── 入口 ─────────────────────────────

(async () => {
  const cfg = readArgs(typeof $argument === 'string' ? $argument : '');
  try {
    const [direct, directV6, landing, landingV6, purity] = await Promise.all([
      cfg.showDirect ? fetchDirect() : Promise.resolve(null),
      cfg.showDirect && cfg.showIPv6 ? fetchIPv6(DIRECT_V6_URL, 'DIRECT') : Promise.resolve(''),
      fetchLanding(cfg),
      cfg.showIPv6 ? fetchIPv6(LANDING_V6_URL, cfg.policy) : Promise.resolve(''),
      fetchPurity(cfg),
    ]);
    $done(buildPanel({ cfg, direct, directV6, landing, landingV6, purity }));
  } catch (error) {
    const msg = String((error && error.message) || error || '未知错误').slice(0, 80);
    $done({
      title: DEFAULT_TITLE,
      content: `出错了\n${msg}`,
      icon: ICON_ERROR,
      'icon-color': COLOR_ERROR,
    });
  }
})();
