/**
 * 稳定的 JSON 规范化：对象键按字典序递归排序，数组保持原顺序。
 * 用于报价指纹，避免 MySQL JSON 或不同写入路径造成的字段顺序差异被误判为内容变化。
 */
export function canonicalJson(value: unknown): string {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return value;
    }
  }
  return JSON.stringify(sortValue(parsed)) ?? "null";
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(source).sort().map((name) => [name, sortValue(source[name])]));
  }
  return value;
}
