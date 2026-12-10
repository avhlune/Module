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
const IPAPI_IS_CACHE_KEY = 'networkinfo_ipapi_is_last_v2';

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
  CA: '加拿大', MX: '墨西哥', BR: '巴西', AR: '阿根廷', CL: '智利', CO: '哥伦比亚', PE: '秘鲁', UY: '乌拉圭',
  VE: '委内瑞拉', EC: '厄瓜多尔', PA: '巴拿马', CR: '哥斯达黎加', BO: '玻利维亚', PY: '巴拉圭',
  DO: '多米尼加', GT: '危地马拉', PR: '波多黎各', JM: '牙买加',
  GB: '英国', IE: '爱尔兰', DE: '德国', FR: '法国', NL: '荷兰', BE: '比利时', LU: '卢森堡', CH: '瑞士',
  AT: '奥地利', IT: '意大利', ES: '西班牙', PT: '葡萄牙', SE: '瑞典', NO: '挪威', DK: '丹麦', FI: '芬兰',
  IS: '冰岛', PL: '波兰', CZ: '捷克', SK: '斯洛伐克', SI: '斯洛文尼亚', HR: '克罗地亚', RS: '塞尔维亚',
  BA: '波黑', ME: '黑山', MK: '北马其顿', AL: '阿尔巴尼亚', RO: '罗马尼亚', BG: '保加利亚', HU: '匈牙利',
  GR: '希腊', CY: '塞浦路斯', MT: '马耳他', EE: '爱沙尼亚', LV: '拉脱维亚', LT: '立陶宛', UA: '乌克兰',
  MD: '摩尔多瓦', BY: '白俄罗斯', RU: '俄罗斯', TR: '土耳其', GE: '格鲁吉亚', AM: '亚美尼亚', AZ: '阿塞拜疆',
  IL: '以色列', AE: '阿联酋', SA: '沙特', QA: '卡塔尔', KW: '科威特', BH: '巴林', OM: '阿曼', JO: '约旦',
  LB: '黎巴嫩', IQ: '伊拉克', IR: '伊朗', KZ: '哈萨克斯坦', UZ: '乌兹别克斯坦', KG: '吉尔吉斯斯坦',
  MN: '蒙古', KH: '柬埔寨', LA: '老挝', MM: '缅甸', BN: '文莱', LK: '斯里兰卡', NP: '尼泊尔',
  PK: '巴基斯坦', BD: '孟加拉', MV: '马尔代夫',
  ZA: '南非', EG: '埃及', MA: '摩洛哥', TN: '突尼斯', DZ: '阿尔及利亚', NG: '尼日利亚', KE: '肯尼亚',
  GH: '加纳', TZ: '坦桑尼亚', ET: '埃塞俄比亚', MU: '毛里求斯', SC: '塞舌尔',
  AD: '安道尔', MC: '摩纳哥', LI: '列支敦士登', SM: '圣马力诺', GI: '直布罗陀', IM: '马恩岛', JE: '泽西岛',
  GU: '关岛', FJ: '斐济', AQ: '南极',
};

// 常见代理节点省/州/区/城市中英字典（键均为去重音后的小写）
const PLACE_ZH = {
  // 中国大陆（防止 ip-api 偶发返回拼音）
  beijing: '北京', shanghai: '上海', tianjin: '天津', chongqing: '重庆',
  guangdong: '广东', zhejiang: '浙江', jiangsu: '江苏', fujian: '福建', shandong: '山东',
  sichuan: '四川', hubei: '湖北', hunan: '湖南', henan: '河南', hebei: '河北', anhui: '安徽',
  jiangxi: '江西', shaanxi: '陕西', shanxi: '山西', liaoning: '辽宁', jilin: '吉林',
  heilongjiang: '黑龙江', yunnan: '云南', guizhou: '贵州', guangxi: '广西', hainan: '海南',
  gansu: '甘肃', qinghai: '青海', ningxia: '宁夏', xinjiang: '新疆', tibet: '西藏', xizang: '西藏',
  'inner mongolia': '内蒙古', neimenggu: '内蒙古',
  guangzhou: '广州', shenzhen: '深圳', zhuhai: '珠海', foshan: '佛山', dongguan: '东莞',
  hangzhou: '杭州', ningbo: '宁波', wenzhou: '温州', jiaxing: '嘉兴', shaoxing: '绍兴', jinhua: '金华',
  nanjing: '南京', suzhou: '苏州', wuxi: '无锡', changzhou: '常州', nantong: '南通', xuzhou: '徐州',
  fuzhou: '福州', xiamen: '厦门', quanzhou: '泉州', jinan: '济南', qingdao: '青岛', yantai: '烟台',
  chengdu: '成都', wuhan: '武汉', changsha: '长沙', zhengzhou: '郑州', hefei: '合肥',
  nanchang: '南昌', xian: '西安', "xi'an": '西安', taiyuan: '太原', shijiazhuang: '石家庄',
  shenyang: '沈阳', dalian: '大连', changchun: '长春', harbin: '哈尔滨', kunming: '昆明',
  guiyang: '贵阳', nanning: '南宁', haikou: '海口', sanya: '三亚', lanzhou: '兰州',
  urumqi: '乌鲁木齐', hohhot: '呼和浩特',
  // 香港（18区与常见机房/住宅区）
  'hong kong': '香港', 'hong kong island': '香港岛', kowloon: '九龙', 'new territories': '新界',
  'kwai chung': '葵涌', 'kwai tsing': '葵青', 'tsuen wan': '荃湾', 'tseung kwan o': '将军澳',
  'sai kung': '西贡', 'sha tin': '沙田', shatin: '沙田', 'tai po': '大埔', 'yuen long': '元朗',
  'tuen mun': '屯门', islands: '离岛', 'central and western': '中西区', 'wan chai': '湾仔',
  eastern: '东区', southern: '南区', 'yau tsim mong': '油尖旺', 'sham shui po': '深水埗',
  'kowloon city': '九龙城', 'wong tai sin': '黄大仙', 'kwun tong': '观塘',
  'tsim sha tsui': '尖沙咀', 'mong kok': '旺角', jordan: '佐敦', 'yau ma tei': '油麻地',
  'causeway bay': '铜锣湾', 'north point': '北角', 'quarry bay': '鲗鱼涌', 'chai wan': '柴湾',
  aberdeen: '香港仔', 'mantin heights': '何文田', 'ho man tin': '何文田', 'to kwa wan': '土瓜湾',
  'hung hom': '红磡', 'lai chi kok': '荔枝角', 'cheung sha wan': '长沙湾', 'mei foo': '美孚',
  'fo tan': '火炭', 'ma on shan': '马鞍山', fanling: '粉岭', 'sheung shui': '上水',
  'tin shui wai': '天水围', 'tung chung': '东涌', 'ap lei chau': '鸭脷洲', 'sheung wan': '上环',
  admiralty: '金钟', 'happy valley': '跑马地', 'fortress hill': '炮台山', 'tai koo': '太古',
  'shau kei wan': '筲箕湾', 'san po kong': '新蒲岗', 'kowloon bay': '九龙湾', 'ngau tau kok': '牛头角',
  'lam tin': '蓝田', 'yau tong': '油塘', 'tsing yi': '青衣', 'sha tau kok': '沙头角',
  'tai wai': '大围', 'diamond hill': '钻石山', 'lok fu': '乐富', 'lai king': '荔景',
  'kwai fong': '葵芳', 'tsing lung tau': '青龙头', 'repulse bay': '浅水湾', stanley: '赤柱',
  'sai wan': '西环', 'kennedy town': '坚尼地城', 'mid-levels': '半山',
  // 澳门
  macau: '澳门', macao: '澳门', taipa: '氹仔', coloane: '路环', cotai: '路氹',
  // 台湾
  taiwan: '台湾', taipei: '台北', 'new taipei': '新北', taoyuan: '桃园', taichung: '台中',
  tainan: '台南', kaohsiung: '高雄', keelung: '基隆', hsinchu: '新竹', chiayi: '嘉义',
  miaoli: '苗栗', changhua: '彰化', nantou: '南投', yunlin: '云林', pingtung: '屏东',
  yilan: '宜兰', hualien: '花莲', taitung: '台东', penghu: '澎湖', kinmen: '金门', lienchiang: '连江',
  banqiao: '板桥', zhonghe: '中和', yonghe: '永和', xinzhuang: '新庄', sanchong: '三重',
  xindian: '新店', tucheng: '土城', luzhou: '芦洲', xizhi: '汐止', tamsui: '淡水',
  neihu: '内湖', xinyi: '信义', songshan: '松山', datong: '大同', daan: '大安', "da'an": '大安',
  zhongshan: '中山', zhongzheng: '中正', wanhua: '万华', wenshan: '文山', shilin: '士林',
  beitou: '北投', nangang: '南港', zhubei: '竹北', zhongli: '中坜', pingzhen: '平镇',
  // 新加坡
  singapore: '新加坡', 'central singapore': '中区', 'north west': '西北区', 'north east': '东北区',
  'south west': '西南区', 'south east': '东南区', 'north-east': '东北区',
  jurong: '裕廊', 'jurong west': '裕廊西', 'jurong east': '裕廊东', woodlands: '兀兰',
  tampines: '淡滨尼', changi: '樟宜', bedok: '勿洛', queenstown: '女皇镇', novena: '诺维娜',
  kallang: '加冷', 'toa payoh': '大巴窑', bishan: '碧山', 'ang mo kio': '宏茂桥', hougang: '后港',
  punggol: '榜鹅', sengkang: '盛港', 'pasir ris': '巴西立', clementi: '金文泰',
  'bukit merah': '红山', 'bukit timah': '武吉知马', 'bukit batok': '武吉巴督',
  'bukit panjang': '武吉班让', 'choa chu kang': '蔡厝港', yishun: '义顺', sembawang: '三巴旺',
  serangoon: '实龙岗', geylang: '芽笼', 'marine parade': '马林百列', orchard: '乌节',
  'downtown core': '市中心', 'marina bay': '滨海湾', tuas: '大士', 'paya lebar': '巴耶利峇',
  outram: '欧南', rochor: '梧槽', pioneer: '先驱', 'boon lay': '文礼', 'tai seng': '大成',
  // 通用方位区（主要出现在港/新）
  north: '北区', south: '南区', east: '东区', west: '西区', central: '中区',
  // 日本
  tokyo: '东京', osaka: '大阪', kyoto: '京都', hokkaido: '北海道', aichi: '爱知',
  kanagawa: '神奈川', saitama: '埼玉', chiba: '千叶', hyogo: '兵库', fukuoka: '福冈',
  miyagi: '宫城', hiroshima: '广岛', okinawa: '冲绳', shizuoka: '静冈', ibaraki: '茨城',
  tochigi: '栃木', gunma: '群马', niigata: '新潟', nagano: '长野', gifu: '岐阜',
  mie: '三重', nara: '奈良', shiga: '滋贺', wakayama: '和歌山', okayama: '冈山',
  yamaguchi: '山口', kagawa: '香川', ehime: '爱媛', kumamoto: '熊本', kagoshima: '鹿儿岛',
  nagasaki: '长崎', oita: '大分', miyazaki: '宫崎', ishikawa: '石川', toyama: '富山',
  fukui: '福井', aomori: '青森', iwate: '岩手', akita: '秋田', yamagata: '山形',
  fukushima: '福岛', yamanashi: '山梨', tottori: '鸟取', shimane: '岛根', tokushima: '德岛',
  kochi: '高知', saga: '佐贺', nagoya: '名古屋', yokohama: '横滨', kawasaki: '川崎',
  sapporo: '札幌', kobe: '神户', sendai: '仙台', naha: '那霸', kitakyushu: '北九州',
  sakai: '堺', hamamatsu: '滨松', inzai: '印西', narita: '成田', machida: '町田',
  hachioji: '八王子', funabashi: '船桥', kawaguchi: '川口', sagamihara: '相模原',
  shinjuku: '新宿', shibuya: '涩谷', minato: '港区', chiyoda: '千代田', chuo: '中央区',
  bunkyo: '文京', taito: '台东', sumida: '墨田', koto: '江东', shinagawa: '品川',
  meguro: '目黑', ota: '大田', setagaya: '世田谷', nakano: '中野', suginami: '杉并',
  toshima: '丰岛', kita: '北区', arakawa: '荒川', itabashi: '板桥', nerima: '练马',
  adachi: '足立', katsushika: '葛饰', edogawa: '江户川',
  // 韩国
  seoul: '首尔', busan: '釜山', incheon: '仁川', daegu: '大邱', daejeon: '大田',
  gwangju: '光州', ulsan: '蔚山', sejong: '世宗', gyeonggi: '京畿道', gangwon: '江原道',
  chungcheongbuk: '忠清北道', chungcheongnam: '忠清南道', jeollabuk: '全罗北道',
  jeollanam: '全罗南道', gyeongsangbuk: '庆尚北道', gyeongsangnam: '庆尚南道', jeju: '济州',
  suwon: '水原', goyang: '高阳', yongin: '龙仁', seongnam: '城南', bucheon: '富川',
  ansan: '安山', anyang: '安养', hwaseong: '华城', pyeongtaek: '平泽', cheongju: '清州',
  cheonan: '天安', jeonju: '全州', changwon: '昌原', pohang: '浦项', chuncheon: '春川',
  gangnam: '江南', seocho: '瑞草', songpa: '松坡', mapo: '麻浦', yongsan: '龙山',
  yeongdeungpo: '永登浦', guro: '九老', geumcheon: '衿川',
  // 美国 50 州 + 特区
  california: '加利福尼亚', texas: '德克萨斯', 'new york': '纽约', florida: '佛罗里达',
  virginia: '弗吉尼亚', washington: '华盛顿', oregon: '俄勒冈', illinois: '伊利诺伊',
  georgia: '佐治亚', 'new jersey': '新泽西', arizona: '亚利桑那', nevada: '内华达',
  utah: '犹他', colorado: '科罗拉多', massachusetts: '马萨诸塞', pennsylvania: '宾夕法尼亚',
  ohio: '俄亥俄', michigan: '密歇根', 'north carolina': '北卡罗来纳', 'south carolina': '南卡罗来纳',
  tennessee: '田纳西', missouri: '密苏里', minnesota: '明尼苏达', wisconsin: '威斯康星',
  indiana: '印第安纳', maryland: '马里兰', connecticut: '康涅狄格', delaware: '特拉华',
  iowa: '艾奥瓦', kansas: '堪萨斯', kentucky: '肯塔基', louisiana: '路易斯安那',
  alabama: '亚拉巴马', alaska: '阿拉斯加', arkansas: '阿肯色', hawaii: '夏威夷',
  idaho: '爱达荷', maine: '缅因', mississippi: '密西西比', montana: '蒙大拿',
  nebraska: '内布拉斯加', 'new hampshire': '新罕布什尔', 'new mexico': '新墨西哥',
  'north dakota': '北达科他', oklahoma: '俄克拉荷马', 'rhode island': '罗德岛',
  'south dakota': '南达科他', vermont: '佛蒙特', 'west virginia': '西弗吉尼亚',
  wyoming: '怀俄明', 'district of columbia': '华盛顿特区',
  // 美国常见机房/家宽城市
  'los angeles': '洛杉矶', 'san jose': '圣何塞', 'san francisco': '旧金山', fremont: '弗里蒙特',
  'santa clara': '圣克拉拉', sunnyvale: '森尼韦尔', 'palo alto': '帕洛阿尔托',
  'mountain view': '山景城', oakland: '奥克兰', sacramento: '萨克拉门托', 'san diego': '圣迭戈',
  irvine: '尔湾', anaheim: '阿纳海姆', pasadena: '帕萨迪纳', burbank: '伯班克',
  ontario: '安大略', riverside: '里弗赛德', corona: '科罗纳', walnut: '核桃市',
  'diamond bar': '钻石吧', 'el segundo': '埃尔塞贡多', hawthorne: '霍桑', torrance: '托伦斯',
  'long beach': '长滩', glendale: '格伦代尔', 'santa monica': '圣莫尼卡', 'beverly hills': '比佛利山',
  'culver city': '卡尔弗城', milpitas: '米尔皮塔斯', cupertino: '库比蒂诺',
  'redwood city': '红木城', 'menlo park': '门洛帕克', 'san mateo': '圣马特奥',
  hayward: '海沃德', livermore: '利弗莫尔', stockton: '斯托克顿', fresno: '弗雷斯诺',
  bakersfield: '贝克斯菲尔德', 'costa mesa': '科斯塔梅萨', 'newport beach': '纽波特比奇',
  'santa ana': '圣安娜', 'garden grove': '加登格罗夫', 'huntington beach': '亨廷顿比奇',
  'new york city': '纽约', manhattan: '曼哈顿', brooklyn: '布鲁克林', queens: '皇后区',
  bronx: '布朗克斯', buffalo: '布法罗', albany: '奥尔巴尼', rochester: '罗切斯特', syracuse: '锡拉丘兹',
  newark: '纽瓦克', secaucus: '锡考克斯', 'jersey city': '泽西市', piscataway: '皮斯卡塔韦',
  edison: '爱迪生', parsippany: '帕西帕尼', clifton: '克利夫顿', weehawken: '威霍肯',
  'north bergen': '北伯根', carlstadt: '卡尔斯塔特',
  ashburn: '阿什本', reston: '雷斯顿', herndon: '赫恩登', sterling: '斯特林',
  manassas: '马纳萨斯', chantilly: '尚蒂伊', fairfax: '费尔法克斯', arlington: '阿灵顿',
  alexandria: '亚历山大', richmond: '里士满', norfolk: '诺福克', mclean: '麦克莱恩', tysons: '泰森斯',
  seattle: '西雅图', bellevue: '贝尔维尤', redmond: '雷德蒙德', tacoma: '塔科马',
  spokane: '斯波坎', tukwila: '塔克维拉', quincy: '昆西', hillsboro: '希尔斯伯勒',
  portland: '波特兰', 'the dalles': '达尔斯', boardman: '博德曼',
  chicago: '芝加哥', 'elk grove village': '埃尔克格罗夫村', schaumburg: '绍姆堡', naperville: '内珀维尔',
  dallas: '达拉斯', houston: '休斯顿', austin: '奥斯汀', 'san antonio': '圣安东尼奥',
  'fort worth': '沃斯堡', plano: '普莱诺', richardson: '理查森', irving: '欧文',
  garland: '加兰', carrollton: '卡罗尔顿',
  miami: '迈阿密', orlando: '奥兰多', tampa: '坦帕', jacksonville: '杰克逊维尔',
  'fort lauderdale': '劳德代尔堡', 'boca raton': '博卡拉顿', doral: '多拉尔',
  phoenix: '凤凰城', scottsdale: '斯科茨代尔', tempe: '坦佩', chandler: '钱德勒',
  mesa: '梅萨', tucson: '图森', 'las vegas': '拉斯维加斯', henderson: '亨德森', reno: '里诺',
  atlanta: '亚特兰大', alpharetta: '阿尔法雷塔', marietta: '玛丽埃塔', norcross: '诺克罗斯',
  denver: '丹佛', boulder: '博尔德', aurora: '奥罗拉', englewood: '恩格尔伍德',
  'salt lake city': '盐湖城', bluffdale: '布拉夫代尔', provo: '普罗沃',
  boston: '波士顿', cambridge: '剑桥', somerville: '萨默维尔', waltham: '沃尔瑟姆',
  philadelphia: '费城', pittsburgh: '匹兹堡', baltimore: '巴尔的摩', columbia: '哥伦比亚',
  detroit: '底特律', southfield: '绍斯菲尔德', minneapolis: '明尼阿波利斯',
  'st. paul': '圣保罗', 'saint paul': '圣保罗', 'st. louis': '圣路易斯', 'saint louis': '圣路易斯',
  'kansas city': '堪萨斯城', columbus: '哥伦布', cleveland: '克利夫兰', cincinnati: '辛辛那提',
  indianapolis: '印第安纳波利斯', charlotte: '夏洛特', raleigh: '罗利', durham: '达勒姆',
  nashville: '纳什维尔', memphis: '孟菲斯', 'new orleans': '新奥尔良', milwaukee: '密尔沃基',
  omaha: '奥马哈', 'council bluffs': '康瑟尔布拉夫斯', 'des moines': '得梅因',
  albuquerque: '阿尔伯克基', honolulu: '檀香山', anchorage: '安克雷奇',
  wilmington: '威尔明顿', stamford: '斯坦福德',
  // 英国
  england: '英格兰', scotland: '苏格兰', wales: '威尔士', 'northern ireland': '北爱尔兰',
  london: '伦敦', manchester: '曼彻斯特', birmingham: '伯明翰', edinburgh: '爱丁堡',
  glasgow: '格拉斯哥', bristol: '布里斯托', leeds: '利兹', liverpool: '利物浦',
  slough: '斯劳', reading: '雷丁', maidenhead: '梅登黑德', oxford: '牛津',
  coventry: '考文垂', cardiff: '卡迪夫', belfast: '贝尔法斯特', newcastle: '纽卡斯尔',
  nottingham: '诺丁汉', southampton: '南安普顿', portsmouth: '朴茨茅斯', brighton: '布莱顿',
  'milton keynes': '米尔顿凯恩斯', sheffield: '谢菲尔德', redditch: '雷迪奇', farnborough: '法恩伯勒',
  // 德国
  frankfurt: '法兰克福', 'frankfurt am main': '法兰克福', berlin: '柏林', munich: '慕尼黑',
  munchen: '慕尼黑', hamburg: '汉堡', dusseldorf: '杜塞尔多夫', cologne: '科隆', koln: '科隆',
  stuttgart: '斯图加特', nuremberg: '纽伦堡', nurnberg: '纽伦堡', falkenstein: '法尔肯施泰因',
  hanover: '汉诺威', hannover: '汉诺威', leipzig: '莱比锡', dresden: '德累斯顿',
  dortmund: '多特蒙德', essen: '埃森', bremen: '不来梅', bonn: '波恩', karlsruhe: '卡尔斯鲁厄',
  mannheim: '曼海姆', offenbach: '奥芬巴赫', eschborn: '埃施博恩', limburg: '林堡',
  hesse: '黑森', hessen: '黑森', bavaria: '巴伐利亚', bayern: '巴伐利亚',
  'north rhine-westphalia': '北莱茵-威斯特法伦', 'baden-wurttemberg': '巴登-符腾堡',
  saxony: '萨克森', 'lower saxony': '下萨克森', brandenburg: '勃兰登堡',
  'schleswig-holstein': '石勒苏益格-荷尔斯泰因', 'rhineland-palatinate': '莱茵兰-普法尔茨',
  // 荷兰
  amsterdam: '阿姆斯特丹', rotterdam: '鹿特丹', 'the hague': '海牙', 'den haag': '海牙',
  utrecht: '乌得勒支', eindhoven: '埃因霍温', haarlem: '哈勒姆', almere: '阿尔梅勒',
  groningen: '格罗宁根', dronten: '德龙滕', naaldwijk: '纳尔德韦克', lelystad: '莱利斯塔德',
  schiphol: '史基浦', hoofddorp: '霍夫多普', alblasserdam: '阿尔布拉瑟丹', diemen: '迪门',
  amstelveen: '阿姆斯特尔芬', 'north holland': '北荷兰', 'south holland': '南荷兰',
  flevoland: '弗莱福兰', gelderland: '海尔德兰', 'north brabant': '北布拉班特',
  // 法国
  paris: '巴黎', marseille: '马赛', lyon: '里昂', toulouse: '图卢兹', nice: '尼斯',
  nantes: '南特', strasbourg: '斯特拉斯堡', bordeaux: '波尔多', lille: '里尔',
  roubaix: '鲁贝', gravelines: '格拉沃利讷', courbevoie: '库尔贝瓦', 'saint-denis': '圣但尼',
  aubervilliers: '欧贝维利耶', pantin: '庞坦', 'vitry-sur-seine': '塞纳河畔维特里',
  'ile-de-france': '法兰西岛', 'auvergne-rhone-alpes': '奥弗涅-罗讷-阿尔卑斯',
  "provence-alpes-cote d'azur": '普罗旺斯', 'hauts-de-france': '上法兰西', 'grand est': '大东部',
  // 欧洲其他
  zurich: '苏黎世', geneva: '日内瓦', geneve: '日内瓦', basel: '巴塞尔', bern: '伯尔尼',
  lausanne: '洛桑', vienna: '维也纳', wien: '维也纳', graz: '格拉茨',
  milan: '米兰', milano: '米兰', rome: '罗马', roma: '罗马', turin: '都灵', torino: '都灵',
  palermo: '巴勒莫', madrid: '马德里', barcelona: '巴塞罗那', valencia: '瓦伦西亚',
  seville: '塞维利亚', bilbao: '毕尔巴鄂', lisbon: '里斯本', lisboa: '里斯本', porto: '波尔图',
  stockholm: '斯德哥尔摩', gothenburg: '哥德堡', malmo: '马尔默', oslo: '奥斯陆',
  copenhagen: '哥本哈根', kobenhavn: '哥本哈根', helsinki: '赫尔辛基', espoo: '埃斯波', tuusula: '图苏拉',
  warsaw: '华沙', warszawa: '华沙', krakow: '克拉科夫', gdansk: '格但斯克', wroclaw: '弗罗茨瓦夫',
  prague: '布拉格', praha: '布拉格', brno: '布尔诺', budapest: '布达佩斯',
  bucharest: '布加勒斯特', bucuresti: '布加勒斯特', sofia: '索非亚', athens: '雅典',
  thessaloniki: '塞萨洛尼基', dublin: '都柏林', cork: '科克', brussels: '布鲁塞尔',
  bruxelles: '布鲁塞尔', antwerp: '安特卫普', luxembourg: '卢森堡',
  tallinn: '塔林', riga: '里加', vilnius: '维尔纽斯', reykjavik: '雷克雅未克',
  kyiv: '基辅', kiev: '基辅', kharkiv: '哈尔科夫', odesa: '敖德萨', odessa: '敖德萨', lviv: '利沃夫',
  istanbul: '伊斯坦布尔', ankara: '安卡拉', izmir: '伊兹密尔', bursa: '布尔萨',
  moscow: '莫斯科', moskva: '莫斯科', 'saint petersburg': '圣彼得堡', 'st. petersburg': '圣彼得堡',
  novosibirsk: '新西伯利亚', yekaterinburg: '叶卡捷琳堡', khabarovsk: '哈巴罗夫斯克',
  vladivostok: '海参崴', kazan: '喀山', samara: '萨马拉',
  belgrade: '贝尔格莱德', zagreb: '萨格勒布', bratislava: '布拉迪斯拉发', ljubljana: '卢布尔雅那',
  chisinau: '基希讷乌', nicosia: '尼科西亚', limassol: '利马索尔', valletta: '瓦莱塔',
  tbilisi: '第比利斯', yerevan: '埃里温', baku: '巴库',
  // 加拿大 / 澳新
  toronto: '多伦多', vancouver: '温哥华', montreal: '蒙特利尔', calgary: '卡尔加里',
  ottawa: '渥太华', edmonton: '埃德蒙顿', winnipeg: '温尼伯', quebec: '魁北克',
  'quebec city': '魁北克市', beauharnois: '博阿尔努瓦', mississauga: '密西沙加',
  markham: '万锦', burnaby: '本拿比', 'british columbia': '不列颠哥伦比亚', alberta: '艾伯塔',
  manitoba: '马尼托巴', saskatchewan: '萨斯喀彻温', 'nova scotia': '新斯科舍',
  sydney: '悉尼', melbourne: '墨尔本', brisbane: '布里斯班', perth: '珀斯',
  adelaide: '阿德莱德', canberra: '堪培拉', hobart: '霍巴特', darwin: '达尔文',
  'new south wales': '新南威尔士', victoria: '维多利亚', queensland: '昆士兰',
  'western australia': '西澳大利亚', 'south australia': '南澳大利亚',
  auckland: '奥克兰', wellington: '惠灵顿', christchurch: '基督城',
  // 东南亚 / 南亚 / 中东 / 中亚 / 拉美 / 非洲
  'kuala lumpur': '吉隆坡', cyberjaya: '赛城', 'johor bahru': '新山', penang: '槟城',
  selangor: '雪兰莪', 'petaling jaya': '八打灵再也', 'shah alam': '莎阿南',
  bangkok: '曼谷', nonthaburi: '暖武里', 'chiang mai': '清迈', phuket: '普吉',
  'ho chi minh': '胡志明市', 'ho chi minh city': '胡志明市', hanoi: '河内', 'da nang': '岘港',
  manila: '马尼拉', 'quezon city': '奎松市', makati: '马卡蒂', cebu: '宿务',
  jakarta: '雅加达', surabaya: '泗水', bandung: '万隆', bali: '巴厘岛', batam: '巴淡岛',
  mumbai: '孟买', delhi: '德里', 'new delhi': '新德里', bengaluru: '班加罗尔', bangalore: '班加罗尔',
  chennai: '金奈', hyderabad: '海得拉巴', pune: '浦那', kolkata: '加尔各答', noida: '诺伊达', gurugram: '古尔冈',
  dubai: '迪拜', 'abu dhabi': '阿布扎比', fujairah: '富查伊拉', riyadh: '利雅得',
  jeddah: '吉达', dammam: '达曼', doha: '多哈', 'tel aviv': '特拉维夫', jerusalem: '耶路撒冷',
  haifa: '海法', 'petah tikva': '佩塔提克瓦', manama: '麦纳麦', 'kuwait city': '科威特城', muscat: '马斯喀特',
  almaty: '阿拉木图', astana: '阿斯塔纳', 'nur-sultan': '阿斯塔纳', tashkent: '塔什干',
  'sao paulo': '圣保罗', 'rio de janeiro': '里约热内卢', fortaleza: '福塔莱萨',
  curitiba: '库里蒂巴', brasilia: '巴西利亚', 'buenos aires': '布宜诺斯艾利斯',
  santiago: '圣地亚哥', bogota: '波哥大', lima: '利马', 'mexico city': '墨西哥城',
  queretaro: '克雷塔罗', monterrey: '蒙特雷', guadalajara: '瓜达拉哈拉',
  johannesburg: '约翰内斯堡', 'cape town': '开普敦', durban: '德班', pretoria: '比勒陀利亚',
  cairo: '开罗', lagos: '拉各斯', nairobi: '内罗毕', casablanca: '卡萨布兰卡',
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
  const locObj = data.location && typeof data.location === 'object' ? data.location : null;
  const regCountry =
    normCountryCode(asnObj && (asnObj.country || asnObj.country_code)) ||
    normCountryCode(company && (company.country_code || company.country));
  const locCountry = normCountryCode(locObj && (locObj.country_code || locObj.country));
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
    regCountry,
    locCountry,
    broadcast: regCountry && locCountry ? regCountry !== locCountry : null,
  };

  storageWrite(IPAPI_IS_CACHE_KEY, { ip, ts: now, data: parsed });
  return parsed;
}

function normCountryCode(value) {
  const s = String(value || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : '';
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

function resolveIpapiBroadcast(item, fallbackCountryCode) {
  if (typeof item.broadcast === 'boolean') return item.broadcast;
  const reg = normCountryCode(item.regCountry);
  const loc = normCountryCode(item.locCountry) || normCountryCode(fallbackCountryCode);
  return reg && loc ? reg !== loc : null;
}

function formatIpapiIsLine(item, fallbackCountryCode) {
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

  const isBroadcast = resolveIpapiBroadcast(item, fallbackCountryCode);
  const originText = isBroadcast === null ? '' : isBroadcast ? '广播 IP' : '原生 IP';

  const tags = [
    item.isTor ? 'Tor' : '',
    item.isVpn ? 'VPN' : '',
    item.isProxy ? '代理' : '',
    item.isAbuser ? '滥用' : '',
  ];

  return `${joinDots([verdict, netType, originText, ...tags])} (ipapi.is)`;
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
      lines.push(`纯净度: ${formatIpapiIsLine(ipapiPurity, l.code)}`);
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

function hasCJK(text) {
  return /[\u4e00-\u9fff]/.test(String(text || ''));
}

function normalizePlaceKey(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[ß]/g, 'ss')
    .replace(/[łŁ]/g, 'l')
    .replace(/[’'`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function lookupPlaceZh(raw, cc) {
  const key = normalizePlaceKey(raw);
  if (!key) return '';

  // 少数在不同国家含义不同的地名优先按国家码区分
  if (cc === 'HK' && (key === 'central' || key === 'central district')) return '中环';
  if (cc === 'SG' && key === 'central') return '中区';
  if (PLACE_ZH[key]) return PLACE_ZH[key];

  // 去掉常见行政区前后缀后再匹配
  const stripped = key
    .replace(/^(state of|city of|county of|province of|region of|municipality of|district of|greater|metro)\s+/i, '')
    .replace(
      /\s+(community development council|special administrative region|autonomous region|metropolitan area|metropolitan|municipality|governorate|prefecture|province|district|region|county|city|state|township|borough|parish|canton|voivodeship|oblast|krai|sar)$/i,
      ''
    )
    .replace(/-(shi|fu|to|ken|do|si|gu|gun)$/i, '')
    .trim();
  if (stripped && PLACE_ZH[stripped]) return PLACE_ZH[stripped];

  // 处理带斜杠/逗号的复合英文地名（取首段尝试匹配）
  const head = stripped.split(/\s*[,/]\s*/)[0].trim();
  if (head && head !== stripped && PLACE_ZH[head]) return PLACE_ZH[head];

  return '';
}

function formatPlace(code, country, region, city) {
  let cc = String(code || '').trim().toUpperCase();
  const rawCountry = String(country || '').trim();
  if (rawCountry.includes('台湾') && cc === 'CN') cc = 'TW';
  const flag = flagEmoji(cc);
  const countryZh = COUNTRY_ZH[cc] || (hasCJK(rawCountry) ? rawCountry : '');

  const parts = [];
  if (cc !== 'CN' && countryZh) {
    parts.push(countryZh);
  }

  const cleanRegion = cleanRegionPart(region, cc, countryZh);
  const cleanCity = cleanRegionPart(city, cc, countryZh);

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

function cleanRegionPart(raw, cc, countryZh) {
  let text = String(raw || '').trim();
  if (!text) return '';
  text = text.split(/\s+or\s+/i)[0].trim();
  // 去掉括号里的纯英文附注（如 "首尔 (Seoul)"）
  text = text.replace(/[（(][A-Za-z0-9\s.,'-]+[)）]/g, '').trim();

  // 先尝试把纯英文或混合英文地名查字典转中文
  if (!hasCJK(text)) {
    const mapped = lookupPlaceZh(text, cc);
    if (!mapped) return '';
    text = mapped;
  } else if (/[A-Za-z]/.test(text)) {
    // 含中文又夹杂英文时（如 "香港 Kwai Chung"），提取或翻译英文段
    const cnOnly = text.replace(/[A-Za-z0-9.,'-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const enOnly = text.replace(/[\u4e00-\u9fff]+/g, ' ').replace(/\s+/g, ' ').trim();
    const enMapped = enOnly ? lookupPlaceZh(enOnly, cc) : '';
    text = enMapped && !samePlace(enMapped, cnOnly) ? (cnOnly ? `${cnOnly} ${enMapped}` : enMapped) : cnOnly;
  }

  text = text.replace(/^(中国|香港特别行政区|澳门特别行政区)\s*/, '');
  if (countryZh === '中国') {
    text = text.replace(/(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区)$/, '');
  }
  return hasCJK(text) ? text.trim() : '';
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
