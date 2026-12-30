"use strict";
const options = require("./exercise-options");
const generated = require("./exercise-generated-fields");

function selectProject(day, project, templates = {}) {
  const old = day.draft;
  day.projectDrafts = Object.assign(Object.create(null), day.projectDrafts || {});
  if (old.project) day.projectDrafts[old.project] = JSON.parse(JSON.stringify(old));
  const cached = Object.hasOwn(day.projectDrafts, project) ? day.projectDrafts[project] : null;
  const saved = Object.hasOwn(templates, project) ? templates[project] : null;
  day.draft = cached ? JSON.parse(JSON.stringify(cached)) : {
    ...(old.project ? {} : old),
    ...(saved ? JSON.parse(JSON.stringify(saved)) : {}),
    project,
    minutes: saved?.minutes ?? old.minutes ?? "",
  };
  day.message = "";
  day.notesOpen = undefined;
  day.customMinutesOpen = false;
  day.openParts = Object.create(null);
}
function renderExerciseFields(parent, day, rerender, config, editContent) {
  const draft = day.draft;
  if (config) {
    const filePreset = config.presets?.[draft.project];
    const preset = { tags: filePreset?.tags || [], fields: filePreset?.fields || [] };
    return generated.render(parent, day, preset, rerender, editContent);
  }
  const preset = options.preset(draft.project);
  const host = parent.createDiv({ cls: "time-list-exercise-extra" });
  const button = (parent, text, callback, pressed) => {
    const element = parent.createEl("button", { text, attr: { type: "button", ...(pressed !== undefined ? { "aria-pressed": String(pressed) } : {}) } });
    element.disabled = Boolean(day.saving);
    element.addEventListener("click", callback);
    return element;
  };
  const number = (parent, title, value, update, integer = false, minimum = 0) => {
    const label = parent.createEl("label", { cls: "time-list-exercise-field" });
    label.createSpan({ text: title });
    const input = label.createEl("input", { attr: { type: "number", min: String(minimum), step: integer ? "1" : "any", placeholder: "选填", "aria-label": title } });
    input.value = value ?? "";
    input.disabled = Boolean(day.saving);
    input.addEventListener("input", () => update(input.value));
    return input;
  };
  if (preset.parts || draft.segments?.length) {
    host.createEl("strong", { text: "训练部位 · 可多选" });
    const chips = host.createDiv({ cls: "time-list-exercise-chips" });
    for (const name of new Set([...(preset.parts || []), ...(draft.segments || []).map((part) => part.name)])) {
      const active = draft.segments?.some((part) => part.name === name);
      button(chips, name, () => {
        draft.segments = active ? draft.segments.filter((part) => part.name !== name) : [...(draft.segments || []), { name }];
        rerender();
      }, active);
    }
    for (const part of draft.segments || []) {
      const row = host.createDiv({ cls: "time-list-exercise-part" });
      row.createEl("strong", { text: part.name });
      const sets = row.createDiv({ cls: "time-list-exercise-actions" });
      button(sets, "−", () => { part.sets = Number(part.sets) > 1 ? Number(part.sets) - 1 : ""; rerender(); });
      number(sets, `${part.name}组数`, part.sets, (value) => { part.sets = value; }, true, 1);
      button(sets, "+", () => { part.sets = Number(part.sets || 0) + 1; rerender(); });
      for (const count of [3, 4, 5]) button(sets, `${count}组`, () => { part.sets = count; rerender(); });
      const detail = row.createEl("details");
      const openKey = `${draft.project}:${part.name}`;
      detail.open = day.openParts?.[openKey] ?? Boolean(part.movement || part.weight !== undefined || part.reps !== undefined);
      detail.createEl("summary", { text: "动作 / 重量 / 次数（选填）" });
      detail.addEventListener("toggle", () => {
        if (day.openParts?.[openKey] !== detail.open) { (day.openParts ||= {})[openKey] = detail.open; rerender(); }
      });
      if (!detail.open) continue;
      const label = detail.createEl("label", { cls: "time-list-exercise-field" });
      label.createSpan({ text: "动作" });
      const movement = label.createEl("input", { attr: { type: "text", placeholder: "例如：划船", "aria-label": `${part.name}动作` } });
      movement.value = part.movement || "";
      movement.disabled = Boolean(day.saving);
      movement.addEventListener("input", () => { part.movement = movement.value; });
      if (preset.movements?.length || Object.hasOwn(options.MOVEMENTS, part.name)) {
        const movements = detail.createDiv({ cls: "time-list-exercise-chips" });
        for (const value of preset.movements || options.MOVEMENTS[part.name]) button(movements, value, () => { part.movement = value; movement.value = value; }, part.movement === value);
      }
      number(detail, `${part.name}重量（kg）`, part.weight, (value) => { part.weight = value; });
      const reps = number(detail, `${part.name}次数（次/组）`, part.reps, (value) => { part.reps = value; }, true, 1);
      const repChoices = detail.createDiv({ cls: "time-list-exercise-chips" });
      for (const count of [8, 10, 12, 15]) button(repChoices, `${count}次`, () => { part.reps = count; reps.value = String(count); });
    }
  }
  const heading = host.createDiv({ cls: "time-list-exercise-content-heading" });
  heading.createEl("strong", { text: preset.steps ? "走路方式" : "训练内容" });
  if (config && editContent) button(heading, "+", editContent).setAttribute("aria-label", "编辑训练内容配置");
  const tags = host.createDiv({ cls: "time-list-exercise-chips" });
  for (const tag of new Set([...preset.tags, ...(draft.tags || [])])) {
    const active = draft.tags?.includes(tag);
    button(tags, tag, () => { draft.tags = active ? draft.tags.filter((item) => item !== tag) : [...(draft.tags || []), tag]; rerender(); }, active);
  }
  const showMetrics = draft.tags?.length || draft.segments?.length || Object.keys(draft.metrics || {}).length || day.metricsOpen?.[draft.project];
  if (!showMetrics) {
    button(host, "添加步数、距离或热量（选填）", () => { (day.metricsOpen ||= {})[draft.project] = true; rerender(); });
    return;
  }
  const metrics = host.createDiv({ cls: "time-list-exercise-metrics" });
  const metric = (key, title, integer = false) => number(metrics, title, draft.metrics?.[key], (value) => { (draft.metrics ||= {})[key] = value; }, integer);
  if (preset.steps || draft.metrics?.steps !== undefined) metric("steps", "本次步数（步，可选）", true);
  if (preset.distance || draft.metrics?.distance !== undefined) metric("distance", "本次距离（km，可选）");
  metric("calories", "本次活动热量（kcal，可选）");
  host.createEl("small", { text: "步数和热量请按本次实际填写；留空不计入，不估算，也不沿用上次数据。" });
}
module.exports = { renderExerciseFields, selectProject };
