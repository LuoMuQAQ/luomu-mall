#!/usr/bin/env node
/**
 * 保守清理 store.css / admin.css 中已无 TSX 引用的规则块。
 *
 * 规则：一个块只有在它所有选择器里出现的 `lm-*` / `adm-*` 类名都不再被任何
 * TSX 文件引用时才会被删除；只要有一个类仍在使用，整块保留。
 * `@media` / `@supports` 内部逐块处理，外壳保留；`@keyframes` / `@font-face` 不动。
 *
 *   node tools/clean-css.mjs            # 试运行，只报告
 *   node tools/clean-css.mjs --write    # 实际写回
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "..", "client", "src");
const write = process.argv.includes("--write");

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith(".tsx")) yield full;
  }
}

let source = "";
for await (const file of walk(src)) source += await readFile(file, "utf8");

function usedInTsx(className) {
  return source.includes(className);
}

/** 从一段选择器文本里提取所有 lm-/adm- 类名。 */
function classesIn(text) {
  return [...text.matchAll(/\.((?:lm|adm)-[a-z0-9][a-z0-9-]*)/g)].map((m) => m[1]);
}

/** 把一个 CSS 源串拆成顶层块：{ prelude, body, children } */
function splitBlocks(css) {
  const blocks = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) {
      blocks.push({ type: "text", text: css.slice(i) });
      break;
    }
    const prelude = css.slice(i, open);
    // 找到配对的右花括号
    let depth = 0;
    let j = open;
    for (; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    const body = css.slice(open + 1, j);
    const raw = css.slice(i, j + 1);
    const atMatch = /@(media|supports|container|layer)[^{]*$/.exec(prelude);
    if (atMatch) {
      blocks.push({ type: "at", prelude, body, raw, at: atMatch[1] });
    } else if (/@(keyframes|-webkit-keyframes|font-face|property)\b/.test(prelude)) {
      blocks.push({ type: "keep", raw });
    } else {
      blocks.push({ type: "rule", prelude, body, raw });
    }
    i = j + 1;
  }
  return blocks;
}

function ruleIsDead(prelude, body) {
  const text = prelude;
  const classes = classesIn(text);
  if (!classes.length) return false;
  // 选择器里出现非 lm-/adm- 的类（如 .tone-good、.is-home）时保守保留
  const otherClasses = [...text.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)]
    .map((m) => m[1])
    .filter((name) => !/^(lm|adm)-/.test(name));
  if (otherClasses.length) return false;
  // 块体内的声明里如果引用了 CSS 变量以外的东西（如 background-image url）仍可安全删除
  void body;
  return classes.every((name) => !usedInTsx(name));
}

function processCss(css) {
  const blocks = splitBlocks(css);
  const out = [];
  const removed = [];
  for (const block of blocks) {
    if (block.type === "rule") {
      if (ruleIsDead(block.prelude, block.body)) {
        removed.push(block.prelude.trim().replace(/\s+/g, " ").slice(0, 90));
        continue;
      }
      out.push(block.raw);
    } else if (block.type === "at") {
      const inner = splitBlocks(block.body);
      const kept = [];
      for (const child of inner) {
        if (child.type === "rule" && ruleIsDead(child.prelude, child.body)) {
          removed.push("  " + child.prelude.trim().replace(/\s+/g, " ").slice(0, 88));
          continue;
        }
        kept.push(child.raw ?? child.text ?? "");
      }
      const keptText = kept.join("");
      // 外壳里没有实际规则就整体丢弃
      if (keptText.trim()) out.push(block.prelude + "{" + keptText + "}");
    } else {
      out.push(block.raw ?? block.text ?? "");
    }
  }
  return { css: out.join("").replace(/\n{3,}/g, "\n\n"), removed };
}

for (const name of ["store.css", "admin.css"]) {
  const path = join(src, "styles", name);
  const before = await readFile(path, "utf8");
  const { css, removed } = processCss(before);
  const beforeLines = before.split("\n").length;
  const afterLines = css.split("\n").length;
  const beforeRules = (before.match(/\{/g) ?? []).length;
  const afterRules = (css.match(/\{/g) ?? []).length;
  console.log(`\n=== ${name} ===`);
  console.log(`行 ${beforeLines} → ${afterLines}，规则块 ${beforeRules} → ${afterRules}，删除 ${removed.length} 块`);
  for (const line of removed.slice(0, 400)) console.log("  - " + line);
  if (write) await writeFile(path, css, "utf8");
}
if (!write) console.log("\n（试运行，未写入。加 --write 才会写回。）");
