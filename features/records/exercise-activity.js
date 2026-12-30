"use strict";
const options = require("./exercise-options");
const START = "<!-- daily-life-log:activity:start -->";
const END = "<!-- daily-life-log:activity:end -->";
function locate(markdown) {
  let offset = 0, fence = null;
  const starts = [], ends = [];
  for (const line of markdown.split(/(?<=\n)/)) {
    const text = line.trim();
    const match = /^(`{3,}|~{3,})/.exec(text);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
    } else if (!fence) {
      if (text === START) starts.push(offset);
      if (text === END) ends.push(offset + line.trimEnd().length);
    }
    offset += line.length;
  }
  if (!starts.length && !ends.length) return null;
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) throw new Error("全天活动区块重复或不完整，请先核对日记");
  return { start: starts[0], end: ends[0] };
}
function normalize(draft) {
  const result = {};
  for (const key of ["steps", "calories"]) {
    const value = options.numeric(draft?.[key], key === "steps" ? "全天步数" : "全天活动热量", key === "steps");
    if (value !== undefined) result[key] = value;
  }
  return result;
}
function read(markdown) {
  const range = locate(markdown);
  if (!range) return {};
  const result = {};
  for (const line of markdown.slice(range.start, range.end).split(/\r?\n/)) {
    if ([START, END, "> [!time-list-exercise] 当天活动数据", ">", ""].includes(line.trim())) continue;
    const match = /^> - 全天(步数|活动热量)：(.*?)\s*(步|kcal)\s*$/.exec(line);
    if (!match || (match[1] === "步数" ? match[3] !== "步" : match[3] !== "kcal")) throw new Error("全天活动正文格式无法识别，请核对日记");
    const key = match[1] === "步数" ? "steps" : "calories";
    if (Object.hasOwn(result, key)) throw new Error("全天活动指标重复，请核对日记");
    result[key] = match[2];
  }
  return normalize(result);
}
function write(markdown, draft, base) {
  const current = read(markdown);
  if (JSON.stringify(current) !== JSON.stringify(normalize(base))) throw new Error("全天活动数据已被外部修改，请刷新核对；草稿已保留");
  const next = normalize(draft);
  const range = locate(markdown);
  const lines = [START, "> [!time-list-exercise] 当天活动数据", ">"];
  if (next.steps !== undefined) lines.push(`> - 全天步数：${next.steps} 步`);
  if (next.calories !== undefined) lines.push(`> - 全天活动热量：${next.calories} kcal`);
  lines.push(END);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const block = Object.keys(next).length ? lines.join(newline) : "";
  if (range) return markdown.slice(0, range.start) + block + markdown.slice(range.end);
  return block ? markdown + (markdown.endsWith("\n") ? newline : newline + newline) + block + newline : markdown;
}
function sync(day, value = {}, error = "") {
  if (day.activitySaving) return;
  day.activity = value;
  day.activityError = error;
  if (!day.activityDirty) { day.activityDraft = { ...value }; day.activityBase = { ...value }; }
}
function render(parent, plugin, day, date) {
  const folder = plugin.settings.dailyFolder;
  const details = parent.createEl("details", { cls: "time-list-exercise-details" });
  details.open = Boolean(day.activityDirty || day.activitySaving || day.activityError);
  details.createEl("summary", { text: "全天步数 / 活动热量（手表数据，选填）" });
  details.createEl("p", { text: "独立记录当天累计值，与单次运动分开保存，不相加。" });
  const form = details.createEl("form");
  for (const [key, label] of [["steps", "全天步数（步）"], ["calories", "全天活动热量（kcal）"]]) {
    const field = form.createEl("label", { cls: "time-list-exercise-field" });
    field.createSpan({ text: label });
    const input = field.createEl("input", { attr: { type: "number", min: "0", step: key === "steps" ? "1" : "any", placeholder: "选填", "aria-label": label } });
    input.value = day.activityDraft?.[key] ?? "";
    input.disabled = Boolean(day.activitySaving);
    input.addEventListener("input", () => { (day.activityDraft ||= {})[key] = input.value; day.activityDirty = true; });
  }
  const submit = form.createEl("button", { text: day.activitySaving ? "正在保存…" : "保存全天数据", attr: { type: "submit" } });
  submit.disabled = Boolean(day.activitySaving || day.activityError);
  const reset = form.createEl("button", { text: "还原为日记数据", attr: { type: "button" } });
  reset.disabled = Boolean(day.activitySaving);
  reset.addEventListener("click", () => {
    day.activityDraft = { ...(day.activity || {}) }; day.activityBase = { ...(day.activity || {}) };
    day.activityDirty = false; day.activityMessage = ""; plugin.render();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (day.activitySaving) return;
    try {
      if (folder !== plugin.settings.dailyFolder) throw new Error("日记文件夹设置已改变，请重新打开面板");
      const next = normalize(day.activityDraft);
      const base = day.activityBase || {};
      day.activitySaving = true; day.activityMessage = "";
      plugin.render();
      await plugin.mutateDailyNote(date, (markdown) => write(markdown, next, base), true);
      day.activity = next; day.activityBase = { ...next }; day.activityDraft = { ...next }; day.activityDirty = false;
      day.activityMessage = "全天活动数据已保存";
    } catch (error) { day.activityMessage = error.message; }
    finally { day.activitySaving = false; plugin.render(); }
  });
  if (day.activityError || day.activityMessage) details.createEl("p", { text: day.activityError || day.activityMessage, attr: { role: "status" } });
}
function metadataRanges(markdown) {
  try {
    read(markdown);
    const range = locate(markdown);
    if (!range) return [];
    return [{ from: range.start, to: range.start + START.length }, { from: range.end - END.length, to: range.end }];
  } catch { return []; }
}
module.exports = { read, write, normalize, sync, render, metadataRanges };
