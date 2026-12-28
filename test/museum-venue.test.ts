import { expect, it } from "vitest";
import { createTestDb } from "../scripts/sqlite-d1";
import { loadLookup, matchVenueByText } from "../src/ingest/store";

it("自然史博物館という共通部分だけで他県の施設を大阪に寄せない", async () => {
  const { venues } = await loadLookup(createTestDb());
  for (const name of ["大阪市立自然史博物館", "Osaka Museum of Natural History"]) {
    expect(matchVenueByText(name, venues)?.id).toBe("v-omnh");
  }
  for (const name of ["和歌山県立自然史博物館", "倉敷市立自然史博物館"]) {
    expect(matchVenueByText(name, venues)?.id).not.toBe("v-omnh");
  }
});
