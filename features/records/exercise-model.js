"use strict";
const options = require("./exercise-options");
const { locateVisible, normalizeBoundaries, replaceBlock } = require("./visible-callout");
const friendly = require("./friendly-metadata");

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
  if(record.hour!==undefined&&!/^(?:[01]\d|2[0-3])$/.test(String(record.hour)))throw new Error("运动时间格式不正确");
  options.validate(record);
  return record;
}
function locate(markdown) {
  return locateVisible(markdown, "> [!time-list-exercise] 运动记录", START, END, /^<!-- daily-life-log:exercise:data .* -->$/, {legacy:true,standaloneFooter:true});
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
  markdown = normalizeBoundaries(friendly.unpack(markdown).text, "exercise");
  const range = locate(markdown);
  if (!range) return [];
  const block = markdown.slice(range.start, range.end);
  // A fully deleted visible card must never resurrect old hidden sessions.
  if(range.orphanFooter){decodeMetadata(block);return [];}
  if (range.visibleOnly) {
    const visible = block.slice(range.missingStart ? 0 : START.length, range.missingEnd ? block.length : block.lastIndexOf(END));
    return parseVisible(visible.replace(/\r\n/g, "\n").trim(), []);
  }
  const { data, match, hasVisible } = decodeMetadata(block);
  if (hasVisible) {
    const visible = block.slice(range.missingStart ? 0 : START.length, match.index).replace(/\r\n/g, "\n").trim();
    return parseVisible(visible, data.records);
  }
  return data.records;
}
function unescapeText(text) {
  return text.replace(/\\([\\`*_{}\[\]()#+.!|~-])/g, "$1")
    .replace(/&#8203;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function recordSignature(value) {
  // A compact stable fingerprint distinguishes equal-duration sessions.
  // Full notes, options and measurements remain solely in visible Markdown.
  const text=JSON.stringify([value.project,value.minutes,value.content,value.details,options.extras(value),...(value.hour?[value.hour]:[])]);
  let hash=14695981039346656037n;
  for(const char of text){hash=BigInt.asUintN(64,(hash^BigInt(char.codePointAt(0)))*1099511628211n);}
  return hash.toString(36);
}
function parseVisible(visible, previous) {
  const records = [];
  let current = null;
  let field = null;
  let tagGroup = "";
  for (const rawLine of visible.split("\n")) {
    const line = rawLine.replace(/^> ?/, "");
    if (/^\[!time-list-exercise\] 运动记录\s*$/.test(line)) continue;
    if (!line.trim() || /^###\s+运动记录\s*$/.test(line)) continue;
    // Obsidian inserts an empty list item when Enter is pressed on a list row.
    if (/^\s*[-+*]\s*$/.test(line)) { field = null; continue; }
    const header = /^- \*\*(.*?)\*\*\s*·\s*(\d+(?:\.\d+)?)\s*分钟(?:\s|&nbsp;|&#x20;)*$/.exec(line);
    if (header) {
      current = { id: "", project: unescapeText(header[1]), minutes: Number(header[2]), content: "", details: "" };
      records.push(current); field = null; tagGroup = ""; continue;
    }
    if (current) {
      const timeLine = /^  - 运动时间：((?:[01]\d|2[0-3]))时$/.exec(line);
      if(timeLine){current.hour=timeLine[1];field=null;tagGroup="";continue;}
      const nested = tagGroup && /^    - (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line);
      if (nested) {
        const name = tagGroup + " · " + unescapeText(nested[1]);
        const value = options.numeric(nested[2], "指标");
        (current.measurements ||= []).push({ name, unit: unescapeText(nested[3] || ""), value }); field = null; continue;
      }
      tagGroup = "";
      const measurement = /^  - 指标 (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line) || /^  - 指标 (.*?)：([^ ]+)(?: (.*))?$/.exec(line);
      if (measurement) {
        const value = options.numeric(measurement[2], "指标");
        (current.measurements ||= []).push({ name: unescapeText(measurement[1]), unit: unescapeText(measurement[3] || ""), value });
        field = null; continue;
      }
      const tagLine = /^  - 训练选项：(.*)$/.exec(line);
      if (tagLine) { const tags = tagLine[1].split(" / ").map(unescapeText); current.tags = [...new Set([...(current.tags || []), ...tags])]; tagGroup = tags.length === 1 ? tags[0] : ""; field = null; continue; }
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
  const same = (a, b) => typeof b.sig === "string" ? recordSignature(a) === b.sig : ["project", "minutes", "content", "details"].every((key) => a[key] === b[key]) && JSON.stringify(options.extras(a)) === JSON.stringify(options.extras(b)) && (a.hour||"")===(b.hour||"");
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
// Summaries group measurements by their selected training option rather than repeating it.
function detailLines(record, preset) {
  const groups = new Map();
  const get = (name) => { if (!groups.has(name)) groups.set(name, []); return groups.get(name); };
  const equivalent = (a,b) => a===b || ["走路","步行"].includes(a) && ["走路","步行"].includes(b);
  const add = (name, text) => { if (text && !get(name).includes(text)) get(name).push(text); };
  const tags = record.tags || [];
  const configuredTags = (preset?.tags || []).filter(tag => tags.includes(tag));
  const orderedTags = [...new Set([...configuredTags, ...tags])];
  for (const tag of orderedTags) get(tag);
  const measureText = (name,value,unit,display) => {
    const redundant = ["重量","组数"].includes(name) && unit
      || (name === "项目" && unit === "项") || (name === "次数" && unit === "次");
    const number = String(value)+(unit?" "+unit:"");
    const omitName = display === "仅数值" || (display !== "名称+数值" && redundant);
    return omitName ? number : name+" "+number;
  };
  // Use the form's configured field order for display only. The canonical
  // stored order/signature remains unchanged, and retired fields stay visible.
  const scoped = (preset?.fields || []).filter(field => field.scope === "按内容");
  const session = (preset?.fields || []).filter(field => field.scope === "本次");
  const fields = new Map([
    ...orderedTags.flatMap(tag => scoped.map(field => [tag + " · " + field.name, field])),
    ...session.map(field => [field.name, field]),
  ]);
  const fieldOrder = new Map([...fields.keys()].map((name,index) => [name,index]));
  const measurements = [...(record.measurements || [])].sort((a,b) =>
    (fieldOrder.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (fieldOrder.get(b.name) ?? Number.MAX_SAFE_INTEGER));
  for (const item of measurements) {
    if (item.value === undefined) continue;
    const split = item.name.indexOf(" · ");
    const name = split >= 0 ? item.name.slice(0,split) : "";
    const label = split >= 0 ? item.name.slice(split+3) : item.name;
    // Distinct custom metrics may look identical when their names are hidden;
    // neither value should disappear from the display.
    get(name).push(measureText(label,item.value,item.unit,fields.get(item.name)?.display));
  }
  for (const part of record.segments || []) {
    get(part.name); add(part.name,part.movement);
    if (part.weight !== undefined) add(part.name,part.weight+" kg");
    if (part.sets !== undefined) add(part.name,part.sets+" 组");
    if (part.reps !== undefined) add(part.name,part.reps+" 次/组");
  }
  for (const [key,label,unit] of [["steps","步数","步"],["distance","距离","km"],["calories","活动热量","kcal"]]) {
    if (record.metrics?.[key] !== undefined) add("",measureText(label,record.metrics[key],unit));
  }
  return [...groups].map(([name,parts]) => [name && !equivalent(name,record.project) ? name : "",...parts].filter(Boolean).join(" · ")).filter(Boolean);
}
function renderVisible(records) {
  const lines = ["### 运动记录", ""];
  for (const record of records) {
    lines.push(`- **${escapeText(record.project).replace(/\r?\n/g, " ")}** · ${record.minutes} 分钟`);
    if(record.hour)lines.push("  - 运动时间："+record.hour+"时");
    for (const [key, label] of [["content", "文字备注"], ["details", "训练细节"]]) {
      if (!record[key]) continue;
      const content = record[key].split(/\r?\n/).map(escapeText);
      lines.push(`  - ${label}：${content[0]}`);
      for (const line of content.slice(1)) lines.push(`    ${line || "&#8203;"}`);
    }
    const grouped = new Set();
    for (const tag of record.tags || []) {
      const matches = (record.measurements || []).filter(item => !grouped.has(item.name) && item.name.startsWith(tag + " · "));
      lines.push("  - 训练选项：" + escapeText(tag));
      for (const item of matches) {
        const label = item.name.slice(tag.length + 3);
        lines.push("    - " + escapeText(label) + "：" + item.value + (item.unit ? " " + escapeText(item.unit) : ""));
        grouped.add(item.name);
      }
    }
    for (const item of record.measurements || []) if (!grouped.has(item.name)) lines.push(`  - 指标 ${escapeText(item.name)}：${item.value}${item.unit ? ` ${escapeText(item.unit)}` : ""}`);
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
  return friendly.update(markdown,raw=>writeRecordsCanonical(raw,records));
}
function writeRecordsCanonical(markdown, records) {
  markdown = normalizeBoundaries(markdown, "exercise");
  readRecords(markdown); // Refuse to overwrite damaged or duplicate blocks.
  records.forEach(validateRecord);
  const range = locate(markdown);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  // Keep the v2 minimum fields readable on older clients, but omit duplicated
  // notes, options, and measurements. The signature preserves precise ID matching.
  const compact = records.map(record => ({ id:record.id, project:record.project, minutes:record.minutes, content:"", details:"", sig:recordSignature(record) }));
  const json = JSON.stringify({ version: 2, records: compact }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/-/g, "\\u002d");
  const callout = ["> [!time-list-exercise] 运动记录", ...renderVisible(records).split("\n").slice(2).map((line) => `> ${line}`)].join("\n");
  const block = records.length ? [callout, "", `<!-- daily-life-log:exercise:data ${json} -->`].join("\n").replace(/\n/g, newline) : "";
  return replaceBlock(markdown,range,block);
}
function changeRecord(markdown, record, base, remove = false) {
  const records = readRecords(markdown);
  const index = records.findIndex((r) => r.id === record.id);
  const fingerprint = (value) => JSON.stringify([value.id, value.project, value.minutes, value.content, value.details, options.extras(value),value.hour||""]);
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
    if (range.visibleOnly) {
      const ranges = [];
      if (!range.missingStart) ranges.push({ from: range.start, to: range.start + START.length, block: true });
      if (!range.missingEnd) ranges.push({ from: range.end - END.length, to: range.end, block: true });
      return ranges;
    }
    const { hasVisible } = decodeMetadata(block);
    const lines = [];
    let offset = range.start;
    for (const line of block.split("\n")) {
      lines.push({ text: line, from: offset, to: offset + line.length });
      offset += line.length + 1;
    }
    const first = lines[0];
    const last = lines[lines.length - 1];
    const ranges = range.missingStart ? [] : [{ from: first.from, to: first.to, block: true }];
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
module.exports = { PROJECTS, projectColor, detailLines, validateRecord, readRecords, writeRecords, changeRecord, metadataRanges };
