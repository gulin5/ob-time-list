"use strict";
const exercise = require("./exercise-panel");
const expenses = require("./expense-panel");

const SECTIONS = [
  { key: "exercise", label: "运动", description: "记录运动项目、训练时长和训练内容，组数与重量可选。" },
  { key: "meals", label: "饮食", description: "按早餐、午餐、晚餐记录饮食，照片可选。" },
  { key: "expenses", label: "消费", description: "记录金额、类别与备注，支持固定周期支出。" },
];

// Business-specific forms are maintained in their own modules.
function renderRecordsPanel(parent, selectedTab, onSelect, plugin, iconButton) {
  const selected = SECTIONS.find((section) => section.key === selectedTab) || SECTIONS[0];
  const panel = parent.createDiv({ cls: "time-list-records" });
  const tabs = panel.createDiv({ cls: "time-list-records-tabs", attr: { role: "tablist", "aria-label": "记录类型" } });
  SECTIONS.forEach((section) => {
    const active = selected.key === section.key;
    const button = tabs.createEl("button", {
      text: section.label,
      cls: active ? "is-active" : "",
      attr: { type: "button", role: "tab", "aria-selected": String(active) },
    });
    button.addEventListener("click", () => onSelect(section.key));
  });
  const content = panel.createDiv({
    cls: "time-list-records-content",
    attr: { role: "tabpanel", "aria-label": `${selected.label}记录` },
  });
  if (selected.key === "exercise" && plugin) {
    exercise.renderExercisePanel(content, plugin, iconButton);
    return;
  }
  if (selected.key === "meals" && plugin) {
    plugin.renderMealRecords(content);
    return;
  }
  if (selected.key === "expenses" && plugin) { expenses.renderExpensePanel(content, plugin, iconButton); return; }
  content.createEl("h4", { text: `${selected.label}记录` });
  content.createEl("p", { text: selected.description });
  content.createEl("p", { cls: "time-list-records-status", text: "记录功能待接入，当前仅开放面板切换。" });
}

module.exports = { renderRecordsPanel };
