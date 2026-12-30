"use strict";
const options = require("./exercise-options");

const START = "<!-- daily-life-log:exercise:start -->";
const END = "<!-- daily-life-log:exercise:end -->";
const PROJECTS = options.configuredProjects();
function projectColor(project) {
  const colors = ["#5b8def", "#e17baf", "#9b80d6", "#43a68d", "#d4943a", "#548cb5"];
  let hash = 0;
  for (const char of project) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return colors[hash % colors.length];
}
function validateRecord(record) {
  if (!record || typeof record.id !== "string" || !record.id || typeof record.project !== "string" || !record.project.trim()) throw new Error("运动项目不能为空");
  if (!Number.isFinite(record.minutes) || record.minutes <= 0) throw new Error("训练时长必须大于 0 分钟");
  for (const key of ["content", "details"]) if (typeof record[key] !== "string") throw new Error("训练内容格式不正确");
  options.validate(record);
  return record;
}
function locate(markdown) {
  // Ignore marker examples inside fenced code blocks.
  let fence = null;
  let offset = 0;
  const starts = [], ends = [];
  for (const line of markdown.split(/(?<=\n)/)) {
    const trimmed = line.trim();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
    } else if (!fence) {
      if (trimmed === START) starts.push(offset);
      if (trimmed === END) ends.push(offset + line.trimEnd().length);
    }
    offset += line.length;
  }
  if (!starts.length && !ends.length) return null;
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) throw new Error("运动记录区块重复或不完整，请先核对日记");
  return { start: starts[0], end: ends[0] };
}
function decodeMetadata(block) {
  const hidden = /<!-- daily-life-log:exercise:data (.*?) -->/g;
  const metadata = [...block.matchAll(hidden)];
  if (metadata.length > 1) throw new Error("运动记录数据重复，请先核对日记");
  const match = metadata[0] || /```json\r?\n([\s\S]*?)\r?\n```/.exec(block);
  if (!match) throw new Error("运动记录数据损坏，请先核对日记");
  let data;
  try { data = JSON.parse(match[1]); } catch { throw new Error("运动记录数据无法读取，请先核对日记"); }
  if (!data || data.version !== (metadata.length ? 2 : 1) || !Array.isArray(data.records)) throw new Error("运动记录版本或格式不支持");
  data.records.forEach(validateRecord);
  if (new Set(data.records.map((r) => r.id)).size !== data.records.length) throw new Error("运动记录 ID 重复");
  return { data, match, hasVisible: metadata.length > 0 };
}
function readRecords(markdown) {
  const range = locate(markdown);
  if (!range) return [];
  const block = markdown.slice(range.start, range.end);
  const { data, match, hasVisible } = decodeMetadata(block);
  if (hasVisible) {
    const visible = block.slice(START.length, match.index).replace(/\r\n/g, "\n").trim();
    return parseVisible(visible, data.records);
  }
  return data.records;
}
function unescapeText(text) {
  return text.replace(/\\([\\`*_{}\[\]()#+.!|~-])/g, "$1")
    .replace(/&#8203;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function parseVisible(visible, previous) {
  const records = [];
  let current = null;
  let field = null;
  for (const rawLine of visible.split("\n")) {
    const line = rawLine.replace(/^> ?/, "");
    if (/^\[!time-list-exercise\] 运动记录\s*$/.test(line)) continue;
    if (!line.trim() || /^###\s+运动记录\s*$/.test(line)) continue;
    // Obsidian inserts an empty list item when Enter is pressed on a list row.
    if (/^\s*[-+*]\s*$/.test(line)) { field = null; continue; }
    const header = /^- \*\*(.*?)\*\*\s*·\s*(\d+(?:\.\d+)?)\s*分钟(?:\s|&nbsp;|&#x20;)*$/.exec(line);
    if (header) {
      current = { id: "", project: unescapeText(header[1]), minutes: Number(header[2]), content: "", details: "" };
      records.push(current); field = null; continue;
    }
    if (current) {
      const measurement = /^  - 指标 (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line) || /^  - 指标 (.*?)：([^ ]+)(?: (.*))?$/.exec(line);
      if (measurement) {
        const value = options.numeric(measurement[2], "指标");
        (current.measurements ||= []).push({ name: unescapeText(measurement[1]), unit: unescapeText(measurement[3] || ""), value });
        field = null; continue;
      }
      const tagLine = /^  - 训练选项：(.*)$/.exec(line);
      if (tagLine) { current.tags = tagLine[1].split(" / ").map(unescapeText); field = null; continue; }
      const partLine = /^  - 训练部位：(.*)$/.exec(line);
      if (partLine) { (current.segments ||= []).push({ name: unescapeText(partLine[1]) }); field = null; continue; }
      const partValue = /^    - (组数|动作|重量|次数)：(.*)$/.exec(line);
      if (partValue && current.segments?.length) {
        const part = current.segments[current.segments.length - 1];
        const key = { 组数: "sets", 动作: "movement", 重量: "weight", 次数: "reps" }[partValue[1]];
        if (key === "movement") part[key] = unescapeText(partValue[2]);
        else {
          const text = partValue[2].replace(/\s*(组|kg|次)$/, "").trim();
          const value = options.numeric(text, partValue[1], key !== "weight", key === "weight" ? 0 : 1);
          if (value !== undefined) part[key] = value;
        }
        continue;
      }
      const metricLine = /^  - 本次(步数|距离|活动热量)：(.*)$/.exec(line);
      if (metricLine) {
        const key = { 步数: "steps", 距离: "distance", 活动热量: "calories" }[metricLine[1]];
        const text = metricLine[2].replace(/\s*(步|km|kcal)$/, "").trim();
        const value = options.numeric(text, metricLine[1], key === "steps");
        if (value !== undefined) (current.metrics ||= {})[key] = value;
        field = null; continue;
      }
    }
    const detail = /^  - (文字备注|训练内容|训练细节)：(.*)$/.exec(line);
    if (detail && current) {
      field = detail[1] === "训练细节" ? "details" : "content";
      current[field] = unescapeText(detail[2]); continue;
    }
    if (line.startsWith("    ") && current && field) {
      current[field] += "\n" + unescapeText(line.slice(4)); continue;
    }
    throw new Error("运动正文格式暂无法识别，请检查项目和分钟数；未覆盖日记内容");
  }
  // Visible deletion wins over stale metadata. Match unchanged rows first so
  // deleting one of several sessions does not transfer its ID to another row.
  const used = new Set();
  const same = (a, b) => ["project", "minutes", "content", "details"].every((key) => a[key] === b[key]) && JSON.stringify(options.extras(a)) === JSON.stringify(options.extras(b));
  const assign = (record, index) => { if (index >= 0) { record.id = previous[index].id; used.add(index); } };
  for (const record of records) assign(record, previous.findIndex((old, i) => !used.has(i) && same(record, old)));
  for (const record of records.filter((row) => !row.id)) assign(record, previous.findIndex((old, i) => !used.has(i) && old.project === record.project && old.minutes === record.minutes));
  for (const record of records.filter((row) => !row.id)) assign(record, previous.findIndex((old, i) => !used.has(i) && old.project === record.project));
  records.forEach((record, index) => {
    if (!record.id && records.length === previous.length && !used.has(index)) assign(record, index);
    if (!record.id) {
      const signature = JSON.stringify([record.project, record.minutes, record.content, record.details, index]);
      let hash = 0;
      for (const char of signature) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
      record.id = `exercise-note-${hash.toString(36)}-${index}`;
    }
    validateRecord(record);
  });
  return records;
}
function escapeText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/([\\`*_{}\[\]()#+.!|~-])/g, "\\$1");
}
function renderVisible(records) {
  const lines = ["### 运动记录", ""];
  for (const record of records) {
    lines.push(`- **${escapeText(record.project).replace(/\r?\n/g, " ")}** · ${record.minutes} 分钟`);
    for (const [key, label] of [["content", "文字备注"], ["details", "训练细节"]]) {
      if (!record[key]) continue;
      const content = record[key].split(/\r?\n/).map(escapeText);
      lines.push(`  - ${label}：${content[0]}`);
      for (const line of content.slice(1)) lines.push(`    ${line || "&#8203;"}`);
    }
    if (record.tags?.length) lines.push(`  - 训练选项：${record.tags.map(escapeText).join(" / ")}`);
    for (const item of record.measurements || []) lines.push(`  - 指标 ${escapeText(item.name)}：${item.value}${item.unit ? ` ${escapeText(item.unit)}` : ""}`);
    for (const part of record.segments || []) {
      lines.push(`  - 训练部位：${escapeText(part.name)}`);
      if (part.sets !== undefined) lines.push(`    - 组数：${part.sets} 组`);
      if (part.movement) lines.push(`    - 动作：${escapeText(part.movement)}`);
      if (part.weight !== undefined) lines.push(`    - 重量：${part.weight} kg`);
      if (part.reps !== undefined) lines.push(`    - 次数：${part.reps} 次`);
    }
    for (const [key, label, unit] of [["steps", "步数", "步"], ["distance", "距离", "km"], ["calories", "活动热量", "kcal"]]) {
      if (record.metrics?.[key] !== undefined) lines.push(`  - 本次${label}：${record.metrics[key]} ${unit}`);
    }
  }
  return lines.join("\n");
}
function writeRecords(markdown, records) {
  readRecords(markdown); // Refuse to overwrite damaged or duplicate blocks.
  records.forEach(validateRecord);
  const range = locate(markdown);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.stringify({ version: 2, records }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/-/g, "\\u002d");
  const callout = ["> [!time-list-exercise] 运动记录", ...renderVisible(records).split("\n").slice(2).map((line) => `> ${line}`)].join("\n");
  const block = records.length ? [START, callout, "", `<!-- daily-life-log:exercise:data ${json} -->`, END].join("\n").replace(/\n/g, newline) : "";
  if (range) return markdown.slice(0, range.start) + block + markdown.slice(range.end);
  const separator = !markdown || /\r?\n\r?\n$/.test(markdown) ? "" : markdown.endsWith("\n") ? newline : newline + newline;
  return block ? markdown + separator + block + newline : markdown;
}
function changeRecord(markdown, record, base, remove = false) {
  const records = readRecords(markdown);
  const index = records.findIndex((r) => r.id === record.id);
  const fingerprint = (value) => JSON.stringify([value.id, value.project, value.minutes, value.content, value.details, options.extras(value)]);
  if (base && (index < 0 || fingerprint(records[index]) !== fingerprint(base))) throw new Error("这条训练已被外部修改或删除，请刷新记录后核对；草稿已保留");
  if (!base && index >= 0) throw new Error("这条训练已存在，请刷新后核对");
  if (remove) records.splice(index, 1);
  else if (index >= 0) records[index] = validateRecord(record);
  else records.push(validateRecord(record));
  return writeRecords(markdown, records);
}
function metadataRanges(markdown) {
  try {
    const range = locate(markdown);
    if (!range) return [];
    const block = markdown.slice(range.start, range.end);
    // Validate the hidden data independently. Incomplete visible edits must not
    // expose valid comments or alter the editor's layout.
    const { hasVisible } = decodeMetadata(block);
    const lines = [];
    let offset = range.start;
    for (const line of block.split("\n")) {
      lines.push({ text: line, from: offset, to: offset + line.length });
      offset += line.length + 1;
    }
    const first = lines[0];
    const last = lines[lines.length - 1];
    const ranges = [{ from: first.from, to: first.to, block: true }];
    if (!hasVisible) return [...ranges, { from: last.from, to: last.to, block: true }];
    const dataIndex = lines.findIndex((line) => /^<!-- daily-life-log:exercise:data .* -->\r?$/.test(line.text));
    if (dataIndex < 0) return [];
    let footerStart = dataIndex;
    while (footerStart > 1 && !lines[footerStart - 1].text.trim()) footerStart -= 1;
    const footerOnly = lines.slice(dataIndex + 1, -1).every((line) => !line.text.trim());
    if (footerOnly) ranges.push({ from: lines[footerStart].from, to: last.to, block: true });
    else {
      ranges.push({ from: lines[footerStart].from, to: lines[dataIndex].to, block: true });
      ranges.push({ from: last.from, to: last.to, block: true });
    }
    return ranges;
  } catch { return []; }
}
module.exports = { PROJECTS, projectColor, validateRecord, readRecords, writeRecords, changeRecord, metadataRanges };
