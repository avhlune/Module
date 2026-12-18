// Single-language YouTube subtitle translation using the translator mode.
// Only caption text is sent to Google Translate; failures preserve YouTube's original body.
(function () {
  const finishOriginal = () => $done({});
  const readArg = () => typeof $argument === "string" ? JSON.parse($argument) : ($argument || {});
  const statusCode = (r) => {
    const v = r?.statusCode ?? r?.status ?? 200;
    if (typeof v === "number") return v;
    const m = String(v).match(/\b(\d{3})\b/);
    return m ? Number(m[1]) : 0;
  };
  const xmlDecode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, k) => {
    const named = {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"};
    if (named[k]) return named[k];
    const cp = k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1));
    try { return String.fromCodePoint(cp); } catch (_) { return ""; }
  });
  const xmlEncode = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const translateResponse = (raw) => {
    const data = JSON.parse(raw);
    let rows;
    if (Array.isArray(data) && Array.isArray(data[0])) {
      rows = data[0].map(x => x?.[0] ?? "");
      if (data.length === 1 && rows.length > 1) rows.pop();
    } else if (Array.isArray(data?.sentences)) {
      rows = data.sentences.map(x => x?.trans ?? "");
    } else throw new Error("Unsupported translation response");
    return rows.join("").split(/\r\n?|\n/);
  };
  try {
    const arg = readArg();
    let target = String(arg.captionLang || "zh-Hans").trim();
    if (/^(off|false|0)$/i.test(target)) return finishOriginal();
    if (/^(zh|zh-cn|zh-hans|zh-sg)$/i.test(target)) target = "zh-CN";
    else if (/^(zh-tw|zh-hant|zh-hk)$/i.test(target)) target = "zh-TW";
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(target)) return finishOriginal();

    const url = new URL($request.url);
    if (!/^\/(api\/timedtext)$/.test(url.pathname)) return finishOriginal();
    const raw = $response?.body;
    if (typeof raw !== "string" || !raw || statusCode($response) !== 200) return finishOriginal();
    const sourceRaw = url.searchParams.get("lang") || "auto";
    const source = /^(zh|zh-cn|zh-hans|zh-sg)$/i.test(sourceRaw) ? "zh-CN" : sourceRaw;
    if (source.toLowerCase() === target.toLowerCase()) return finishOriginal();

    const entries = new Map();
    const add = (text, replace) => {
      const key = text.replace(/\s+/g," ").trim();
      if (!key || key.length > 5000) return;
      if (!entries.has(key)) entries.set(key, []);
      entries.get(key).push(replace);
    };
    let output;
    if (/^\s*\{/.test(raw)) {
      const obj = JSON.parse(raw);
      if (!Array.isArray(obj.events)) return finishOriginal();
      for (const event of obj.events) {
        if (!Array.isArray(event.segs)) continue;
        const text = event.segs.map(s => s?.utf8 || "").join("");
        add(text, value => { event.segs = [{utf8:value}]; });
      }
      output = () => JSON.stringify(obj);
    } else if (/^\s*WEBVTT\b/.test(raw)) {
      const parts = [];
      let last = 0, match;
      const re = /(^[\d:.]+[ \t]+-->[^\n]*\n)([^\r\n]+(?:\r?\n[^\r\n]+)*)/gm;
      while ((match = re.exec(raw))) {
        parts.push(raw.slice(last, match.index + match[1].length));
        const i = parts.length;
        parts.push(match[2]);
        last = match.index + match[0].length;
        add(xmlDecode(match[2].replace(/<[^>]*>/g,"")), value => { parts[i] = xmlEncode(value); });
      }
      parts.push(raw.slice(last));
      if (!entries.size) return finishOriginal();
      output = () => parts.join("");
    } else if (/<(?:timedtext|transcript|tt)\b/i.test(raw)) {
      const parts = [];
      let last = 0, match;
      const re = /(<(p|text)\b[^>]*>)([\s\S]*?)<\/\2\s*>/gi;
      while ((match = re.exec(raw))) {
        parts.push(raw.slice(last, match.index + match[1].length));
        const i = parts.length;
        parts.push(match[3]);
        last = match.index + match[1].length + match[3].length;
        const plain = xmlDecode(match[3].replace(/<br\s*\/?>/gi," ").replace(/<[^>]*>/g,""));
        add(plain, value => { parts[i] = xmlEncode(value); });
      }
      parts.push(raw.slice(last));
      if (!entries.size) return finishOriginal();
      output = () => parts.join("");
    } else return finishOriginal();

    const api = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" + encodeURIComponent(source) + "&tl=" + encodeURIComponent(target) + "&q=";
    const batches = [];
    let batch = [], length = 0;
    for (const key of entries.keys()) {
      const n = encodeURIComponent(key).length + 3;
      if (n > 5000) return finishOriginal();
      if (length + n > 5000 || batch.length >= 120) { batches.push(batch); batch = []; length = 0; }
      batch.push(key); length += n;
    }
    if (batch.length) batches.push(batch);
    const doneKeys = new Set();
    let failed = false;
    const worker = async () => {
      while (batches.length && !failed) {
        const rows = batches.shift();
        await new Promise(resolve => {
          $httpClient.get({
            url: api + encodeURIComponent(rows.join("\r")), timeout: 5,
            "auto-cookie": false, "auto-redirect": false,
            headers: {Accept:"*/*", "User-Agent":"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1", Referer:"https://translate.google.com"}
          }, (err, res, body) => {
            try {
              if (err || !res || statusCode(res) !== 200) throw new Error("Translation request failed");
              const translated = translateResponse(body);
              if (translated.length !== rows.length || translated.some(x => !x.trim())) throw new Error("Incomplete translation response");
              rows.forEach((key, i) => {
                let value = translated[i].replace(/\s+/g," ").trim();
                const cjk = /^(zh|ja|ko)/i.test(target);
                const max = cjk ? 36 : 84;
                const chars = Array.from(value);
                if (chars.length > max) {
                  let cut = chars.slice(0, max - 1).join("");
                  if (!cjk) cut = cut.replace(/\s+\S*$/, "");
                  value = cut.trimEnd() + "…";
                }
                entries.get(key).forEach(replace => replace(value));
                doneKeys.add(key);
              });
            } catch (_) { failed = true; }
            resolve();
          });
        });
      }
    };
    Promise.all([worker(),worker(),worker()]).then(() => {
      if (failed || doneKeys.size !== entries.size) return finishOriginal();
      $done({body:output()});
    }).catch(finishOriginal);
  } catch (_) { finishOriginal(); }
})();
