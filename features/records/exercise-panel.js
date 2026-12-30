"use strict";
const model = require("./exercise-model");
const options = require("./exercise-options");
const fieldsUI = require("./exercise-fields");
const activity = require("./exercise-activity");
const configFile = require("./exercise-config");
const generated = require("./exercise-generated-fields");

function combinedRemark(record) {
  return [record.content, record.details].map((text) => String(text || "")).filter((text) => text.trim()).join("\n");
}

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00`);
  return !Number.isNaN(parsed.getTime()) && `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}` === date && date <= localDate();
}
function stateFor(plugin) {
  const folder = plugin.settings.dailyFolder;
  if (!plugin.exerciseUI || plugin.exerciseUI.folder !== folder) plugin.exerciseUI = { folder, date: localDate(), days: new Map() };
  const ui = plugin.exerciseUI;
  if (!ui.days.has(ui.date)) ui.days.set(ui.date, { records: [], draft: {}, loaded: false });
  return { ui, day: ui.days.get(ui.date) };
}
async function load(plugin, ui, day, date) {
  if (day.loading || day.saving) return;
  day.loading = true;
  day.error = "";
  try {
    await plugin.queueFileOperation(async () => {
      const files = plugin.listDailyFolderMarkdownFiles().filter((file) => file.basename === date);
      if (files.length > 1) throw new Error("当天对应多个日记文件，请先核对");
      const file = plugin.findDailyNoteFile(date);
      const markdown = file ? await plugin.app.vault.read(file) : "";
      day.records = model.readRecords(markdown);
      try { activity.sync(day, activity.read(markdown)); }
      catch (error) { activity.sync(day, {}, error.message); }
    });
    day.loaded = true;
  } catch (error) { day.records = []; day.error = error.message; day.loaded = false; }
  finally { day.loading = false; plugin.render(); }
}
async function save(plugin, ui, day, date, remove = false, record = null) {
  if (day.saving || !day.loaded || ui.folder !== plugin.settings.dailyFolder) return;
  try {
    if (!remove && plugin.settings.exerciseConfigFile) {
      if (!plugin.exerciseConfig) throw new Error("请先修正运动配置文件");
      if (!day.base && !plugin.exerciseConfig.common.includes(day.draft.project)) throw new Error("请从配置文件里的常用运动选择项目");
      generated.reconcileDraft(day, plugin.exerciseConfig);
    }
    const draft = day.draft;
    const next = record || {
      id: day.base?.id || `exercise-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      project: String(draft.project || "").trim(), minutes: Number(draft.minutes),
      content: combinedRemark(draft).trim(), details: "",
      ...options.extras(draft),
    };
    model.validateRecord(next);
    day.saving = true;
    day.error = "";
    plugin.render();
    let savedRecords;
    await plugin.mutateDailyNote(date, (markdown) => {
      const nextMarkdown = model.changeRecord(markdown, next, record || day.base, remove);
      savedRecords = model.readRecords(nextMarkdown);
      return nextMarkdown;
    }, !remove);
    day.records = savedRecords;
    let templateWarning = "";
    if (!remove && day.rememberTemplate !== false && typeof plugin.savePluginData === "function") {
      const previous = plugin.settings.exerciseTemplates;
      plugin.settings.exerciseTemplates = { ...(previous || {}), [next.project]: options.template(next) };
      try { await plugin.savePluginData(); }
      catch { plugin.settings.exerciseTemplates = previous; templateWarning = "；但快捷模板未保存，可稍后重试"; }
    }
    if (!remove || day.base?.id === next.id) { day.draft = {}; day.base = null; }
    day.projectDrafts = Object.create(null);
    day.confirmDelete = null;
    day.message = remove ? "已删除训练记录" : `训练已保存到当天日记${templateWarning}`;
  } catch (error) { day.error = error.message; }
  finally { day.saving = false; plugin.render(); }
}
function renderExercisePanel(parent, plugin, iconButton) {
  const { ui, day } = stateFor(plugin);
  const date = ui.date;
  const today = date === localDate();
  const total = Math.round(day.records.reduce((sum, record) => sum + record.minutes, 0) * 100) / 100;
  const configured = plugin.exerciseConfig;
  const fileMode = Boolean(plugin.settings.exerciseConfigFile || configured);
  if (configured) generated.reconcileDraft(day, configured);
  if (plugin.exerciseConfigError) parent.createEl("p", { cls: "time-list-exercise-feedback", text: plugin.exerciseConfigError });
  const dateRow = parent.createDiv({ cls: "time-list-exercise-date-row" });
  const dateTools = dateRow.createDiv({ cls: "time-list-life-date-nav" });
  const selectDate = (value) => { if (validDate(value)) { ui.date = value; plugin.render(); } };
  const shifted = (value, amount) => {
    const parsed = new Date(`${value}T12:00:00`); parsed.setDate(parsed.getDate() + amount);
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  };
  const arrow = (icon, title, callback) => iconButton ? iconButton(dateTools, icon, title, callback) : (() => {
    const button = dateTools.createEl("button", { text: icon === "chevron-left" ? "‹" : "›", cls: "time-list-icon-button", attr: { type: "button", "aria-label": title } });
    button.addEventListener("click", callback); return button;
  })();
  arrow("chevron-left", "前一天训练", () => selectDate(shifted(date, -1)));
  const picker = dateTools.createEl("input", { attr: { type: "date", value: date, max: localDate(), "aria-label": "训练日期" } });
  picker.value = date;
  picker.addEventListener("change", () => { if (validDate(picker.value)) selectDate(picker.value); else picker.value = date; });
  arrow("chevron-right", "后一天训练", () => selectDate(shifted(date, 1))).disabled = today;
  dateTools.createEl("button", { text: "昨天", attr: { type: "button" } }).addEventListener("click", () => selectDate(shifted(localDate(), -1)));
  dateTools.createEl("button", { text: "今天", attr: { type: "button" } }).addEventListener("click", () => selectDate(localDate()));
  if (!day.loaded) {
    parent.createEl("p", { text: day.error || "正在读取运动记录…" });
    if (!day.loading && !day.error) void load(plugin, ui, day, date);
  }
  if (day.loaded && (!fileMode || configured)) {
  const form = parent.createEl("form", { cls: `time-list-exercise-form${configured ? " time-list-exercise-form--configured" : ""}` });
  const fields = [
    ["project", "运动项目", "text", "也可以输入自己的运动项目"],
    ["minutes", "训练时长", "number", "输入分钟数"],
    ["content", "文字备注", "textarea", ""],
  ];
  let notesHost;
  for (const [key, title, type, placeholder] of fields) {
    if (key !== "project" && !day.draft.project?.trim()) continue;
    let host = form;
    if (key === "content") {
      notesHost = form.createEl("details", { cls: "time-list-exercise-details" });
      notesHost.open = day.notesOpen ?? Boolean(day.draft.content || day.draft.details);
      notesHost.createEl("summary", { text: "文字备注" });
      notesHost.addEventListener("toggle", () => {
        if (day.notesOpen !== notesHost.open) { day.notesOpen = notesHost.open; plugin.render(); }
      });
    }
    if (key === "content") { host = notesHost; if (!host?.open) continue; }
    const group = host.createDiv({ cls: `time-list-exercise-group time-list-exercise-group--${key}` });
    let inputHost = group;
    if (key === "project") {
      group.createEl("strong", { text: "常用运动" });
      if (configured) {
        const editConfig = group.createEl("button", { text: "+", cls: "time-list-exercise-config-button", attr: { type: "button", "aria-label": "编辑运动配置文件", title: "编辑运动配置文件" } });
        editConfig.addEventListener("click", async () => {
          try { await configFile.openAt(plugin); }
          catch (error) { day.error = error.message; plugin.render(); }
        });
      } else {
        inputHost = group.createEl("details", { cls: "time-list-exercise-custom-project" });
        inputHost.open = Boolean(day.customProjectOpen || (day.draft.project && !model.PROJECTS.includes(day.draft.project)));
        inputHost.createEl("summary", { text: "+", attr: { "aria-label": "自定义及其他运动项目", title: "自定义及其他运动项目" } });
        inputHost.addEventListener("toggle", () => { day.customProjectOpen = inputHost.open; });
      }
    }
    const label = configured && key === "project" ? null : inputHost.createEl("label", { cls: "time-list-exercise-field" });
    if (key !== "minutes" && key !== "content") label?.createSpan({ text: title });
    const input = label?.createEl(key === "minutes" ? "select" : type === "textarea" ? "textarea" : "input", { attr: { type, placeholder, "aria-label": title } });
    if (key === "minutes") {
      const current = String(day.draft.minutes || "");
      const values = ["", "15", "30", "45", "60", "90", "120"];
      if (current && !values.includes(current)) values.push(current);
      for (const value of values) input.createEl("option", { text: value ? `${value} 分钟` : "选择时长", attr: { value } });
      input.createEl("option", { text: "自定义时长…", attr: { value: "custom" } });
      input.addEventListener("change", () => {
        if (input.value === "custom") { day.customMinutesOpen = true; plugin.render(); }
        else { day.draft.minutes = input.value; day.customMinutesOpen = false; day.message = ""; plugin.render(); }
      });
      if (day.customMinutesOpen) {
        const custom = label.createEl("input", { attr: { type: "number", min: "0.01", step: "any", placeholder: "输入分钟数", "aria-label": "自定义训练分钟数" } });
        custom.value = current;
        custom.required = true;
        custom.disabled = Boolean(day.saving);
        custom.addEventListener("input", () => { day.draft.minutes = custom.value; });
      }
    }
    if (input) input.value = key === "content" ? combinedRemark(day.draft) : day.draft[key] || "";
    if (key === "minutes" && day.customMinutesOpen) input.value = "custom";
    if (input) input.disabled = Boolean(day.saving);
    if (input && (key === "project" || key === "minutes")) input.required = true;
    if (key === "minutes") { input.min = "0.01"; input.step = "any"; }
    const choices = [];
    const syncChoices = () => choices.forEach(({ button, value }) => {
      button.setAttribute("aria-pressed", String(String(day.draft[key]) === String(value)));
    });
    if (key === "project") {
      const chips = group.createDiv({ cls: `time-list-exercise-chips time-list-exercise-chips--${key}` });
      const common = configured?.common || options.COMMON_PROJECTS;
      const values = [...new Set(common)];
      const customValues = [...new Set([...(configured ? [] : options.CUSTOM_PROJECTS), ...Object.keys(plugin.settings.exerciseTemplates || {}), ...day.records.map((r) => r.project)])]
        .filter((value) => !common.includes(value));
      const otherButtons = configured ? null : inputHost.createDiv({ cls: "time-list-exercise-chips" });
      for (const value of [...new Set([...values, ...(configured ? [] : customValues)])]) {
        const button = (common.includes(value) ? chips : otherButtons).createEl("button", {
          text: key === "project" ? value : `${value} 分钟`,
          attr: { type: "button", "aria-pressed": String(String(day.draft[key]) === String(value)) },
        });
        button.disabled = Boolean(day.saving);
        choices.push({ button, value });
        button.addEventListener("click", () => {
          if (key === "project") {
            fieldsUI.selectProject(day, String(value), plugin.settings.exerciseTemplates);
            plugin.render(); return;
          }
          day.draft[key] = String(value); if (input) input.value = String(value); day.message = ""; syncChoices();
        });
      }
    }
    if (input && key !== "minutes") input.addEventListener("input", () => {
      day.draft[key] = input.value;
      if (key === "content") day.draft.details = "";
      day.message = ""; syncChoices();
    });
    if (key === "project" && input) {
      const initialProject = day.draft.project || "";
      input.addEventListener("change", () => {
        const project = input.value.trim();
        day.draft.project = initialProject;
        fieldsUI.selectProject(day, project, plugin.settings.exerciseTemplates);
        plugin.render();
      });
    }
    if (key === "minutes" && day.draft.project) fieldsUI.renderExerciseFields(form, day, () => plugin.render(), configured, () => configFile.openAt(plugin, day.draft.project, "内容").catch((error) => { day.error = error.message; plugin.render(); }));
  }
  if (day.draft.project?.trim()) {
  const actions = form.createDiv({ cls: "time-list-exercise-actions time-list-exercise-submit" });
  const submit = actions.createEl("button", { text: day.saving ? "正在保存…" : day.base ? "保存修改" : "保存训练", cls: "time-list-exercise-save", attr: { type: "submit" } });
  submit.disabled = Boolean(day.saving || day.loading);
  if (day.base) {
    const cancel = actions.createEl("button", { text: "取消编辑", attr: { type: "button" } });
    cancel.disabled = Boolean(day.saving);
    cancel.addEventListener("click", () => { day.draft = {}; day.base = null; plugin.render(); });
  }
  }
  form.addEventListener("submit", (event) => { event.preventDefault(); void save(plugin, ui, day, date); });
  }
  if (fileMode && !configured) {
    const editConfig = parent.createEl("button", { text: "编辑运动配置文件", attr: { type: "button" } });
    editConfig.addEventListener("click", async () => {
      try { await configFile.openAt(plugin); }
      catch (error) { day.error = error.message; plugin.render(); }
    });
  }
  if (day.loaded && (day.error || day.message)) parent.createEl("p", { cls: "time-list-exercise-feedback", text: day.error || day.message, attr: { role: "status" } });
  if (!day.loaded) return;
  const history = parent.createDiv({ cls: "time-list-exercise-history-heading" });
  history.createEl("strong", { text: today ? "今日训练" : "当日训练" });
  history.createSpan({ text: `${day.records.length} 次 · ${total} 分钟` });
  if (!day.records.length) parent.createDiv({ cls: "time-list-exercise-empty", text: "还没有训练记录，完成后记下今天的第一练。" });
  for (const record of day.records) {
    const row = parent.createDiv({ cls: "time-list-exercise-record" });
    const rowHead = row.createDiv({ cls: "time-list-exercise-record-heading" });
    rowHead.createEl("strong", { text: record.project, attr: { style: `color:${model.projectColor(record.project)}` } });
    rowHead.createSpan({ cls: "time-list-exercise-record-duration", text: `${record.minutes} 分钟` });
    const remark = combinedRemark(record);
    if (remark) row.createEl("p", { text: remark });
    if (record.tags?.length) row.createEl("p", { text: record.tags.join(" · ") });
    for (const item of record.measurements || []) row.createEl("p", { text: `${item.name}：${item.value}${item.unit ? ` ${item.unit}` : ""}` });
    for (const part of record.segments || []) row.createEl("p", { text: [part.name, part.sets !== undefined ? `${part.sets} 组` : "", part.movement, part.weight !== undefined ? `${part.weight} kg` : "", part.reps !== undefined ? `${part.reps} 次/组` : ""].filter(Boolean).join(" · ") });
    if (record.metrics) row.createEl("p", { text: [["steps", "步"], ["distance", "km"], ["calories", "kcal"]].filter(([key]) => record.metrics[key] !== undefined).map(([key, unit]) => `${record.metrics[key]} ${unit}`).join(" · ") });
    const buttons = row.createDiv({ cls: "time-list-exercise-actions" });
    const edit = buttons.createEl("button", { text: "编辑", attr: { type: "button" } });
    edit.disabled = Boolean(day.saving);
    edit.addEventListener("click", () => { day.base = JSON.parse(JSON.stringify(record)); day.draft = JSON.parse(JSON.stringify(record)); day.projectDrafts = {}; day.message = ""; day.error = ""; plugin.render(); });
    const remove = buttons.createEl("button", { text: day.confirmDelete === record.id ? "确认删除" : "删除", attr: { type: "button" } });
    remove.disabled = Boolean(day.saving);
    remove.addEventListener("click", () => {
      if (day.confirmDelete === record.id) void save(plugin, ui, day, date, true, record);
      else { day.confirmDelete = record.id; plugin.render(); }
    });
  }
}
function syncFromFiles(plugin, snapshots, failure = "") {
  const ui = plugin.exerciseUI;
  if (!ui || ui.folder !== plugin.settings.dailyFolder) return;
  for (const [date, day] of ui.days) {
    if (day.saving) continue;
    const snapshot = snapshots.get(date);
    day.records = snapshot?.records || [];
    day.error = failure || snapshot?.error || "";
    day.loaded = !day.error;
    day.message = "";
    activity.sync(day, snapshot?.activity, failure || snapshot?.activityError || "");
  }
}
module.exports = { renderExercisePanel, syncFromFiles };
