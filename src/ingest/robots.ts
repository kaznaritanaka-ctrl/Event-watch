// robots.txt の解釈（Allow / Disallow の最長一致）。
export interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelay?: number;
}

export function parseRobots(body: string, agent: string): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let cur: { agents: string[]; rules: RobotsRules } | null = null;
  let lastWasAgent = false;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" && val) cur.rules.allow.push(val);
    else if (key === "disallow" && val) cur.rules.disallow.push(val);
    else if (key === "crawl-delay") {
      const n = Number(val);
      if (!Number.isNaN(n)) cur.rules.crawlDelay = n;
    }
  }
  const a = agent.toLowerCase();
  const specific = groups.filter((g) => g.agents.some((x) => x !== "*" && a.includes(x)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  const merged: RobotsRules = { allow: [], disallow: [] };
  for (const g of chosen) {
    merged.allow.push(...g.rules.allow);
    merged.disallow.push(...g.rules.disallow);
    if (g.rules.crawlDelay !== undefined) merged.crawlDelay = g.rules.crawlDelay;
  }
  return merged;
}

function patternToRegex(p: string): RegExp {
  const anchored = p.endsWith("$");
  const body = (anchored ? p.slice(0, -1) : p).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp("^" + body + (anchored ? "$" : ""));
}

export function isAllowed(rules: RobotsRules, pathWithQuery: string): boolean {
  let best: { len: number; allow: boolean } | null = null;
  for (const p of rules.allow) if (patternToRegex(p).test(pathWithQuery) && (!best || p.length >= best.len)) best = { len: p.length, allow: true };
  for (const p of rules.disallow) if (patternToRegex(p).test(pathWithQuery) && (!best || p.length > best.len)) best = { len: p.length, allow: false };
  return best ? best.allow : true;
}
