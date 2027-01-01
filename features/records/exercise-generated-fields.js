"use strict";

function fieldName(spec, tag = "") {
  return tag ? `${tag} · ${spec.name}` : spec.name;
}

function applies(spec, tags) {
  return !spec.applicableTags?.length || tags.some(tag => spec.applicableTags.includes(tag));
}
function configuredFields(preset, tags) {
  return (preset.fields || []).flatMap((spec) => {
    const selections = spec.scope === "按内容"
      ? tags.filter(tag => applies(spec, [tag]))
      : applies(spec, tags) ? [""] : [];
    return selections.map((tag) => ({ ...spec, tag, name: fieldName(spec, tag) }));
  });
}

function reconcileDraft(day, config) {
  if (day.base || !day.draft.project) return;
  const draft = day.draft;
  const preset = config.presets?.[draft.project] || { tags: [], fields: [] };
  // Saved shortcuts from the previous form must not supply hidden data to a new session.
  draft.tags = (draft.tags || []).filter((tag) => (preset.tags || []).includes(tag));
  delete draft.segments;
  delete draft.metrics;
  const allowed = new Map(configuredFields(preset, draft.tags).map((spec) => [spec.name, spec]));
  draft.measurements = (draft.measurements || []).filter((item) => {
    const spec = allowed.get(item.name);
    return spec && item.unit === spec.unit;
  }).map((item) => ({ ...item, integer: allowed.get(item.name).type === "计数" }));
}

function render(parent, day, preset, rerender, editContent) {
  const draft = day.draft;
  const host = parent.createDiv({ cls: "time-list-exercise-extra" });
  const heading = host.createDiv({ cls: "time-list-exercise-content-heading" });
  heading.createEl("strong", { text: "训练内容" });
  const button = (container, text, handler, active, title) => {
    const element = container.createEl("button", { text, attr: { type: "button", ...(active === undefined ? {} : { "aria-pressed": String(active) }), ...(title ? { "aria-label": title, title } : {}) } });
    element.disabled = Boolean(day.saving);
    element.addEventListener("click", handler);
    return element;
  };
  if (editContent) button(heading, "+", editContent).setAttribute("aria-label", "编辑训练内容配置");
  const chips = host.createDiv({ cls: "time-list-exercise-chips" });
  const availableTags = [...new Set(preset.tags || [])];
  for (const tag of availableTags) {
    const active = Boolean(draft.tags?.includes(tag));
    button(chips, tag, () => {
      const before = draft.tags || [];
      draft.tags = active ? before.filter((item) => item !== tag) : [...before, tag];
      if (active) {
        const retained = new Set(configuredFields(preset, draft.tags).map(spec => spec.name));
        const removed = new Set(configuredFields(preset, before).filter(spec => !retained.has(spec.name)).map(spec => spec.name));
        // Explicitly removing a tag also removes its historical tag-specific data.
        // Unrelated edits never remove historical fields hidden by a config change.
        draft.measurements = (draft.measurements || []).filter(item => !removed.has(item.name) && !item.name.startsWith(tag + " · "));
      }
      rerender();
    }, active);
  }
  const renderMeasurement = (card, spec, tag = "") => {
    const name = fieldName(spec, tag);
    const isCounter = spec.type === "计数";
    const row = card.createDiv({ cls: "time-list-exercise-measurement" });
    row.createSpan({ cls: "time-list-exercise-measurement-label", text: spec.name });
    const controls = row.createDiv({ cls: `time-list-exercise-measurement-controls${isCounter ? " is-counter" : ""}` });
    const current = () => draft.measurements?.find((item) => item.name === name);
    const update = (value) => {
      draft.measurements = (draft.measurements || []).filter((item) => item.name !== name);
      if (String(value).trim()) draft.measurements.push({ name, unit: spec.unit, value: String(value), integer: isCounter });
    };
    let input;
    const adjust = (delta) => {
      const existing = current()?.value;
      if (delta < 0 && (existing === undefined || existing === "")) return;
      const value = Math.max(0, Math.floor(Number(existing) || 0) + delta);
      update(value);
      input.value = String(value);
    };
    if (isCounter) button(controls, "−", () => adjust(-1), undefined, `减少${name}`);
    input = controls.createEl("input", { attr: {
      type: "number", min: "0", step: isCounter ? "1" : "any", inputmode: isCounter ? "numeric" : "decimal",
      placeholder: "—", "aria-label": name,
    } });
    input.value = current()?.value ?? "";
    input.disabled = Boolean(day.saving);
    input.addEventListener("input", () => update(input.value));
    input.addEventListener("focus", () => input.select?.());
    if (isCounter) button(controls, "+", () => adjust(1), undefined, `增加${name}`);
    if (spec.unit) row.createSpan({ cls: "time-list-exercise-measurement-unit", text: spec.unit });
  };
  const scopedFields = preset.fields.filter((spec) => spec.scope === "按内容");
  if (scopedFields.length) {
    for (const tag of availableTags.filter((item) => draft.tags?.includes(item))) {
      const matching = scopedFields.filter(spec => applies(spec, [tag]));
      if (!matching.length) continue;
      const card = host.createDiv({ cls: "time-list-exercise-measurement-card" });
      card.createEl("strong", { cls: "time-list-exercise-measurement-heading", text: tag });
      for (const spec of matching) renderMeasurement(card, spec, tag);
    }
  }
  const sessionFields = preset.fields.filter((spec) => spec.scope === "本次" && applies(spec, draft.tags || []));
  if (sessionFields.length) {
    const card = host.createDiv({ cls: "time-list-exercise-measurement-card time-list-exercise-session-measurements" });
    for (const spec of sessionFields) renderMeasurement(card, spec);
  }
}

module.exports = { render, reconcileDraft };
