// 駅名を検索用の形にする（#163）。「駅」の付け外し・かっこ書き・全角半角・空白の違いを吸収する。
// 例: 「中之島（大阪国際会議場）駅」→「中之島」、「桜木町駅」→「桜木町」
export function normStation(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, "")
    .replace(/駅$/, "")
    .trim();
}
