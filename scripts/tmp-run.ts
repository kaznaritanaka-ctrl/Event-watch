const UA = "ExpoGraphBot/1.0 (+https://event.ai-investment-research.net/about)";
async function post(form: Record<string, string>) {
  const body = new URLSearchParams(form).toString();
  const r = await fetch("https://www.zenkoubun.jp/search/search.php", { method: "POST", body, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" } });
  return r.text();
}
const base = { block: "", year_area: "", pref_name: "香川県", seat: "3", management: "", stage: "", use: "", type: "", prg2: "", keyword: "" };
console.log("COUNT", await post({ status: "0", limit: "20", ...base }));
const html = await post({ status: "1", limit: "20", ...base });
console.log(html.slice(0, 6000));
