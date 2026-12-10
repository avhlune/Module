/**
 * 网络信息 · IP 纯净度（Surge 面板合并版）
 *
 * 排版风格：参考经典「网络信息」面板（无左侧图标占位，全宽展示），合并冗余行并融入 IPPure 纯净度
 *   - 标题：代理策略: <最终节点名>（自动追踪策略组到实际落地节点）
 *   - 直连：优先 myip.ipip.net（失败降级 speedtest.cn），位置与运营商合并为一行
 *   - 入口：国内入口优先 speedtest.cn 精准定位，海外入口用 ip-api.com，合并为 2 行
 *   - 落地：ip-api.com 真实出口 + 运营商(ASN) 合并 + IPPure 纯净度/属性/来源合并
 *   - 互补兜底：若配置了 IpapiKey 且 IPPure 出口与落地 IP 不同（或 IPPure 失败），自动改用 ipapi.is 查真实落地 IP；
 *     未配置 IpapiKey 时拆出纯净度区并标注「与落地不同」
 *
 * 参数（模块里配置）：
 *   Proxy        指定策略组或节点；默认「跟随规则」按 Surge 规则走
 *   MarkIP       IP 打码（true / false），默认 false
 *   ShowDirect   显示国内直连区块（true / false），默认 true
 *   ShowEntrance 显示代理入口区块（true / false），默认 true
 *   ShowIPv6     显示直连与落地 IPv6（true / false），默认 false
 *   ShowTime     末尾显示执行时间（true / false），默认 true
 *   IpapiKey     可选，ipapi.is 免费 API Key；默认「未设置」
 */

const DIRECT_URL = 'https://myip4.ipip.net/json';
const SPEEDTEST_IP_URL = 'https://api-v3.speedtest.cn/ip';
const DIRECT_V6_URL = 'https://ipv6.ddnspod.com';
const LANDING_V6_URL = 'https://ipv6.icanhazip.com';
const IPAPI_FIELDS = 'status,country,countryCode,regionName,city,isp,org,as,hosting,proxy,mobile,query';
const IPPURE_URL = 'https://my.ippure.com/v1/info';
const IPAPI_IS_URL = 'https://api.ipapi.is/?q=';
const ASN_URL = 'https://stat.ripe.net/data/as-overview/data.json?resource=AS';

const TIMEOUT = 8;
const SHORT_TIMEOUT = 5;
const ASN_TIMEOUT = 4;
const ASN_TTL = 30 * 24 * 3600 * 1000;
const ASN_RETRY = 3600 * 1000;
const IPAPI_IS_TTL = 10 * 60 * 1000;
const IPAPI_IS_CACHE_KEY = 'networkinfo_ipapi_is_last';

const FOLLOW_RULES = '跟随规则';
const DEFAULT_TITLE = '网络信息';

// IPPure 官网 6 档分色圆点
const BANDS = [
  { max: 15, name: '极度纯净', dot: '🟢' },
  { max: 25, name: '纯净', dot: '🟢' },
  { max: 40, name: '中性', dot: '🟢' },
  { max: 50, name: '轻度风险', dot: '🟡' },
  { max: 70, name: '中度风险', dot: '🟠' },
  { max: 100, name: '极度风险', dot: '🔴' },
];

// ipapi.is abuser_score 分级映射
const IPAPI_RISK_LEVELS = {
  'very low': { rank: 1, name: '极低风险', dot: '🟢' },
  low: { rank: 2, name: '低风险', dot: '🟢' },
  elevated: { rank: 3, name: '轻度风险', dot: '🟡' },
  high: { rank: 4, name: '高风险', dot: '🟠' },
  'very high': { rank: 5, name: '极高风险', dot: '🔴' },
};

const IPAPI_TYPE_ZH = {
  hosting: '机房',
  isp: '住宅宽带',
  business: '商宽',
  education: '教育网',
  government: '政府机构',
  banking: '金融机构',
};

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
  const keys = ['Proxy', 'MarkIP', 'ShowDirect', 'ShowEntrance', 'ShowIPv6', 'ShowTime', 'IpapiKey'];
  const args = splitArgs(input, keys);
  const proxy = clean(args.Proxy);
  const rawKey = clean(args.IpapiKey);
  const ipapiKey = /^(未设置|无|none|null|false|0)$/i.test(rawKey) ? '' : rawKey;
  return {
    policy: !proxy || proxy === FOLLOW_RULES ? '' : proxy,
    markIP: parseBool(args.MarkIP, false),
    showDirect: parseBool(args.ShowDirect, true),
    showEntrance: parseBool(args.ShowEntrance, true),
    showIPv6: parseBool(args.ShowIPv6, false),
    showTime: parseBool(args.ShowTime, true),
    ipapiKey,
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

// ───────────────────────────── 国内直连与国内 IP 归属 ─────────────────────────────

async function fetchSpeedtestIp(ip) {
  const url = ip ? `${SPEEDTEST_IP_URL}?ip=${encodeURIComponent(ip)}` : SPEEDTEST_IP_URL;
  const res = await httpGet(url, SHORT_TIMEOUT, 'DIRECT', {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  if (res.error || res.status < 200 || res.status >= 400) return null;
  const json = parseJSON(res.body);
  const data = json && json.data;
  if (!data || (!ip && !data.ip)) return null;
  return {
    ip: ip || String(data.ip).trim(),
    code: String(data.countryCode || 'CN').trim().toUpperCase(),
    place: formatPlace(data.countryCode || 'CN', data.country, data.province, data.city),
    isp: normalizeCnIsp(data.operator || data.isp || ''),
  };
}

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
  return await fetchSpeedtestIp('');
}

// ───────────────────────────── 代理落地、策略与入口 ─────────────────────────────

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
  const top = list.slice(0, 15);
  const hit =
    top.find(r => r && /ip-api\.com\/json(\?|$)/i.test(String(r.URL || ''))) ||
    top.find(r => r && /ip-api\.com/i.test(String(r.URL || '')));
  if (!hit) return { policy: '', entranceIP: '', notes: [] };

  const policy = String(hit.policyName || '').trim();
  const notes = Array.isArray(hit.notes) ? hit.notes.map(n => String(n || '')) : [];
  let entranceIP = '';
  const remote = String(hit.remoteAddress || '').trim();
  if (/\(Proxy\)/i.test(remote)) {
    entranceIP = remote.replace(/\s*\(Proxy\)\s*/i, '').trim();
  }
  return { policy, entranceIP, notes };
}

async function resolveLeafPolicy(initialPolicy, notes) {
  let cur = String(initialPolicy || '').trim();
  if (!cur) return '';
  let groupsCache = undefined;
  const visited = new Set();

  for (let depth = 0; depth < 5; depth++) {
    if (!cur || cur === 'DIRECT' || cur === 'REJECT' || visited.has(cur)) break;
    visited.add(cur);

    // 1. 优先查询 Surge 策略组当前选中项
    const sel = await httpAPI('GET', `/v1/policy_groups/select?group_name=${encodeURIComponent(cur)}`);
    const nextSel = sel && typeof sel.policy === 'string' ? sel.policy.trim() : '';
    if (nextSel && nextSel !== cur) {
      cur = nextSel;
      continue;
    }

    // 2. 若仍为 url-test / fallback / smart 等自动策略组，尝试从请求 notes 追踪实际子策略
    if (groupsCache === undefined) {
      groupsCache = (await httpAPI('GET', '/v1/policy_groups')) || null;
    }
    const membersRaw = groupsCache && Array.isArray(groupsCache[cur]) ? groupsCache[cur] : null;
    if (!membersRaw || !notes || notes.length === 0) break;

    const members = membersRaw
      .map(item => (typeof item === 'string' ? item : item && item.name ? String(item.name) : ''))
      .filter(name => name && name !== cur)
      .sort((a, b) => b.length - a.length);

    let matched = '';
    for (let i = notes.length - 1; i >= 0 && !matched; i--) {
      const line = notes[i];
      for (const name of members) {
        if (line.includes(name)) {
          matched = name;
          break;
        }
      }
    }
    if (matched) {
      cur = matched;
      continue;
    }
    break;
  }

  return cur === 'DIRECT' ? '直连' : cur;
}

async function fetchEntranceInfo(rawEntrance, landingIP, policy) {
  if (!rawEntrance || rawEntrance === landingIP) return null;
  const ipApiInfo = await fetchIpApi(rawEntrance, policy);
  const resolvedIP = (ipApiInfo && ipApiInfo.ip) || rawEntrance;
  if (resolvedIP === landingIP) return null;

  // 国内入口优先用 speedtest.cn 拿更准确的省市与运营商，避免 ip-api 国内定位偏差
  if (ipApiInfo && ipApiInfo.code === 'CN') {
    const cnInfo = await fetchSpeedtestIp(resolvedIP);
    if (cnInfo && (cnInfo.place || cnInfo.isp)) {
      return {
        ip: resolvedIP,
        place: cnInfo.place || ipApiInfo.place,
        isp: cnInfo.isp || ipApiInfo.isp,
      };
    }
  }

  if (ipApiInfo) {
    return {
      ip: resolvedIP,
      place: ipApiInfo.place,
      isp: ipApiInfo.isp,
    };
  }
  return { ip: resolvedIP, place: '', isp: '' };
}

async function fetchLanding(cfg) {
  const info = await fetchIpApi('', cfg.policy);
  const recent = await fetchRecentPolicy();
  const rawPolicy = recent.policy || cfg.policy;
  const policy = await resolveLeafPolicy(rawPolicy, recent.notes);

  let entrance = null;
  if (cfg.showEntrance && recent.entranceIP) {
    entrance = await fetchEntranceInfo(recent.entranceIP, info ? info.ip : '', cfg.policy);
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

// ───────────────────────────── ipapi.is 补查 ─────────────────────────────

async function fetchIpapiIs(ip, cfg) {
  if (!ip || !cfg.ipapiKey) return null;

  const now = Date.now();
  const cached = parseJSON(storageRead(IPAPI_IS_CACHE_KEY));
  if (cached && cached.ip === ip && cached.data && now - Number(cached.ts || 0) < IPAPI_IS_TTL) {
    return cached.data;
  }

  const res = await httpGet(`${IPAPI_IS_URL}${encodeURIComponent(ip)}`, TIMEOUT, cfg.policy, {
    Authorization: `Bearer ${cfg.ipapiKey}`,
  });

  if (res.error) {
    const reason = /timed?\s*out|timeout/i.test(res.error) ? '超时' : '连接失败';
    return { error: reason };
  }
  if (res.status === 401 || res.status === 403) return { error: 'Key 无效' };
  if (res.status === 429) return { error: '额度已满' };
  if (res.status >= 400) return { error: `HTTP ${res.status}` };

  const data = parseJSON(res.body);
  if (!data || typeof data !== 'object') return { error: '无返回数据' };
  if (data.error) return { error: String(data.error).slice(0, 30) };

  // 未携带有效 Key 时，ipapi.is 会返回匿名简版（不含 is_datacenter / is_vpn 等风控字段）
  if (typeof data.is_datacenter === 'undefined' && typeof data.is_vpn === 'undefined') {
    return { error: 'Key 未生效' };
  }

  const company = data.company && typeof data.company === 'object' ? data.company : null;
  const asnObj = data.asn && typeof data.asn === 'object' ? data.asn : null;
  const parsed = {
    ip: String(data.ip || ip).trim(),
    isDatacenter: Boolean(data.is_datacenter),
    isVpn: Boolean(data.is_vpn),
    isProxy: Boolean(data.is_proxy),
    isTor: Boolean(data.is_tor),
    isAbuser: Boolean(data.is_abuser),
    isMobile: Boolean(data.is_mobile),
    companyType: company && company.type ? String(company.type).toLowerCase() : '',
    asnType: asnObj && asnObj.type ? String(asnObj.type).toLowerCase() : '',
    companyScore: company && company.abuser_score ? String(company.abuser_score) : '',
    asnScore: asnObj && asnObj.abuser_score ? String(asnObj.abuser_score) : '',
    org: String((company && company.name) || (asnObj && asnObj.org) || '').trim(),
    asn: asnObj && Number(asnObj.asn) > 0 ? `AS${Number(asnObj.asn)}` : '',
  };

  storageWrite(IPAPI_IS_CACHE_KEY, { ip, ts: now, data: parsed });
  return parsed;
}

function parseIpapiRisk(scoreText) {
  const m = String(scoreText || '').match(/\((Very Low|Low|Elevated|High|Very High)\)/i);
  if (!m) return null;
  return IPAPI_RISK_LEVELS[m[1].toLowerCase()] || null;
}

function resolveIpapiRisk(item) {
  const r1 = parseIpapiRisk(item.companyScore);
  const r2 = parseIpapiRisk(item.asnScore);
  let best = r1 && r2 ? (r1.rank >= r2.rank ? r1 : r2) : r1 || r2;

  if (!best) {
    if (item.isTor || item.isAbuser) best = IPAPI_RISK_LEVELS.high;
    else if (item.isVpn || item.isProxy) best = IPAPI_RISK_LEVELS.elevated;
    else best = IPAPI_RISK_LEVELS.low;
  }

  if ((item.isTor || item.isAbuser) && best.rank < IPAPI_RISK_LEVELS.high.rank) {
    best = IPAPI_RISK_LEVELS.high;
  }
  return best;
}

function formatIpapiIsLine(item) {
  const risk = resolveIpapiRisk(item);
  const verdict = `${risk.dot} ${risk.name}`;

  let netType = '';
  if (item.isDatacenter || item.companyType === 'hosting' || item.asnType === 'hosting') {
    netType = '机房';
  } else if (item.isMobile) {
    netType = '移动网络';
  } else {
    netType = IPAPI_TYPE_ZH[item.companyType] || IPAPI_TYPE_ZH[item.asnType] || '';
  }

  const tags = [
    item.isTor ? 'Tor' : '',
    item.isVpn ? 'VPN' : '',
    item.isProxy ? '代理' : '',
    item.isAbuser ? '滥用' : '',
  ];

  return `${joinDots([verdict, netType, ...tags])} (ipapi.is)`;
}

// ───────────────────────────── IPv6 ─────────────────────────────

async function fetchIPv6(url, policy) {
  const res = await httpGet(url, SHORT_TIMEOUT, policy, { Accept: 'text/plain' });
  if (res.error || res.status >= 400) return '';
  const ip = String(res.body || '').trim().split(/\s+/)[0] || '';
  return ip.includes(':') ? ip : '';
}

// ───────────────────────────── 面板渲染 ─────────────────────────────

function buildPanel({ cfg, direct, directV6, landing, landingV6, purity, ipapiPurity }) {
  const hasLanding = Boolean(landing && landing.info);
  const hasPurity = Boolean(purity && !purity.error && purity.ip);
  const hasIpapi = Boolean(ipapiPurity && !ipapiPurity.error);

  if (!hasLanding && !hasPurity && !direct) {
    return {
      title: DEFAULT_TITLE,
      content: '网络检测失败，请检查网络连接或分流规则后刷新。',
    };
  }

  const fmtIP = ip => (cfg.markIP ? maskIP(ip) : ip);
  const blocks = [];

  // 1. 国内直连区
  if (cfg.showDirect) {
    const lines = [];
    if (direct) {
      lines.push(`直连: ${fmtIP(direct.ip)}`);
      if (cfg.showIPv6 && directV6 && directV6 !== direct.ip) lines.push(`直连 IPv6: ${fmtIP(directV6)}`);
      const meta = joinDots([direct.place, direct.isp]);
      if (meta) lines.push(`位置: ${meta}`);
    } else {
      lines.push('直连: 获取失败');
      if (cfg.showIPv6 && directV6) lines.push(`直连 IPv6: ${fmtIP(directV6)}`);
    }
    blocks.push(lines);
  }

  // 2. 代理入口区
  if (cfg.showEntrance && landing && landing.entrance) {
    const e = landing.entrance;
    const lines = [`入口: ${fmtIP(e.ip)}`];
    const meta = joinDots([e.place, e.isp]);
    if (meta) lines.push(`位置: ${meta}`);
    blocks.push(lines);
  }

  // 3. 代理落地 + 纯净度区
  const sameIP = hasLanding && hasPurity && landing.info.ip === purity.ip;

  if (hasLanding) {
    const l = landing.info;
    const lines = [`落地: ${fmtIP(l.ip)}`];
    if (cfg.showIPv6 && landingV6) lines.push(`落地 IPv6: ${fmtIP(landingV6)}`);
    if (l.place) lines.push(`位置: ${l.place}`);

    const orgName = (sameIP && purity.org) || l.isp || (hasIpapi && ipapiPurity.org) || '';
    const orgAsn = (sameIP && purity.asn) || l.asn || (hasIpapi && ipapiPurity.asn) || '';
    const orgText = formatOrgAsn(orgName, orgAsn);
    if (orgText) lines.push(`运营商: ${orgText}`);

    if (sameIP) {
      lines.push(`纯净度: ${formatPurityLine(purity)}`);
      blocks.push(lines);
    } else if (hasIpapi) {
      lines.push(`纯净度: ${formatIpapiIsLine(ipapiPurity)}`);
      blocks.push(lines);
    } else if (hasPurity) {
      blocks.push(lines);
      const ipapiNote = ipapiPurity && ipapiPurity.error ? `，ipapi.is ${ipapiPurity.error}` : '';
      const pLines = [
        `纯净度: ${formatPurityLine(purity)}`,
        `纯净 IP: ${fmtIP(purity.ip)}（与落地不同${ipapiNote}）`,
      ];
      const pOrg = formatOrgAsn(purity.org, purity.asn);
      if (pOrg) pLines.push(`运营商: ${pOrg}`);
      blocks.push(pLines);
    } else {
      const reasons = [];
      if (purity && purity.error) reasons.push(`IPPure ${purity.error}`);
      if (ipapiPurity && ipapiPurity.error) reasons.push(`ipapi.is ${ipapiPurity.error}`);
      lines.push(`纯净度: ${reasons.length > 0 ? `获取失败（${reasons.join(' / ')}）` : '暂不可用'}`);
      blocks.push(lines);
    }
  } else if (hasPurity) {
    const lines = [`落地: ${fmtIP(purity.ip)}`];
    if (purity.place) lines.push(`位置: ${purity.place}`);
    const pOrg = formatOrgAsn(purity.org, purity.asn);
    if (pOrg) lines.push(`运营商: ${pOrg}`);
    lines.push(`纯净度: ${formatPurityLine(purity)}`);
    blocks.push(lines);
  }

  // 末尾附加执行时间
  if (cfg.showTime && blocks.length > 0) {
    blocks[blocks.length - 1].push(`执行时间: ${formatTime()}`);
  }

  const policyName = landing && landing.policy ? landing.policy : '';
  const title = policyName ? `代理策略: ${policyName}` : DEFAULT_TITLE;

  return {
    title,
    content: blocks.map(lines => lines.join('\n')).join('\n\n'),
  };
}

function formatPurityLine(purity) {
  let verdict = '暂无评分';
  if (purity.score !== null && purity.band) {
    verdict = `${purity.band.dot} ${Math.round(purity.score)}% ${purity.band.name}`;
  } else if (purity.isV6) {
    verdict = 'IPv6 不评分';
  }
  return joinDots([
    verdict,
    purity.residential === null ? '' : purity.residential ? '住宅宽带' : '机房',
    purity.broadcast === null ? '' : purity.broadcast ? '广播 IP' : '原生 IP',
  ]);
}

function formatOrgAsn(org, asn) {
  const o = String(org || '').trim();
  const a = String(asn || '').trim();
  if (o && a) {
    return o.toUpperCase().includes(a.toUpperCase()) ? o : `${o} (${a})`;
  }
  return o || a || '';
}

// ───────────────────────────── 工具函数 ─────────────────────────────

function joinDots(items) {
  return items.map(s => String(s || '').trim()).filter(Boolean).join(' · ');
}

function formatTime(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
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

    const landingIP = landing && landing.info ? landing.info.ip : '';
    const sameIP = Boolean(landingIP && purity && !purity.error && purity.ip === landingIP);
    let ipapiPurity = null;
    if (cfg.ipapiKey && landingIP && !sameIP) {
      ipapiPurity = await fetchIpapiIs(landingIP, cfg);
    }

    $done(buildPanel({ cfg, direct, directV6, landing, landingV6, purity, ipapiPurity }));
  } catch (error) {
    const msg = String((error && error.message) || error || '未知错误').slice(0, 80);
    $done({
      title: DEFAULT_TITLE,
      content: `出错了\n${msg}`,
    });
  }
})();
