"use strict";
const model = require("./expense-model");
const dateBar = require("./record-date");

function stateFor(plugin) {
  const folder = plugin.settings.dailyFolder;
  if (!plugin.expenseUI || plugin.expenseUI.folder !== folder) plugin.expenseUI = { folder, date: model.localDate(), days: new Map() };
  const ui = plugin.expenseUI;
  if (!ui.days.has(ui.date)) ui.days.set(ui.date, { draft: { category: model.CATEGORIES[0], amount: "", note: "" }, error: "", base: null });
  return { ui, day: ui.days.get(ui.date) };
}
function snapshot(plugin, date) { return plugin.expenseSnapshots?.get(date) || { records: [], skipped: [], exists: false }; }
function quickEntries(plugin, date) {
  const seen = new Set(), items = [];
  const snapshots = [...(plugin.expenseSnapshots || new Map())].filter(([key]) => key <= date).sort(([a], [b]) => b.localeCompare(a));
  for (const [, state] of snapshots) {
    if (state.error) continue;
    for (const record of [...state.records].reverse()) {
      if (model.isRecurring(record.id)) continue;
      const key = JSON.stringify([record.category, record.cents, record.note]);
      if (seen.has(key)) continue;
      seen.add(key); items.push(record);
      if (items.length >= 6) return items;
    }
  }
  return items;
}
function syncControl(element, active) {
  element.classList?.toggle("is-active", active);
  element.setAttribute?.("aria-pressed", String(active));
}
async function change(plugin, ui, day, record, base, remove = false, clearDraft = true, reviewing = false) {
  if (day.saving || ui.folder !== plugin.settings.dailyFolder) return;
  const date = ui.date;
  day.saving = true; day.error = ""; plugin.render();
  try {
    await plugin.mutateDailyNote(date, (markdown) => model.changeRecord(markdown, record, base, remove), !remove);
    if (reviewing) { if (day.base?.id === record.id) day.base = { ...record }; }
    else if ((!remove && clearDraft) || day.base?.id === record.id) { day.draft = { category: record.category, amount: "", note: "" }; day.base = null; }
    day.confirmDelete = null;
    plugin.notifyRecord?.(remove ? "已删除" : "已记录");
  } catch (error) { day.error = error.message; }
  finally { day.saving = false; plugin.render(); }
}
function renderExpensePanel(parent, plugin, iconButton) {
  const { ui, day } = stateFor(plugin);
  const date = ui.date, today = model.localDate();
  const section = parent.createDiv({ cls: "time-list-expenses time-list-life-section" });
  const header = dateBar.render(section, date, "消费", (value) => { if (!model.dateFromKey(value) || value > model.localDate()) return false; ui.date = value; plugin.render(); return true; }, iconButton);
  const button = (host, title, callback, options = {}) => {
    const el = host.createEl("button", { text: title, cls: options.cls || "", attr: { type: "button", ...(options.label ? { "aria-label": options.label } : {}) } });
    el.addEventListener("click", callback); return el;
  };
  const status = header.createDiv({ cls: "time-list-expense-status", attr: { role: "status", "aria-live": "polite" } });

  const quick = section.createDiv({ cls: "time-list-expense-quick" });
  quick.createEl("strong", { text: "常用消费" });
  const quickGrid = quick.createDiv({ cls: "time-list-expense-quick-grid" });
  let quickButtons = [], quickKey = "";
  const syncQuick = () => {
    const items = quickEntries(plugin, date);
    const key = JSON.stringify(items.map(item=>[item.category,item.cents,item.note]));
    if(key===quickKey)return;
    quickKey=key;quickGrid.empty();quickButtons=[];
    for(const item of items){
      const entry=quickGrid.createEl("button",{cls:"time-list-expense-quick-item",attr:{type:"button","aria-label":"记一笔 "+(item.note||item.category)+" ¥"+model.formatCents(item.cents)}});
      entry.createSpan({text:item.note||item.category});
      entry.createEl("strong",{text:"¥"+model.formatCents(item.cents)});
      entry.addEventListener("click",()=>change(plugin,ui,day,{id:model.newId(),cents:item.cents,category:item.category,note:item.note},null,false,false));
      quickButtons.push(entry);
    }
    if(!items.length)quickGrid.createSpan({cls:"time-list-expense-hint",text:"记录几笔后，常用消费会出现在这里"});
  };

  const form = section.createDiv({ cls: "time-list-expense-form" });
  const formHead = form.createDiv({ cls: "time-list-expense-heading" });
  const title = formHead.createEl("strong", { text: "记一笔" });
  const cancel = button(formHead, "取消编辑", () => { day.base = null; day.draft = { category: day.draft.category || model.CATEGORIES[0], amount: "", note: "" }; sync(true); }, { cls: "time-list-expense-link" });
  const amountRow = form.createDiv({ cls: "time-list-expense-amount" });
  amountRow.createSpan({ text: "¥" });
  const amount = amountRow.createEl("input", { attr: { type: "text", inputmode: "decimal", placeholder: "0.00", "aria-label": "消费金额" } });
  const categories = form.createDiv({ cls: "time-list-expense-categories", attr: { role: "group", "aria-label": "消费类别" } });
  const categoryButtons = model.CATEGORIES.map((category) => [category, button(categories, category, () => { day.draft.category = category; sync(); }, { cls: "time-list-expense-category" })]);
  const note = form.createEl("input", { cls: "time-list-expense-note", attr: { type: "text", placeholder: "备注（选填）", "aria-label": "消费备注" } });
  amount.addEventListener("input", () => { day.draft.amount = amount.value; });
  note.addEventListener("input", () => { day.draft.note = note.value; });
  const saveButton = button(form, "保存消费", async () => {
    try {
      const record = { id: day.base?.id || model.newId(), cents: model.amountToCents(day.draft.amount), category: day.draft.category || model.CATEGORIES[0], note: String(day.draft.note || "").trim(), review: day.base?.review };
      model.normalizeRecord(record);
      await change(plugin, ui, day, record, day.base);
    } catch (error) { day.error = error.message; sync(); }
  }, { cls: "time-list-expense-save" });
  amount.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); saveButton.click?.(); } });

  const history = section.createDiv({ cls: "time-list-expense-history" });
  const historyHead = history.createDiv({ cls: "time-list-expense-heading" });
  historyHead.createEl("strong", { text: date === today ? "今日消费" : "当天消费" });
  const totalEl = historyHead.createEl("strong", { cls: "time-list-expense-total", text: "—" });
  const historyList = history.createDiv({ cls: "time-list-expense-list" });


  const rulesBox = section.createDiv({ cls: "time-list-expense-rules" });
  const ruleHead = rulesBox.createDiv({ cls: "time-list-expense-heading" });
  ruleHead.createEl("strong", { text: "固定支出" });
  const openRules = () => plugin.openExpenseConfig();
  if (iconButton) iconButton(ruleHead, "pencil", "编辑固定支出文件", openRules);
  else button(ruleHead, "✎", openRules, { cls: "time-list-expense-link", label: "编辑固定支出文件" });
  const ruleMessage = rulesBox.createDiv({ cls: "time-list-expense-status", attr: { role: "status" } });

  let historyKey = "";
  let historyActions = [];
  function sync(forceFields = false) {
    const data = snapshot(plugin, date);
    status.setText(data.error || day.error || "");
    syncQuick();
    quickButtons.forEach((el) => { el.disabled = !!(day.saving || data.error); });
    saveButton.disabled = !!(day.saving || data.error);
    title.setText(day.base ? "编辑消费" : "记一笔");
    saveButton.setText?.(day.base ? "保存修改" : "保存消费");
    cancel.disabled = !day.base;
    cancel.style?.setProperty("visibility", day.base ? "visible" : "hidden");
    for (const [category, el] of categoryButtons) { syncControl(el, day.draft.category === category); el.disabled = !!day.saving; }
    amount.disabled = note.disabled = !!day.saving;
    if (forceFields || amount.ownerDocument?.activeElement !== amount) amount.value = day.draft.amount || "";
    if (forceFields || note.ownerDocument?.activeElement !== note) note.value = day.draft.note || "";
    totalEl.setText(data.error || !data.exists ? "—" : "¥" + model.formatCents(model.total(data.records)));
    const nextHistory = JSON.stringify([data.records, data.error, day.confirmDelete]);
    if (nextHistory !== historyKey) {
      historyKey = nextHistory;
      historyList.empty?.(); historyActions = [];
      for (const record of data.records) {
        const row = historyList.createDiv({ cls: "time-list-expense-row" });
        row.createEl("strong", { cls:"time-list-expense-copy", text: record.note || record.category });
        row.createSpan({ cls: "time-list-expense-value", text: "¥" + model.formatCents(record.cents) });
        row.createSpan({ cls: "time-list-expense-hint time-list-expense-row-category", text: record.category + (model.isRecurring(record.id) ? " · 固定" : "") });
        const actions = row.createDiv({ cls: "time-list-expense-row-actions" });
        const reviewActions = actions.createDiv({ cls: "time-list-expense-review-actions", attr: { role: "group", "aria-label": "消费价值评价" } });
        for (const [review, icon, glyph, label] of [["worth", "heart", "♡", "值得"], ["regret", "heart-crack", "💔", "不值得"]]) {
          const active = record.review === review;
          const cls = "time-list-expense-review is-" + review + (active ? " is-active" : "");
          const name = label + " " + (record.note || record.category);
          const onClick = () => change(plugin,ui,day,{ ...record, review: active ? "" : review },record,false,false,true);
          const rating = iconButton ? iconButton(reviewActions, icon, name, onClick, cls) : button(reviewActions,review === "worth" && active ? "♥" : glyph,onClick,{cls,label:name});
          rating.setAttribute?.("aria-pressed",String(active));
          rating.setAttribute?.("title",active ? "取消" + label + "评价" : "标记" + label);
          historyActions.push(rating);
        }
        const edit = button(actions, "编辑", () => { day.base = { ...record }; day.draft = { category: record.category, amount: model.formatCents(record.cents), note: record.note }; sync(true); }, { cls: "time-list-expense-link", label: "编辑 " + (record.note || record.category) });
        const remove = button(actions, day.confirmDelete === record.id ? (model.isRecurring(record.id) ? "仅删本次" : "确认删除") : "删除", () => {
          if (day.confirmDelete !== record.id) { day.confirmDelete = record.id; sync(); return; }
          return change(plugin, ui, day, record, record, true);
        }, { cls: "time-list-expense-link", label: "删除 " + (record.note || record.category) });
        remove.setAttribute?.("title", model.isRecurring(record.id) ? "仅删除当次，之后按规则自动记录" : "删除该消费");
        historyActions.push(edit, remove);
      }
      if (!data.records.length) historyList.createSpan({ cls: "time-list-expense-hint", text: data.error ? "请先核对日记中的消费记录" : "还没有消费记录" });
    }
    historyActions.forEach((el) => { el.disabled = !!day.saving; });
    ruleMessage.setText(plugin.expenseConfigError || plugin.expenseGenerationError || "");

  }
  plugin.expenseView = { section, context: plugin.mealViewContext?.(date), sync };
  sync(true);
}

module.exports = { renderExpensePanel, quickEntries };
