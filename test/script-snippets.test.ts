import { describe, expect, it } from "vitest";
import { scriptSnippets } from "../src/ingest/relay";

describe("scriptSnippets", () => {
  it("スクリプト内の語の前後を抜き出す", () => {
    const js = "a".repeat(1000) + "$.ajax({url:'/event/ajax_search/',type:'POST',data:{page:p}})" + "b".repeat(2000) + "ajax_search again";
    const out = scriptSnippets(js, "ajax_search");
    expect(out).toContain("type:'POST'");
    expect(out.split("--- @").length - 1).toBe(2);
    expect(scriptSnippets(js, "nothing")).toBe("");
  });
});
