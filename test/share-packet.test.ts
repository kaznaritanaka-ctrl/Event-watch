// おすすめパケット（案1）とウォッチ token の再発行（案4）。
// 設計メモ「Muse ネットワーク前提の機能 4 案」（2026-12-26）:
// パケットは事実だけを渡し、理由は勧める側が書く。ウォッチの token は
// 共有の資格情報なので、漏れたときのために再発行（旧 token の失効）を用意する。
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import worker from "../src/index";
import type { Env } from "../src/env";

let db: D1Database;
let env: Env;

const call = async (path: string, init?: RequestInit) => worker.fetch(new Request("http://test.local" + path, init), env);
const rpc = async (msg: unknown) =>
  worker.fetch(
    new Request("http://test.local/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(msg) }),
    env,
  );

beforeEach(async () => {
  db = createTestDb();
  env = { DB: db, PUBLIC_BASE_URL: "https://expograph.example", CONTACT_URL: "https://expograph.example/about" } as Env;
  await db
    .prepare(
      `INSERT INTO events (id, name, normalized_name, attendance_mode, pref_code, start_date, end_date, start_time, end_time, venue_name, source_url, url, fetched_at, confidence, created_at, updated_at)
       VALUES ('ev1', 'ロボット展示会 2099', 'ロボット展示会 2099', 'offline', '27', '2099-05-15', '2099-05-16', '10:00', '17:00', 'テスト会場', 'https://example.jp/official', 'https://example.jp/official', '2026-01-01T00:00:00Z', 0.95, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    )
    .run();
});

describe("おすすめパケット", () => {
  it("share.txt が事実の紹介文を返す", async () => {
    const res = await call("/v1/events/ev1/share.txt");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("【イベント紹介】ロボット展示会 2099");
    expect(body).toContain("2099年5月15日");
    expect(body).toContain("テスト会場");
    expect(body).toContain("公式: https://example.jp/official");
    expect(body).toContain("出典: https://example.jp/official");
    expect(body).toContain("照合度: 0.95");
    expect(body).toContain("/v1/events/ev1.ics");
  });

  it("無いイベントは 404", async () => {
    expect((await call("/v1/events/nope/share.txt")).status).toBe(404);
  });

  it("詳細 JSON の links に share が入る", async () => {
    const j: any = await (await call("/v1/events/ev1")).json();
    expect(j.links.share).toBe("https://expograph.example/v1/events/ev1/share.txt");
  });

  it("MCP の get_share_packet でも同じ紹介文が取れる", async () => {
    const r: any = await (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_share_packet", arguments: { id: "ev1" } } })).json();
    expect(r.result.content[0].text).toContain("【イベント紹介】ロボット展示会 2099");
  });

  it("MCP の recommend_event プロンプトが、理由は自分の言葉で書く手順を返す", async () => {
    const list: any = await (await rpc({ jsonrpc: "2.0", id: 2, method: "prompts/list" })).json();
    expect(list.result.prompts.map((x: any) => x.name)).toContain("recommend_event");
    const p: any = await (await rpc({ jsonrpc: "2.0", id: 3, method: "prompts/get", params: { name: "recommend_event", arguments: { event_id: "ev1" } } })).json();
    const text = p.result.messages[0].content.text;
    expect(text).toContain("get_share_packet（id = ev1）");
    expect(text).toContain("自分の言葉");
  });
});

describe("共同検索のプロンプトと案内（llms）", () => {
  it("plan_joint_events が中点検索と空き日の扱いを含む手順を返す", async () => {
    const list: any = await (await rpc({ jsonrpc: "2.0", id: 4, method: "prompts/list" })).json();
    expect(list.result.prompts.map((x: any) => x.name)).toContain("plan_joint_events");
    const p: any = await (await rpc({ jsonrpc: "2.0", id: 5, method: "prompts/get", params: { name: "plan_joint_events", arguments: { base_a: "大阪", base_b: "神戸", window_from: "2099-05-01", window_to: "2099-05-31" } } })).json();
    const text = p.result.messages[0].content.text;
    expect(text).toContain("中点");
    expect(text).toContain("near=");
    expect(text).toContain("radius_km=10");
    expect(text).toContain("検索条件として ExpoGraph に送信");
    expect(text).toContain("ExpoGraph は関与しない");
  });

  it("llms.txt に関心カードの形式とウォッチ共有・再発行の作法が載る", async () => {
    const body = await (await call("/llms.txt")).text();
    expect(body).toContain("関心カード");
    expect(body).toContain('"genres"');
    expect(body).toContain("rotate-token");
    expect(body).toContain("get_share_packet");
    const en = await (await call("/llms.en.txt")).text();
    expect(en).toContain("Interest card");
    expect(en).toContain("rotate-token");
  });
});

describe("ウォッチ token の再発行", () => {
  it("再発行すると旧 token が無効になり、新 token で変更が読める", async () => {
    const created: any = await (
      await call("/v1/watches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "共有テスト", query: { genre: "academic" } }) })
    ).json();
    expect(created.token).toBeTruthy();

    const wrong = await call(`/v1/watches/${created.id}/rotate-token`, { method: "POST", headers: { Authorization: "Bearer wrong-token" } });
    expect(wrong.status).toBe(401);

    const rotatedRes = await call(`/v1/watches/${created.id}/rotate-token`, { method: "POST", headers: { Authorization: `Bearer ${created.token}` } });
    expect(rotatedRes.status).toBe(200);
    const rotated: any = await rotatedRes.json();
    expect(rotated.token).not.toBe(created.token);
    expect(rotated.ical_url).toContain(rotated.token);

    const oldChanges = await call(`/v1/watches/${created.id}/changes`, { headers: { Authorization: `Bearer ${created.token}` } });
    expect(oldChanges.status).toBe(401);
    const newChanges = await call(`/v1/watches/${created.id}/changes`, { headers: { Authorization: `Bearer ${rotated.token}` } });
    expect(newChanges.status).toBe(200);
    const oldIcs = await call(`/w/${created.token}.ics`);
    expect(oldIcs.status).toBe(404);
  });
});

describe("共同検索の実行", () => {
  it("エージェントが検索の位置引数と紹介の必須引数を発見できる", async () => {
    const list: any = await (await rpc({ jsonrpc: "2.0", id: 10, method: "tools/list" })).json();
    const schema = (name: string) => list.result.tools.find((t: any) => t.name === name).inputSchema;
    expect(schema("search_events").properties).toMatchObject({ near: { type: "string" }, radius_km: { type: "number" } });
    expect(schema("get_share_packet").required).toEqual(["id"]);
  });

  it("時刻がない場合は終日と断定しない", async () => {
    await db.prepare("UPDATE events SET start_time=NULL, end_time=NULL WHERE id='ev1'").run();
    expect(await (await call("/v1/events/ev1/share.txt")).text()).toContain("開催時刻未確認");
  });

  it.each(["start", "ending"])("矩形の角が1バッチ続いても円内の全件を返す (%s)", async (sort) => {
    const venues = (await db.prepare("SELECT id FROM venues ORDER BY id LIMIT 2").all<{ id: string }>()).results;
    // 半径5km。矩形の角は約5.7km、中心側は約1.1km。
    for (const [i, v] of venues.entries()) {
      await db.prepare("UPDATE venues SET lat=?1, lng=?2 WHERE id=?3")
        .bind(i ? 35.01 : 35.04, i ? 135 : 135.04, v.id).run();
    }
    for (let i = 0; i < 37; i++) {
      await db.prepare(`INSERT INTO events (id,name,normalized_name,attendance_mode,pref_code,start_date,end_date,venue_id,source_url,fetched_at,created_at,updated_at)
        SELECT ?1,name,normalized_name,attendance_mode,pref_code,start_date,end_date,?2,source_url,fetched_at,created_at,updated_at FROM events WHERE id='ev1'`)
        .bind("loc" + (100 + i), venues[i < 33 ? 0 : 1].id).run();
    }
    const query = async (cursor?: string) => {
      const r: any = await (await rpc({ jsonrpc: "2.0", id: 11, method: "tools/call", params: {
        name: "search_events", arguments: { near: "35,135", radius_km: 5, sort, from: "2099-05-15", limit: 2, cursor },
      } })).json();
      expect(r.result.isError).toBe(false);
      return r.result.structuredContent;
    };
    const first = await query();
    expect(first.items.map((i: any) => i.id)).toEqual(["loc133", "loc134"]);
    expect(first.next_cursor).toBeTruthy();
    const last = await query(first.next_cursor);
    expect(last.items.map((i: any) => i.id)).toEqual(["loc135", "loc136"]);
    expect(last.next_cursor).toBeNull();

    const id = first.items[0].id;
    const invoke = async (name: string, args: object) => {
      const response: any = await (await rpc({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name, arguments: args } })).json();
      expect(response.result.isError).toBe(false);
      return response.result;
    };
    const packet = await invoke("get_share_packet", { id });
    expect(packet.content[0].text).toContain(`/v1/events/${id}.ics`);
    const calendar = await invoke("get_ics", { ids: [id] });
    expect(calendar.structuredContent.ics).toContain("BEGIN:VEVENT");
    expect(calendar.structuredContent.missing).toEqual([]);
  });
});
