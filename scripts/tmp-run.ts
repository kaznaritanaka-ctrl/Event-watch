import { execSync } from "node:child_process";
const UA = "ExpoGraphBot/0.1 (+https://event.ai-investment-research.net/about)";
for (const q of ["大阪府東大阪市荒本北1丁目4番17号", "大阪府大阪市中央区本町1丁目4番5号"]) {
  const g = await (await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`, { headers: { "User-Agent": UA } })).json();
  console.log("GEO", q, JSON.stringify(g.slice(0, 2)));
}
console.log(execSync("npx tsx scripts/probe.ts scripts/probe-urls.txt", { env: { ...process.env, PROBE_QUIET: "1" }, maxBuffer: 1 << 28 }).toString());
