const done = (value = {}) => $done(value);
try {
  const arg = typeof $argument === "string" ? JSON.parse($argument) : ($argument || {});
  const language = String(arg.captionLang || "zh-Hans").trim();
  if (/^(off|false|0)$/i.test(language)) return done();
  const url = new URL($request.url);
  if (url.pathname !== "/api/timedtext" || !url.searchParams.has("tlang")) return done();
  const signed = (url.searchParams.get("sparams") || "").split(",");
  if (signed.includes("tlang")) return done();
  url.searchParams.delete("tlang");
  url.searchParams.delete("subtype");
  done({url:url.toString()});
} catch (_) {
  done();
}
