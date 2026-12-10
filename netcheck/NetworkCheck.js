/**
 * 网络信息 · 网络检测（合并版）· Surge 面板
 *
 * 把「网络信息 𝕏」和「IP 纯净度 · IPPure」合成一个面板，只保留实测得到的数字：
 *
 *   分流 IP      按 Surge 规则走，用国内的定位接口查（默认 ip-api 中文，可换 163 / ipip 等）
 *   代理策略     取当前绑定的策略名；没绑定就按最近请求里访问探针域名的记录反推
 *   落地 IP      绑定策略去 my.ippure.com 拿真实出口 IP，再反查中文地区、运营商
 *   纯净度       my.ippure.com 的 fraudScore，分六档，颜色同官网
 *   入口         不给。Surge 的 API 看不到链式代理的第一跳，猜出来的值是错的
 *
 * 面板标题：`IP 纯净度 · 40% 中性 · 🇭🇰香港`，图标颜色跟档位一致。
 * 内容：分流 / 策略 / 落地 / 纯净度 / 属性 / 来源 / ASN / 运营商，一行一项；SSID、局域网地址可选。
 *
 * 参数（模块里填，都是字符串）：
 *   Proxy    跟随规则 | 策略组名 | 节点名    检测哪个策略的落地（默认 跟随规则）
 *   MarkIP   true / false                     IP 打码（默认 false）
 *   DOMESTIC 分流查询接口：ipapi | 163 | ipip | bilibili | cip | ip206（默认 ipapi）
 *   LANDING  落地查询接口：ipapi | ipip | ipinfo（默认 ipapi）
 *   IPV6     true / false                     额外查 IPv6 分流与落地（默认 false）
 *   LAN      true / false                     显示本机局域网 IPv4（默认 false）
 *   SSID     true / false                     显示 Wi-Fi 名称（默认 false）
 *   ORG      true / false                     额外显示组织 / 注册地址（默认 false）
 *   ASN      true / false                     额外显示 ASN（默认 true）
 */

const IPPURE_URL = 'https://my.ippure.com/v1/info';
const ASN_URL = 'https://stat.ripe.net/data/as-overview/data.json?resource=AS';
const TIMEOUT = 8;
const ASN_TIMEOUT = 4;
const ASN_TTL = 30 * 24 * 3600 * 1000;
const ASN_RETRY = 3600 * 1000;

const TITLE = '网络信息';
const ICON = 'shield.lefthalf.filled';
const GRAY = '#8E8E93';
const ERROR_COLOR = '#FF3B30';

// 官网色条（Tailwind green-800 / green-500 / lime-500 / yellow-500 / orange-500 / red-600）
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

const COUNTRY_CODE = Object.fromEntries(Object.entries(COUNTRY_ZH).map(([k, v]) => [v, k]));
COUNTRY_CODE['中國'] = 'CN';
COUNTRY_CODE['中國香港'] = 'HK';
COUNTRY_CODE['中國台灣'] = 'TW';
COUNTRY_CODE['中國澳門'] = 'MO';

class PanelError extends Error {
  constructor(title, hint) {
    super(title);
    this.title = title;
    this.hint = hint || '';
  }
}

// ───────────────────────────── 参数 ─────────────────────────────

const FOLLOW_RULES = '跟随规则';

function readArgs(input) {
  const a = splitArgs(input);
  return {
    proxy: clean(a.Proxy),
    policy: clean(a.Proxy) === FOLLOW_RULES ? '' : clean(a.Proxy),
    markIP: bool(a.MarkIP, false),
    domestic: (clean(a.DOMESTIC) || '').toLowerCase(),
    landing: (clean(a.LANDING) || '').toLowerCase(),
    ipv6: bool(a.IPV6, false),
    lan: bool(a.LAN, false),
    ssid: bool(a.SSID, false),
    org: bool(a.ORG, false),
    asn: bool(a.ASN, true),
  };
}

// 值里可能有 & 和 =，按参数名从后往前切
function splitArgs(input) {
  const keys = ['Proxy', 'MarkIP', 'DOMESTIC', 'LANDING', 'IPV6', 'LAN', 'SSID', 'ORG', 'ASN'];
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

function bool(value, fallback) {
  const text = clean(value);
  if (!text) return fallback;
  return /^(true|1|yes|on|开)$/i.test(text);
}

// ───────────────────────────── 网络 ─────────────────────────────

function get(url, timeout, policy) {
  return new Promise(resolve => {
    const options = { url, timeout, headers: { Accept: 'application/json' }, 'auto-cookie': false };
    if (policy) options.policy = policy;
    $httpClient.get(options, (error, response, body) => {
      if (error) return resolve({ error: String((error && error.message) || error) });
      const code = Number(response && (response.status || response.statusCode)) || 0;
      resolve({ status: code, body: String(body || '') });
    });
  });
}

async function getJSON(url, timeout, policy) {
  const res = await get(url, timeout, policy);
  if (res.error) return { error: res.error };
  return { status: res.status, data: parseJSON(res.body), raw: res.body };
}

// 分流（按规则走）出口
async function domesticIP(cfg) {
  const order = cfg.domestic ? [cfg.domestic] : ['ipapi', 'ip206', '163', 'ipip', 'bilibili'];
  let lastErr = '';
  for (const kind of order) {
    try {
      const out = await domesticProbe(kind);
      if (out && out.ip) return out;
    } catch (e) {
      lastErr = String((e && e.message) || e);
    }
  }
  // 分流接口全挂了不影响落地，放个空值继续
  return { warning: shorten(lastErr || '分流接口无返回', 40) };
}

async function domesticProbe(kind) {
  if (kind === '163') {
    const r = await getJSON('https://dashi.163.com/fgw/mailsrv-ipdetail/detail', TIMEOUT);
    const d = (r.data && (r.data.result || r.data)) || {};
    if (!d.ip) throw new Error('163 未返回 IP');
    return { ip: d.ip, info: { code: d.countryCode, country: d.country, region: d.province, city: d.city, isp: d.isp || d.org } };
  }
  if (kind === 'ipip') {
    const r = await getJSON('https://myip.ipip.net/json', TIMEOUT);
    const d = (r.data && r.data.data) || {};
    const loc = d.location || [];
    if (!d.ip) throw new Error('ipip 未返回 IP');
    return {
      ip: d.ip,
      info: { code: loc[0] === '中国' ? 'CN' : COUNTRY_CODE[String(loc[0] || '').replace(/\s*中国\s*/, '')], country: loc[0], region: loc[1], city: loc[2], isp: loc[4] },
    };
  }
  if (kind === 'bilibili') {
    const r = await getJSON('https://api.bilibili.com/x/web-interface/zone', TIMEOUT);
    const d = (r.data && r.data.data) || {};
    if (!d.addr) throw new Error('B站未返回 IP');
    return { ip: d.addr, info: { code: d.country === '中国' ? 'CN' : undefined, country: d.country, region: d.province, city: d.city, isp: d.isp } };
  }
  if (kind === 'cip') {
    const r = await getJSON('http://cip.cc/', TIMEOUT);
    const body = String((r.raw || ''));
    const ip = (body.match(/IP\s*[:：]\s*(\S+)/) || [])[1];
    const addr = (body.match(/地址\s*[:：]\s*(.+)/) || [])[1];
    const isp = (body.match(/运营商\s*[:：]\s*(.+)/) || [])[1];
    if (!ip) throw new Error('cip 未返回 IP');
    const parts = String(addr || '').replace(/^中国\s*/, '').split(/\s+/).filter(Boolean);
    return { ip, info: { code: /^中国/.test(String(addr || '')) ? 'CN' : undefined, country: /^中国/.test(String(addr || '')) ? '中国' : parts[0], region: parts[1], city: parts[2], isp: String(isp || '').trim() } };
  }
  if (kind === 'ip206') {
    const r = await getJSON('https://api.ip.sb/geoip', TIMEOUT);
    const d = r.data || {};
    if (!d.ip) throw new Error('ip.sb 未返回 IP');
    return { ip: d.ip, info: { code: d.country_code, country: d.country, region: d.region, regionEn: d.region, city: d.city, cityEn: d.city, isp: d.isp || d.organization } };
  }
  // ipapi（国内可直连，中文）
  const r = await getJSON('http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,isp,org,as,query&lang=zh-CN', TIMEOUT);
  const d = r.data || {};
  if (!d.query) throw new Error('ip-api 未返回 IP');
  return { ip: d.query, info: { code: d.countryCode, country: d.country, region: d.regionName, city: d.city, isp: d.isp, org: d.org, as: d.as } };
}

// 落地（绑定策略）出口，IPPure 自己就是最准的探测源
async function landingProbe(cfg) {
  const res = await get(IPPURE_URL, TIMEOUT, cfg.policy);
  if (res.error) {
    const where = cfg.policy ? `检查策略「${cfg.policy}」是否可用。` : '检查网络和分流规则。';
    const title = /timed?\s*out|timeout/i.test(res.error) ? '连接 IPPure 超时' : '连不上 IPPure';
    throw new PanelError(title, `${where}${shorten(res.error, 60)}`);
  }
  if (res.status === 429) throw new PanelError('IPPure 请求太频繁', '稍后会自动重试，也可以把刷新间隔调大。');
  if (res.status === 403) throw new PanelError('IPPure 拒绝了这次请求', `出口可能被它拦截，换个节点试试${cfg.policy ? `（当前策略「${cfg.policy}」）` : ''}。`);
  if (res.status >= 400) throw new PanelError(`IPPure 出错，HTTP ${res.status}`, '稍后会自动重试。');
  const data = parseJSON(res.body);
  if (!data || !data.ip) throw new PanelError('IPPure 没返回数据', '接口可能在维护，稍后会自动重试。');
  return data;
}

// 反查 IP 的中文地区（分流 / 落地 / IPv6 通用）
async function lookup(ip, kind) {
  if (kind === 'ipip') {
    const r = await getJSON(`https://myip.ipip.net/json?ip=${encodeURIComponent(ip)}`, TIMEOUT, '');
    const d = (r.data && r.data.data) || {};
    const loc = d.location || [];
    if (!loc.length) return null;
    return { code: loc[0] === '中国' ? 'CN' : COUNTRY_CODE[String(loc[0] || '').trim()], country: loc[0], region: loc[1], city: loc[2], isp: loc[4] };
  }
  if (kind === 'ipinfo') {
    const r = await getJSON(`https://ipinfo.io/${encodeURIComponent(ip)}/json`, TIMEOUT);
    const d = r.data || {};
    if (!d.ip) return null;
    return { code: d.country, country: d.country, region: d.region, city: d.city, isp: d.org, ispEn: d.org };
  }
  const r = await getJSON(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,regionName,city,isp,org,as&lang=zh-CN`, TIMEOUT);
  const d = r.data || {};
  if (d.status !== 'success') return null;
  return { code: d.countryCode, country: d.country, region: d.regionName, city: d.city, isp: d.isp, org: d.org, as: d.as };
}

// 先问 ip.sb 拿地址，再让 ip-api 给中文地名（IPv6 走同一个出口）
async function ipv6Probe(policy) {
  const r = await getJSON('https://api-ipv6.ip.sb/geoip', TIMEOUT, policy);
  const d = r.data || {};
  if (!d.ip) return null;
  const zhInfo = await lookup(d.ip, '').catch(() => null);
  const info = zhInfo || { code: d.country_code, country: d.country, region: d.region, city: d.city, isp: d.isp || d.organization };
  return { ip: d.ip, info };
}

// ───────────────────────────── 策略 ─────────────────────────────

// Surge 的最近请求列表拿不到链式入口，只能用来反推「刚才走的是哪个策略」
async function recentPolicy(cfg) {
  if (cfg.policy) return cfg.policy;
  try {
    const { requests } = await httpAPI('/v1/requests/recent', 'GET');
    const hit = (requests || []).find(
      i => i && i.policyName && /my\.ippure\.com|ip-api\.com|ip\-api\.com|myip\.ipip\.net|api-ipv4\.ip\.sb|api-ipv6\.ip\.sb|ipinfo\.io|ipwhois\.app/i.test(i.URL || '')
    );
    return (hit && hit.policyName) || '';
  } catch {
    return '';
  }
}

function httpAPI(path, method) {
  return new Promise(resolve => {
    $httpAPI(method, path, null, result => resolve(result || {}));
  });
}

// AS 持有者（RIPEstat，与 IPPure 官网 ASN 那栏一致），按 ASN 缓存
async function asHolder(cfg, asn) {
  const num = Number(asn);
  if (!(num > 0)) return '';
  const key = `netcheck_as_holder_${num}`;
  const now = Date.now();
  const cached = parseJSON(storageRead(key));
  const known = cached && typeof cached === 'object' ? String(cached.name || '') : '';
  if (cached && now - Number(cached.ts || 0) < (cached.failed ? ASN_RETRY : ASN_TTL)) return known;
  const res = await get(ASN_URL + num, ASN_TIMEOUT, cfg.policy);
  const holder = !res.error && res.status < 400 ? (parseJSON(res.body) || {}).data : null;
  if (!holder) {
    storageWrite(key, { name: known, ts: now, failed: true });
    return known;
  }
  const name = holderName(holder.holder);
  storageWrite(key, { name, ts: now });
  return name;
}

function holderName(holder) {
  const text = String(holder || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const dash = text.indexOf(' - ');
  if (dash > 0) return text.slice(dash + 3).trim();
  const parts = text.match(/^([A-Z0-9][A-Z0-9_-]*) (.+)$/);
  const rest = parts ? parts[2] : '';
  const name = rest && (/[a-z]/.test(rest) || rest.toUpperCase().includes(parts[1])) ? rest : text;
  return /\d\s*,|^No\.?\s*\d/i.test(name) ? '' : name;
}

function storageRead(key) {
  try {
    return $persistentStore.read(key);
  } catch {
    return null;
  }
}

function storageWrite(key, value) {
  try {
    $persistentStore.write(JSON.stringify(value), key);
  } catch {}
}

// ───────────────────────────── 组装 ─────────────────────────────

// 国内接口给英文地名时补一个中文说法
const REGION_ZH = {
  'Kwai Tsing District': '葵青区',
  'Kowloon': '九龙',
  'New Territories': '新界',
  'Hong Kong Island': '香港岛',
  'Central and Western District': '中西区',
  'Wan Chai District': '湾仔区',
  'Eastern District': '东区',
  'Southern District': '南区',
  'Yau Tsim Mong': '油尖旺区',
  'Sham Shui Po': '深水埗区',
  'Wong Tai Sin': '黄大仙区',
  'Kwun Tong': '观塘区',
  'Tsuen Wan District': '荃湾区',
  'Tuen Mun': '屯门区',
  'Yuen Long District': '元朗区',
  'North District': '北区',
  'Tai Po District': '大埔区',
  'Sha Tin District': '沙田区',
  'Sai Kung District': '西贡区',
  'Islands District': '离岛区',
  '葵涌': '葵涌',
  'Tsuen Wan': '荃湾',
  'Sha Tin': '沙田',
  'Tokyo': '东京',
  'Osaka': '大阪',
  'Singapore': '新加坡',
  'Taipei': '台北',
  'Seoul': '首尔',
  'Los Angeles': '洛杉矶',
  'New York': '纽约',
  'San Jose': '圣何塞',
  'Seattle': '西雅图',
  'Dallas': '达拉斯',
  'Ashburn': '阿什本',
  'Frankfurt': '法兰克福',
  'Amsterdam': '阿姆斯特丹',
  'London': '伦敦',
  'Chek Lap Kok': '赤鱲角',
  'Kowloon City': '九龙城',
};

function zh(text) {
  const t = String(text || '').trim();
  return REGION_ZH[t] || t;
}

function flagEmoji(code) {
  if (!/^[A-Z]{2}$/.test(String(code || ''))) return '🌐';
  return String.fromCodePoint(...[...String(code)].map(char => 127397 + char.charCodeAt(0)));
}

function countryOf(info) {
  if (!info) return { code: '', name: '' };
  const code = String(info.code || COUNTRY_CODE[String(info.country || '').replace(/\s*中国\s*/, '')] || '').toUpperCase();
  const name = COUNTRY_ZH[code] || String(info.country || '').replace(/\s*中国\s*/, '').replace(/SAR China$/, '').trim();
  return { code, name };
}

function placeOf(info) {
  if (!info) return '';
  const { code, name } = countryOf(info);
  const region = zh(info.region);
  const city = zh(info.city);
  const seen = new Set();
  const parts = [flagEmoji(code), name, region, city].filter(Boolean).filter(p => {
    if (seen.has(p)) return false;
    seen.add(p);
    return true;
  });
  return parts.join(' ');
}

// 国内接口对国外 IP 常常只给一个离谱的国家，落地渲染时优先用 ip-api / IPPure 的城市
function landingPlace(info, ippure) {
  const place = [];
  const code = String(ippure.countryCode || (info && info.code) || '').toUpperCase();
  place.push(flagEmoji(code), COUNTRY_ZH[code] || String(ippure.country || '').replace(/\s*SAR China$/, '').trim());
  const city = zh(ippure.city || (info && info.city));
  const region = zh(info && info.region);
  if (city && city !== place[1]) place.push(city);
  else if (region && region !== place[1]) place.push(region);
  return place.filter(Boolean).join(' ');
}

function maskIP(ip, on) {
  if (!on || !ip) return ip || '';
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    return parts.length >= 3 ? `${parts[0]}:${parts[1]}:••:${parts[parts.length - 1]}` : ip;
  }
  const parts = ip.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.••.${parts[3]}` : ip;
}

// 「标签　值」，标签补到四个汉字宽，比例字体下也能对齐
function field(label, value) {
  const width = /^[\x20-\x7E]+$/.test(label) ? 2 : label.length;
  return `${label}${'\u3000'.repeat(Math.max(1, 4 - width))}${value || '未知'}`;
}

function buildModel({ cfg, policy, domestic, landing, ipv6, lan, ssid, holder }) {
  const dInfo = domestic && domestic.info;
  const ip = (landing && landing.ip) || '';
  const score = landing ? readScore(landing.fraudScore) : null;
  const band = score === null ? null : BANDS.find(b => Math.round(score) <= b.max);
  const asnNum = Number(landing && landing.asn) || parseASN(landing && landing.as ? landing.as : '') || 0;
  const isV6 = ip.includes(':');
  const residential = readBool(landing && landing.isResidential);
  const broadcast = readBool(landing && landing.isBroadcast);

  const lines = [];
  if (ssid) lines.push(field('SSID', ssid));
  if (lan) lines.push(field('局域网', lan));
  lines.push(field('分流 IP', [maskIP(domestic && domestic.ip, cfg.markIP), placeOf(dInfo)].filter(Boolean).join('  ')));
  if (ipv6 && ipv6.ip) {
    lines.push(field('IPv6', [maskIP(ipv6.ip, cfg.markIP), placeOf(ipv6.info)].filter(Boolean).join('  ')));
  }
  lines.push(field('策略', policy || '跟随规则'));
  if (!landing) {
    return {
      title: `${TITLE} · 落地查询失败`,
      content: lines.join('\n'),
      icon: 'exclamationmark.triangle.fill',
      'icon-color': ERROR_COLOR,
    };
  }
  lines.push(field('落地 IP', maskIP(ip, cfg.markIP)));
  const verdict = score === null ? (isV6 ? 'IPv6 不评分' : '暂无评分') : `${Math.round(score)}% ${band.name}`;
  lines.push(field('纯净度', verdict));
  lines.push(field('属性', residential === null ? '' : residential ? '住宅宽带' : '机房'));
  lines.push(field('来源', broadcast === null ? '' : broadcast ? '广播 IP' : '原生 IP'));
  if (cfg.asn) lines.push(field('ASN', asnNum > 0 ? `AS${asnNum}` : ''));
  lines.push(field('位置', landingPlace(dInfo, landing)));
  // 运营商优先用 IPPure 的 asOrganization（与面板同一出口同一库），中文接口只用来补充
  const org = String((landing && landing.asOrganization) || '').trim();
  const isp = String((dInfo && dInfo.isp) || '').trim();
  let carrier = org
  if (!org || /^(private customer|n\/?a|unknown)$/i.test(org)) carrier = isp
  else if (isp && !org.toLowerCase().includes(isp.toLowerCase())) carrier = `${org} | ${isp}`
  lines.push(field('运营商', carrier));
  if (cfg.org && (holder || (dInfo && dInfo.org))) {
    lines.push(field('组织', String(holder || (dInfo && dInfo.org) || '').trim()));
  }

  const titleBits = [];
  if (score !== null) titleBits.push(`${Math.round(score)}% ${band.name}`);
  const c = countryOf({ code: landing.countryCode, country: landing.country });
  if (c.code) titleBits.push(`${flagEmoji(c.code)}${c.name}`);
  return {
    title: titleBits.length ? `${TITLE} · ${titleBits.join(' · ')}` : TITLE,
    content: lines.join('\n'),
    icon: ICON,
    'icon-color': band ? band.color : GRAY,
  };
}


function parseASN(as) {
  const m = String(as || '').match(/^AS(\d+)/);
  return m ? Number(m[1]) : 0;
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

function shorten(value, max) {
  const text = String(value || '').replace(/^\w*Error:\s*/, '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function networkInfo() {
  let lan = '';
  let ssid = '';
  try {
    if (typeof $network !== 'undefined' && $network) {
      const v4 = $network.v4 && $network.v4.primaryAddress;
      const wifi = $network.wifi && $network.wifi.ssid;
      if (v4) lan = `${v4}/${maskBits($network.v4.primaryInterface || $network.v4.interface)}`;
      if (wifi) ssid = wifi;
    } else if (typeof $environment !== 'undefined' && $environment) {
      if ($environment.ssid) ssid = $environment.ssid;
    }
  } catch {}
  return { lan, ssid };
}

function maskBits(_iface) {
  return '24';
}

// ───────────────────────────── 入口 ─────────────────────────────

(async () => {
  const cfg = readArgs(typeof $argument === 'string' ? $argument : '');
  try {
    const net = networkInfo();
    const [policy, domestic, landingData] = await Promise.all([
      recentPolicy(cfg),
      domesticIP(cfg),
      landingProbe(cfg),
    ]);

    // 落地的中文地区优先用 ip-api 反查（IPPure 只给英文城市，ByteVirt 这类还常常不给城市）
    const [landingInfo, ipv6, holder] = await Promise.all([
      lookup(landingData.ip, cfg.landing).catch(() => null),
      cfg.ipv6 ? ipv6Probe(cfg.policy).catch(() => null) : Promise.resolve(null),
      asHolder(cfg, landingData.asn),
    ]);
    if (landingInfo) {
      landingData.city = landingInfo.city || landingData.city;
      landingData.region = landingInfo.region || landingData.region;
    }

    $done(
      buildModel({
        cfg,
        policy,
        domestic,
        landing: landingData,
        ipv6,
        lan: cfg.lan ? net.lan : '',
        ssid: cfg.ssid ? net.ssid : '',
        holder,
      })
    );
  } catch (error) {
    const err = error instanceof PanelError ? error : new PanelError('出错了', shorten((error && error.message) || error, 80));
    $done({ title: TITLE, content: [err.title, err.hint].filter(Boolean).join('\n'), icon: 'exclamationmark.triangle.fill', 'icon-color': ERROR_COLOR });
  }
})();