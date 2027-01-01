// scripts/usage/to-issue.mjs の型（テストから読むため）
export const CLASS_OF: Record<string, string>;
export const ISSUE_BODY: string;
export function buildUsageComment(
  rows: {
    byChannel?: { channel: string; client: string; kind: string; n: number | string }[];
    search?: { channel: string; total: number | string; zero: number | string }[];
    tools?: { tool: string; n: number | string }[];
    pages?: { page: string; n: number | string }[];
  },
  from: string,
  to: string,
): string;
