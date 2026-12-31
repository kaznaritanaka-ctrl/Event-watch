import { describe, it, expect } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { handleApi } from "../src/api/routes";
import type { Env } from "../src/env";
import { jstDate } from "../src/lib/time";
import { shift } from "../src/web/months";

const base = "https://expograph.example";
function fixture() {
  const env = { DB: createTestDb(), PUBLIC_BASE_URL: base } as Env;
  const get = async (path: string, status=200) => {
    const res = await handleApi(new Request(base+path),env);
    expect(res?.status,path).toBe(status);
    return res!.text();
  };
  const add = async (id: string, start: string, end=start, pref="27") => {
    await env.DB.prepare(`INSERT INTO events (id,name,normalized_name,pref_code,start_date,end_date,source_url,fetched_at,confidence,created_at,updated_at)
      VALUES (?1,?2,?2,?3,?4,?5,'https://example.org/','2026-12-30',0.8,'2026-12-30','2026-12-30')`)
      .bind(id,id+" <講座>",pref,start,end).run();
  };
  return { get, add, db: env.DB };
}

describe("地域・月別 HTML",()=>{
  it("全国から地域と月へたどれ、空の月はサイトマップに載せない",async()=>{
    const {get,add}=fixture();
    const ym=jstDate().slice(0,7);
    await add("local",ym+"-01",shift(ym,1)+"-02");
    expect(await get("/events/")).toContain("/events/kansai/");
    const hub=await get("/events/kansai/");
    const xml=await get("/sitemap-pages.xml");
    for (const s of [hub,xml]) {
      expect(s).toContain("/events/kansai/"+ym+"/");
      expect(s).toContain("/events/kansai/"+shift(ym,1)+"/");
      expect(s).not.toContain("/events/kansai/"+shift(ym,2)+"/");
    }
    expect(xml).not.toContain("/events/kanto/");
  });
  it("年をまたぐ会期とオンラインを含み中止・他地域を除外する",async()=>{
    const {get,add,db}=fixture();
    await add("cross","2026-12-31","2027-01-01");
    for (const id of ["other","remote","cancel"]) await add(id,"2027-01-02","2027-01-02",id==="cancel"?"27":"13");
    await db.prepare("UPDATE events SET attendance_mode='online' WHERE id='remote'").run();
    await db.prepare("UPDATE events SET status='cancelled' WHERE id='cancel'").run();
    const stem="/events/kansai/2027-01";
    const html=await get(stem+"/");
    for (const s of [html,await get(stem+".txt"),await get(stem+".csv")]) {
      expect(s).toContain("/e/cross/");
      expect(s).toContain("/e/remote/");
      expect(s).not.toMatch(/\/e\/(other|cancel)\//);
    }
    expect(html).toContain('rel="canonical" href="'+base+stem+'/"');
    expect(html).toContain("&lt;講座&gt;");
    expect(html).toContain("/events/kansai/2026-12/");
    expect(html).toContain("/v1/events/cross.ics");
    const graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])["@graph"];
    expect(graph[1].itemListElement.map((x:any)=>x.url)).toEqual([base+"/e/cross/",base+"/e/remote/"]);
    expect(await get("/events/kansai/2027-02/")).toContain('content="noindex"');
    for (const p of ["bad/","kansai/2027-13/","kansai/2027-01/page/1/","kansai/2027-01/page/2/"]) await get("/events/"+p,404);
  });
  it("同日101件のページ境界で重複・欠落しない",async()=>{
    const {get,add}=fixture();
    for(let i=0;i<101;i++) await add("ev"+String(i).padStart(3,"0"),"2027-01-01");
    const path="/events/kansai/2027-01/";
    const first=await get(path), second=await get(path+"page/2/");
    expect(first).toContain(path+"page/2/");
    expect(first.match(/<article>/g)).toHaveLength(100);
    expect(first).not.toContain("/e/ev100/");
    expect(second.match(/<article>/g)).toHaveLength(1);
    expect(second).toContain("/e/ev100/");
    expect(second).toContain('rel="canonical" href="'+base+path+'page/2/"');
  });
});
