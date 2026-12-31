"use strict";
function localDate(now = new Date()) { return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0"); }
function shift(date, offset) { const value = new Date(date + "T12:00:00"); value.setDate(value.getDate() + offset); return localDate(value); }
function isValid(value, today) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return false;
  const date = new Date(value + "T12:00:00");
  return !Number.isNaN(date.getTime()) && localDate(date) === value;
}
function render(parent, date, kind, selectDate, iconButton) {
  const today = localDate();
  const header = parent.createDiv({ cls: "time-list-record-date" });
  const nav = header.createDiv({ cls: "time-list-life-date-nav time-list-record-date-nav" });
  const select = (value) => isValid(value, localDate()) && selectDate(value) !== false;
  const arrow = (icon, title, onClick) => {
    if (iconButton) return iconButton(nav, icon, title, onClick);
    const button = nav.createEl("button", { text: icon === "chevron-left" ? "‹" : "›", cls: "time-list-icon-button", attr: { type: "button", "aria-label": title } });
    button.addEventListener("click", onClick); return button;
  };
  arrow("chevron-left", "前一天" + kind, () => select(shift(date, -1)));
  const input = nav.createEl("input", { attr: { type: "date", max: today, "aria-label": kind + "日期" } });
  input.value = date;
  input.addEventListener("change", () => { if (!select(input.value)) input.value = date; });
  arrow("chevron-right", "后一天" + kind, () => select(shift(date, 1))).disabled = date >= today;
  nav.createEl("button", { text: "昨天", attr: { type: "button", "aria-label": "补记昨天" } }).addEventListener("click", () => select(shift(localDate(), -1)));
  nav.createEl("button", { text: "今天", attr: { type: "button", "aria-label": "回到今天" + kind } }).addEventListener("click", () => select(localDate()));
  return header;
}
module.exports = { render };
