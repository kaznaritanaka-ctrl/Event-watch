import { describe, expect, it } from "vitest";
// @ts-expect-error JS のスクリプト
import { issueFor, mask } from "../scripts/feedback/to-issues.mjs";

describe("要望の Issue 転記", () => {
  it("メールアドレスと電話番号を伏せる", () => {
    expect(mask("連絡は taro.yamada@example.co.jp か 090-1234-5678 へ")).toBe("連絡は ［メールアドレス省略］ か ［電話番号省略］ へ");
    expect(mask("2026-12-15 開催")).toBe("2026-12-15 開催");
  });
  it("本文はコードブロックに入れ、フェンスを閉じさせない", () => {
    const { title, body } = issueFor({ id: "01X", kind: "add_venue", message: "会場を追加して\n````\n@someone", via: "mcp", created_at: "2026-12-15T00:00:00Z", event_id: null, url: "https://example.com/" });
    expect(title).toBe("[要望] add_venue: 会場を追加して");
    expect(body).toContain("````text\n会場を追加して\n```\n@someone\n````");
    expect(body).toContain("参考 URL: `https://example.com/`");
  });
  it("題名の @ は全角にして、GitHub の利用者に通知しない", () => {
    const { title } = issueFor({ id: "01Y", kind: "bug", message: "@octocat さんへ", via: "rest", created_at: "2026-12-26T00:00:00Z", event_id: null, url: null });
    expect(title).toBe("[要望] bug: ＠octocat さんへ");
  });
});
