"use strict";
const { locateVisible, normalizeBoundaries, replaceBlock } = require("./visible-callout");
const friendly = require("./friendly-metadata");

const START = "<!-- daily-life-log:expenses:start -->";
const END = "<!-- daily-life-log:expenses:end -->";
const ID = /^[A-Za-z0-9_-]+$/;
const CATEGORIES = ["餐饮", "购物", "生活", "学习", "运动", "交通", "医疗", "其他"];
const PERIODS = [["daily", "每天"], ["weekly", "每周"], ["monthly", "每月"]];

function amountToCents(raw) {
  const value = String(raw ?? "").trim();
  const match = /^(\d*)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match || (!match[1] && !match[2])) throw new Error("金额需为正数，最多两位小数");
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("金额需为正数，最多两位小数");
  return cents;
}
function formatCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("金额格式不正确");
  return (Math.floor(cents / 100)) + "." + String(cents % 100).padStart(2, "0");
}
function normalizeRecord(record) {
  if (!record || typeof record.id !== "string" || !ID.test(record.id) || !Number.isSafeInteger(record.cents) || record.cents <= 0) throw new Error("消费记录格式错误");
  const category = typeof record.category === "string" ? record.category.trim() : "";
  const note = typeof record.note === "string" ? record.note.trim() : "";
  if (!category || /[\r\n]/.test(category) || /[\r\n]/.test(note)) throw new Error("类别不能为空，备注请填写一行");
  const review = record.review === "worth" || record.review === "regret" ? record.review : "";
  return { id: record.id, cents: record.cents, category, note, ...(review ? { review } : {}) };
}
function newId(prefix = "expense") { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
function recurringId(ruleId, date) { return "fixed-" + ruleId + "-" + date; }
function isRecurring(id) { return /^fixed-.+-\d{4}-\d{2}-\d{2}$/.test(id); }
function escapeText(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/·/g, "&#183;").replace(/([\\\x60*_{}\[\]()#+.!|~-])/g, "\\$1");
}
function unescapeText(text) {
  return text.replace(/\\([\\\x60*_{}\[\]()#+.!|~-])/g, "$1").replace(/&#183;/g, "·").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function locate(markdown) {
  return locateVisible(markdown, "> [!time-list-expenses] 消费记录", START, END, /^<!-- daily-life-log:expenses:skipped .* -->$/, {legacy:true,standaloneFooter:true});
}
function read(markdown) {
  markdown = normalizeBoundaries(friendly.unpack(markdown).text, "expenses");
  const range = locate(markdown);
  if (!range) return { records: [], skipped: [], exists: false };
  const records = [], skipped = [];
  const occurrences = new Map();
  const reserved = new Set([...String(markdown).slice(range.start, range.end).matchAll(/<!-- daily-life-log:expense:id ([A-Za-z0-9_-]+) -->/g)].map(match=>match[1]));
  let sawSkipped = false;
  for (const raw of String(markdown).slice(range.start, range.end).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || [START, END, "> [!time-list-expenses] 消费记录", ">"].includes(line) || /^>\s*-\s*$/.test(line)) continue;
    const tombstone = /^<!-- daily-life-log:expenses:skipped (.*?) -->$/.exec(line);
    if (tombstone) {
      if (sawSkipped) throw new Error("消费取消记录重复");
      sawSkipped = true;
      let data; try { data = JSON.parse(tombstone[1]); } catch { throw new Error("消费取消记录损坏"); }
      if (!Array.isArray(data) || data.some((id) => !ID.test(id) || !isRecurring(id))) throw new Error("消费取消记录损坏");
      skipped.push(...data); continue;
    }
    const tag = /[ \t]*<!-- daily-life-log:expense:id ([A-Za-z0-9_-]+) -->$/.exec(line);
    let visible = tag ? line.slice(0,tag.index) : line;
    const reviewTag = / · \[(值得|不值得)\]$/.exec(visible);
    const review = reviewTag ? (reviewTag[1] === "值得" ? "worth" : "regret") : "";
    if (reviewTag) visible = visible.slice(0,reviewTag.index);
    const row = /^> - (?:\*\*)?¥(\d+(?:\.\d{1,2})?)(?:\*\*)? · (.*?)(?: · (.*?))?$/.exec(visible);
    if (!row) throw new Error("消费正文格式暂无法识别，请核对日记；未覆盖原记录");
    const signature = JSON.stringify([row[1], row[2], row[3] || ""]);
    let repeat = (occurrences.get(signature) || 0) + 1;
    let hash = 0; for (const char of signature) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    const prefix = "expense-note-" + hash.toString(36) + "-";
    while (!tag && reserved.has(prefix + repeat)) repeat++;
    occurrences.set(signature, repeat);
    const id = tag?.[1] || prefix + repeat;
    reserved.add(id);
    records.push(normalizeRecord({ id, cents: amountToCents(row[1]), category: unescapeText(row[2]), note: unescapeText(row[3] || ""), review }));
  }
  if (new Set(records.map((item) => item.id)).size !== records.length) throw new Error("消费记录 ID 重复");
  return { records, skipped: [...new Set(skipped)], exists: true };
}
function write(markdown, state) {
  return friendly.update(markdown,raw=>writeCanonical(raw,state));
}
function writeCanonical(markdown, state) {
  markdown = normalizeBoundaries(markdown, "expenses");
  read(markdown); // Do not overwrite damaged records.
  const records = state.records.map(normalizeRecord);
  if (new Set(records.map((item) => item.id)).size !== records.length) throw new Error("消费记录 ID 重复");
  const skipped = [...new Set(state.skipped || [])];
  if (skipped.some((id) => !ID.test(id) || !isRecurring(id))) throw new Error("消费取消记录错误");
  const range = locate(markdown), nl = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = [];
  if (records.length) {
    lines.push("> [!time-list-expenses] 消费记录");
    for (const item of records) lines.push("> - **¥" + formatCents(item.cents) + "** · " + escapeText(item.category) + (item.note ? " · " + escapeText(item.note) : "") + (item.review ? " · [" + (item.review === "worth" ? "值得" : "不值得") + "]" : "") + " <!-- daily-life-log:expense:id " + item.id + " -->");
  }
  if (skipped.length && records.length) lines.push("");
  if (skipped.length) lines.push("<!-- daily-life-log:expenses:skipped " + JSON.stringify(skipped).replace(/-/g, "\\u002d") + " -->");
  const block = records.length || skipped.length ? lines.join(nl) : "";
  return replaceBlock(markdown,range,block);
}
function same(a, b) { return JSON.stringify(normalizeRecord(a)) === JSON.stringify(normalizeRecord(b)); }
function changeRecord(markdown, next, base = null, remove = false) {
  const state = read(markdown);
  const record = normalizeRecord(next), index = state.records.findIndex((item) => item.id === record.id);
  if (base && (index < 0 || !same(base, state.records[index]))) throw new Error("该消费记录已被外部修改或删除，请刷新后核对");
  if (!base && index >= 0) throw new Error("消费记录已存在，请刷新");
  if (remove) {
    if (index < 0) throw new Error("消费记录已不存在");
    state.records.splice(index, 1);
    if (isRecurring(record.id)) state.skipped.push(record.id);
  } else if (index >= 0) state.records[index] = record;
  else state.records.push(record);
  return write(markdown, state);
}
function ensureRecurring(markdown, records) {
  const state = read(markdown); let changed = false;
  for (const raw of records) {
    const record = normalizeRecord(raw);
    if (!isRecurring(record.id)) throw new Error("固定消费 ID 错误");
    if (state.records.some((item) => item.id === record.id) || state.skipped.includes(record.id)) continue;
    state.records.push(record); changed = true;
  }
  return changed ? write(markdown, state) : markdown;
}
function total(records) {
  return records.reduce((sum, record) => {
    const next = sum + record.cents;
    if (!Number.isSafeInteger(next)) throw new Error("消费金额过大");
    return next;
  }, 0);
}
function dayKey(date) { return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0"); }
function dateFromKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T12:00:00");
  return Number.isNaN(date.getTime()) || dayKey(date) !== value ? null : date;
}
function localDate() { return dayKey(new Date()); }
function shiftDate(value, offset) { const date = dateFromKey(value); if (!date) throw new Error("日期无效"); date.setDate(date.getDate() + offset); return dayKey(date); }
function normalizeRule(raw) {
  const record = normalizeRecord(raw);
  if (!PERIODS.some(([key]) => key === raw.period) || !dateFromKey(raw.start) || (raw.through && !dateFromKey(raw.through))) throw new Error("固定支出周期或日期无效");
  return { ...record, period: raw.period, start: raw.start, through: raw.through || "", enabled: raw.enabled !== false };
}
function dueDates(raw, today) {
  const rule = normalizeRule(raw);
  if (!dateFromKey(today)) throw new Error("日期无效");
  if (!rule.enabled || rule.start > today || rule.through >= today) return [];
  const start = dateFromKey(rule.start), dates = [];
  // Restart from the watermark efficiently, preserving the original weekly/monthly anchor.
  const min = rule.through && rule.through > rule.start ? shiftDate(rule.through, 1) : rule.start;
  if (rule.period === "monthly") {
    const anchor = start.getDate(), threshold = dateFromKey(min);
    let offset = Math.max(0, (threshold.getFullYear() - start.getFullYear()) * 12 + threshold.getMonth() - start.getMonth());
    for (let i = 0; i <= 1200; i++, offset++) {
      const target = new Date(start.getFullYear(), start.getMonth() + offset, 1, 12);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
      target.setDate(Math.min(anchor, last));
      const key = dayKey(target);
      if (key > today) return dates;
      if (key >= rule.start && key >= min && key > rule.through) dates.push(key);
    }
  } else {
    const step = rule.period === "weekly" ? 7 : 1;
    const a = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const t = dateFromKey(min);
    const b = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
    let key = shiftDate(rule.start, Math.max(0, Math.ceil((b - a) / 86400000 / step)) * step);
    for (let i = 0; i <= 3660; i++, key = shiftDate(key, step)) {
      if (key > today) return dates;
      if (key > rule.through) dates.push(key);
    }
  }
  throw new Error("固定支出需补记的日期过多，请缩短开始日期");
}
function metadataRanges(markdown) {
  try {
    const range = locate(markdown);
    if (!range) return [];
    const ranges = []; let offset = range.start;
    for (const raw of String(markdown).slice(range.start, range.end).split("\n")) {
      const text = raw.trim();
      if (text === START || text === END || /^<!-- daily-life-log:expenses:skipped \[.*\] -->$/.test(text)) ranges.push({ from: offset, to: offset + raw.replace(/\r$/, "").length, block: true });
      else {
        const match = / ?<!-- daily-life-log:expense:id [A-Za-z0-9_-]+ -->/.exec(raw);
        if (match) ranges.push({ from: offset + match.index, to: offset + match.index + match[0].length, block: false });
      }
      offset += raw.length + 1;
    }
    return ranges;
  } catch { return []; }
}

module.exports = { CATEGORIES, PERIODS, amountToCents, formatCents, normalizeRecord, newId, recurringId, isRecurring, read, write, changeRecord, ensureRecurring, total, localDate, dateFromKey, shiftDate, normalizeRule, dueDates, metadataRanges };
