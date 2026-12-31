"use strict";
const model = require("./expense-model");

const HEADER = ["编号", "项目", "金额（元）", "类别", "周期", "开始日期", "状态"];

function splitCells(line) {
  const text = line.trim();
  if (!text.startsWith("|") || !text.endsWith("|")) throw new Error("固定支出请使用完整表格行");
  const cells = []; let cell = "", escaped = false;
  for (const char of text.slice(1, -1)) {
    if (escaped) { cell += char; escaped = false; }
    else if (char === "\\") escaped = true;
    else if (char === "|") { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim()); return cells;
}
function parse(markdown) {
  let section = false, found = false, header = false, divider = false, fence = false;
  const rules = [], seen = new Set();
  const lines = String(markdown || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (/^(\x60{3,}|~{3,})/.test(text)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^##\s+/.test(text)) { section = /^##\s+固定支出\s*$/.test(text); if (section) { if (found) throw new Error("固定支出标题重复"); found = true; } continue; }
    if (!section || !text || /^<!--/.test(text)) continue;
    if (!text.startsWith("|")) throw new Error("固定支出第 " + (i + 1) + " 行应为规则表格");
    const cells = splitCells(text);
    if (!header) {
      if (JSON.stringify(cells) !== JSON.stringify(HEADER)) throw new Error("固定支出表头应为： " + HEADER.join(" | "));
      header = true; continue;
    }
    if (!divider) {
      if (cells.length !== 7 || cells.some((cell) => !/^:?-{3,}:?$/.test(cell))) throw new Error("固定支出表格分隔行不完整");
      divider = true; continue;
    }
    if (cells.every((cell) => !cell)) continue;
    if (cells.length !== 7) throw new Error("固定支出第 " + (i + 1) + " 行必须填写七列");
    const [id, note, amount, category, cycle, start, state] = cells;
    const period = model.PERIODS.find(([, label]) => label === cycle)?.[0];
    if (!id || !category || !period || !["启用","暂停"].includes(state)) throw new Error("固定支出第 " + (i + 1) + " 行字段不完整或周期、状态无效");
    if (seen.has(id)) throw new Error("固定支出编号重复：" + id);
    seen.add(id);
    try { rules.push(model.normalizeRule({ id, note, cents: model.amountToCents(amount), category, period, start, enabled: state === "启用" })); }
    catch (error) { throw new Error("固定支出第 " + (i + 1) + " 行：" + error.message); }
  }
  if (!found || !header || !divider) throw new Error("固定支出文档缺少「## 固定支出」表格");
  return rules;
}
function cell(value) { return String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]/g, " "); }
function template(rules = []) {
  const lines = [
    "# 固定支出", "",
    "一行一笔固定支出。周期填写「每天」「每周」「每月」，状态填写「启用」或「暂停」。",
    "编号必须唯一，可用英文字母、数字、短横线和下划线；修改已有规则时不要改编号。",
    "新规则从开始日期补记到今天。已有规则修改、暂停、删除只影响之后；删除当次消费不影响之后的周期。",
    "", "下面是示例（不会自动记账）：", "", "\x60\x60\x60text",
    "| breakfast | 早餐 | 12.00 | 餐饮 | 每天 | 2027-01-01 | 启用 |", "\x60\x60\x60", "",
    "## 固定支出", "",
    "| " + HEADER.join(" | ") + " |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rules.map((raw) => { const rule = model.normalizeRule(raw); return "| " + [rule.id, rule.note, model.formatCents(rule.cents), rule.category, model.PERIODS.find(([key]) => key === rule.period)[1], rule.start, rule.enabled ? "启用" : "暂停"].map(cell).join(" | ") + " |"; }),
    "",
  ];
  return lines.join("\n");
}
function signature(rule) { const { through, ...rest } = model.normalizeRule(rule); return JSON.stringify(rest); }
function reconcile(parsed, oldRules = [], retired = {}, today) {
  const old = new Map(oldRules.map((rule) => [rule.id, model.normalizeRule(rule)]));
  const removed = new Map(Object.entries(retired || {}).filter(([, value]) => model.dateFromKey(value)));
  const rules = [];
  const max = (...values) => values.filter(Boolean).sort().at(-1) || "";
  for (const raw of parsed) {
    const rule = model.normalizeRule(raw), previous = old.get(rule.id);
    if (previous) {
      rule.through = signature(previous) === signature(rule) ? previous.through : max(previous.through, today);
      old.delete(rule.id);
    } else if (removed.has(rule.id)) {
      rule.through = max(removed.get(rule.id), today);
      removed.delete(rule.id);
    }
    rules.push(rule);
  }
  for (const [id, previous] of old) removed.set(id, max(previous.through, today));
  return { rules, retired: Object.fromEntries(removed) };
}

module.exports = { parse, template, reconcile };
