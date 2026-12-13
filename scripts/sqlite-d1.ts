// node:sqlite の上に D1 の最小限の API を載せる（テストと GitHub Pages 用の静的ビルドで使う）。
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private params: unknown[] = []) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params.map((p) => (p === undefined ? null : p)));
  }
  async all<T>() {
    const rows = this.db.prepare(this.sql).all(...(this.params as any[])) as T[];
    return { results: rows.map((r) => ({ ...r })), success: true, meta: {} };
  }
  async first<T>(col?: string) {
    const row = this.db.prepare(this.sql).get(...(this.params as any[])) as any;
    if (!row) return null;
    return (col ? row[col] : { ...row }) as T;
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...(this.params as any[]));
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

/** path を省略するとメモリ上に作る。ファイルが既にあれば、未適用のマイグレーションだけを流す。種データ（upsert）は毎回流す */
export function createSqliteD1(path = ":memory:"): D1Database {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)");
  const done = new Set((db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name));
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    db.exec(readFileSync(new URL(f, dir), "utf8"));
    db.prepare("INSERT INTO _migrations (name) VALUES (?)").run(f);
  }
  db.exec(readFileSync(new URL("../seed/seed.sql", import.meta.url), "utf8"));
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
  return d1 as unknown as D1Database;
}

export const createTestDb = () => createSqliteD1();
