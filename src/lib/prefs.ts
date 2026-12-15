// 都道府県の JIS コードと名称（全国）。住所や題名から府県を推し量るのにも使う。
export const PREFS: { code: string; name: string; short: string; region: string }[] = [
  { code: "01", name: "北海道", short: "北海道", region: "hokkaido" },
  { code: "02", name: "青森県", short: "青森", region: "tohoku" },
  { code: "03", name: "岩手県", short: "岩手", region: "tohoku" },
  { code: "04", name: "宮城県", short: "宮城", region: "tohoku" },
  { code: "05", name: "秋田県", short: "秋田", region: "tohoku" },
  { code: "06", name: "山形県", short: "山形", region: "tohoku" },
  { code: "07", name: "福島県", short: "福島", region: "tohoku" },
  { code: "08", name: "茨城県", short: "茨城", region: "kanto" },
  { code: "09", name: "栃木県", short: "栃木", region: "kanto" },
  { code: "10", name: "群馬県", short: "群馬", region: "kanto" },
  { code: "11", name: "埼玉県", short: "埼玉", region: "kanto" },
  { code: "12", name: "千葉県", short: "千葉", region: "kanto" },
  { code: "13", name: "東京都", short: "東京", region: "kanto" },
  { code: "14", name: "神奈川県", short: "神奈川", region: "kanto" },
  { code: "15", name: "新潟県", short: "新潟", region: "chubu" },
  { code: "16", name: "富山県", short: "富山", region: "chubu" },
  { code: "17", name: "石川県", short: "石川", region: "chubu" },
  { code: "18", name: "福井県", short: "福井", region: "chubu" },
  { code: "19", name: "山梨県", short: "山梨", region: "chubu" },
  { code: "20", name: "長野県", short: "長野", region: "chubu" },
  { code: "21", name: "岐阜県", short: "岐阜", region: "chubu" },
  { code: "22", name: "静岡県", short: "静岡", region: "chubu" },
  { code: "23", name: "愛知県", short: "愛知", region: "chubu" },
  { code: "24", name: "三重県", short: "三重", region: "kansai" },
  { code: "25", name: "滋賀県", short: "滋賀", region: "kansai" },
  { code: "26", name: "京都府", short: "京都", region: "kansai" },
  { code: "27", name: "大阪府", short: "大阪", region: "kansai" },
  { code: "28", name: "兵庫県", short: "兵庫", region: "kansai" },
  { code: "29", name: "奈良県", short: "奈良", region: "kansai" },
  { code: "30", name: "和歌山県", short: "和歌山", region: "kansai" },
  { code: "31", name: "鳥取県", short: "鳥取", region: "chugoku" },
  { code: "32", name: "島根県", short: "島根", region: "chugoku" },
  { code: "33", name: "岡山県", short: "岡山", region: "chugoku" },
  { code: "34", name: "広島県", short: "広島", region: "chugoku" },
  { code: "35", name: "山口県", short: "山口", region: "chugoku" },
  { code: "36", name: "徳島県", short: "徳島", region: "shikoku" },
  { code: "37", name: "香川県", short: "香川", region: "shikoku" },
  { code: "38", name: "愛媛県", short: "愛媛", region: "shikoku" },
  { code: "39", name: "高知県", short: "高知", region: "shikoku" },
  { code: "40", name: "福岡県", short: "福岡", region: "kyushu" },
  { code: "41", name: "佐賀県", short: "佐賀", region: "kyushu" },
  { code: "42", name: "長崎県", short: "長崎", region: "kyushu" },
  { code: "43", name: "熊本県", short: "熊本", region: "kyushu" },
  { code: "44", name: "大分県", short: "大分", region: "kyushu" },
  { code: "45", name: "宮崎県", short: "宮崎", region: "kyushu" },
  { code: "46", name: "鹿児島県", short: "鹿児島", region: "kyushu" },
  { code: "47", name: "沖縄県", short: "沖縄", region: "kyushu" },
];
export const REGION_NAMES: Record<string, string> = { hokkaido: "北海道", tohoku: "東北", kanto: "関東", chubu: "中部", kansai: "関西（近畿）", chugoku: "中国", shikoku: "四国", kyushu: "九州・沖縄" };

/** 府県名を書かずに使われることの多い地名（題名の「in 日本橋」などから府県を推し量る） */
const PLACE_HINTS: [RegExp, string][] = [
  [/札幌|函館|旭川/, "01"],
  [/仙台/, "04"],
  [/つくば/, "08"],
  [/さいたま|大宮/, "11"],
  [/幕張/, "12"],
  [/日本橋|丸の内|品川|渋谷|新宿|池袋|六本木|有明|お台場|秋葉原|東京ビッグサイト/, "13"],
  [/横浜|川崎|みなとみらい|パシフィコ|日吉|矢上|湘南藤沢/, "14"],
  [/金沢/, "17"],
  [/浜松/, "22"],
  [/名古屋|常滑|豊橋|豊田|岡崎|春日井|小牧|蒲郡|刈谷/, "23"],
  [/梅田|中之島|難波|なんば|心斎橋|天王寺|堺市|東大阪/, "27"],
  [/神戸|姫路|尼崎/, "28"],
  [/広島市/, "34"],
  [/博多|天神|北九州|小倉/, "40"],
  [/那覇/, "47"],
];

/**
 * 会場名・住所だけで使う手がかり（loose=true のとき）。学会の一覧は会場を大学名や英語で書くことが多い。
 * 題名には使わない（「東北大学 東京フォーラム」のように開催地と違う地名が入るため）
 */
const VENUE_HINTS: [RegExp, string][] = [
  [/\bSapporo\b|\bHokkaido\b/i, "01"],
  [/東北大学|\bSendai\b|\bTohoku Univ/i, "04"],
  [/\bKoriyama\b|\bFukushima\b/i, "07"],
  [/筑波大学|\bTsukuba\b/i, "08"],
  [/\bSaitama\b|\bOmiya\b/i, "11"],
  [/\bChiba\b|\bMakuhari\b/i, "12"],
  [/早稲田|慶應義塾大学\s*三田|東京科学大学|東工大|大岡山|本郷キャンパス|駒場|KFC Hall|両国|\bTokyo\b/i, "13"],
  [/\bYokohama\b|\bKawasaki\b|\bPacifico\b/i, "14"],
  [/\bNiigata\b/i, "15"],
  [/\bToyama\b/i, "16"],
  [/\bKanazawa\b/i, "17"],
  [/\bHamamatsu\b|\bShizuoka\b|ACT CITY/i, "22"],
  [/名城大学|中部大学|\bNagoya\b|\bAichi\b/i, "23"],
  [/関西大学|千里山|中百舌鳥|\bOsaka\b|\bSakai\b/i, "27"],
  [/同志社|\bKyoto\b/i, "26"],
  [/\bKobe\b|\bHimeji\b|\bHyogo\b/i, "28"],
  [/\bNara\b/i, "29"],
  [/\bHiroshima\b/i, "34"],
  [/九州大学|伊都キャンパス|\bFukuoka\b|\bKitakyushu\b|\bKyushu Univ/i, "40"],
  [/\bKumamoto\b/i, "43"],
  [/\bOkinawa\b|\bNaha\b/i, "47"],
];

function findFirst(t: string, cands: [string, string][]): string | null {
  let best: { i: number; code: string } | null = null;
  for (const [name, code] of cands) {
    let from = 0;
    for (;;) {
      const i = t.indexOf(name, from);
      if (i < 0) break;
      // 「東京都」の中の「京都」を京都府としない
      if (!(name.startsWith("京都") && t[i - 1] === "東")) {
        if (!best || i < best.i) best = { i, code };
        break;
      }
      from = i + 1;
    }
  }
  return best?.code ?? null;
}

/**
 * 文字列から都道府県コードを推し量る。
 * loose=false（題名など）: 「〇〇県」のような正式名と、府県名を伴わない有名な地名だけを見る（人名の「千葉」「石川」などを府県と取り違えないため）
 * loose=true（住所・会場名）: 「大阪」のような短い名前も見る
 */
export function prefFromText(text: string | null | undefined, loose = false): string | null {
  if (!text) return null;
  const t = text.normalize("NFKC");
  const full = findFirst(t, PREFS.map((p) => [p.name, p.code] as [string, string]));
  if (full) return full;
  if (loose) {
    const short = findFirst(t, PREFS.filter((p) => p.short !== p.name).map((p) => [p.short, p.code] as [string, string]));
    if (short) return short;
  }
  for (const [re, code] of PLACE_HINTS) if (re.test(t)) return code;
  if (loose) for (const [re, code] of VENUE_HINTS) if (re.test(t)) return code;
  return null;
}

