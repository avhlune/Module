const u = new URL($request.url);
const p = typeof $argument === "string" ? JSON.parse($argument) : ($argument || {});
let lang = p.captionLang || "zh-Hans";
if (lang === "zh-CN") lang = "zh-Hans";
if (lang !== "off" && !u.searchParams.has("tlang")) {
  const source = u.searchParams.get("lang") || "";
  if (source.split(/[-_]/)[0].toLowerCase() !== lang.split(/[-_]/)[0].toLowerCase()) {
    u.searchParams.set("tlang", lang);
    u.searchParams.set("subtype", "Official");
  }
}
$done({ url: u.toString() });
