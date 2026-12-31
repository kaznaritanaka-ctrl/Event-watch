const UA = "ExpoGraphBot/1.0 (+https://event.ai-investment-research.net/about)";
async function post(form: [string, string][]) {
  const body = new URLSearchParams(form).toString();
  const r = await fetch("https://www.zenkoubun.jp/search/search.php", { method: "POST", body, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" } });
  return r.text();
}
const f = (status: string, limit: string): [string, string][] => [["status", status], ["limit", limit], ["year_area", "1900;2040"], ["pref_name", "香川県"], ["seat[]", "3"], ["seat[]", "4"], ["keyword", ""]];
console.log("COUNT", (await post(f("0", "0"))).slice(0, 300));
await new Promise((r) => setTimeout(r, 2000));
const html = await post(f("1", "0"));
console.log(html.slice(0, 5000));
