const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {
  module: { exports: {} },
  require: () => ({
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {},
    Notice: class {}, normalizePath: (value) => value, setIcon: () => {},
  }),
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../main.js"), "utf8") + `
module.exports.helpers = { normalizeLifeRecord, hasLifeRecord, buildLifeRecordBlock, parseLifeRecordBlock, buildLifeSummary, parseDiaryRecordBlock, replaceDiaryRecordBlock };`, context);
const Plugin = context.module.exports;
const h = Plugin.helpers;
const plain = (value) => JSON.parse(JSON.stringify(value));

test("运动记录在 Markdown 中往返保留，并兼容旧生活记录", () => {
  const input = { wakeTime: "07:00", sleepTime: "23:00", exercise: { type: "跑步 · 拉伸", minutes: 45, note: "5 公里 · 感觉不错 $&" } };
  const block = h.buildLifeRecordBlock(input, "2026-09-08");
  for (const date of ["2026-09-08", ""]) {
    assert.deepEqual(plain(h.parseLifeRecordBlock(block.replace(/\n/g, "\r\n"), date)), plain(h.normalizeLifeRecord(input)));
  }
  const legacy = h.parseLifeRecordBlock("> [!time-list-life] 生活打卡 · 2026-09-08\n> 起床：07:00", "2026-09-08");
  assert.deepEqual(plain(legacy.exercise), { type: "", minutes: 0, note: "" });
  assert.equal(h.hasLifeRecord({ exercise: { minutes: 30 } }), true);
  assert.equal(h.hasLifeRecord({}), false);
});

test("运动统计只包含选定月份，休息日不计入运动天数", () => {
  const summary = h.buildLifeSummary([
    { date: "2026-09-08", exercise: { minutes: 45 } },
    { date: "2026-09-09", exercise: { minutes: 30 } },
    { date: "2026-09-10", exercise: { note: "休息" } },
    { date: "2026-10-01", exercise: { minutes: 60 } },
  ], "2026-09");
  assert.equal(summary.recordDays, 3);
  assert.equal(summary.exerciseDays, 2);
  assert.equal(summary.exerciseMinutes, 75);
  for (const minutes of [-20, "invalid", Infinity]) {
    assert.equal(h.normalizeLifeRecord({ exercise: { minutes } }).exercise.minutes, 0);
  }
});

class Element {
  constructor(tag = "div", options = {}) {
    this.tag = tag; this.options = options; this.children = []; this.events = {};
  }
  createEl(tag, options) { const child = new Element(tag, options); this.children.push(child); return child; }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addEventListener(event, callback) { this.events[event] = callback; }
  addClass() {}
  setText(text) { this.text = text; }
  find(predicate) { return predicate(this) ? this : this.children.map((child) => child.find(predicate)).find(Boolean); }
}

function setup(initial = "# 2026-09-08\n\n原有日记\n") {
  const plugin = new Plugin();
  const file = { path: "Daily/2026/09/2026-09-08.md", basename: "2026-09-08", extension: "md" };
  let content = initial;
  plugin.settings = { dailyFolder: "Daily" };
  plugin.diaryDate = "2026-09-08";
  plugin.diaryDrafts = new Map();
  plugin.currentTab = "diary";
  plugin.render = () => {};
  plugin.findDailyNoteFile = () => content === null ? null : file;
  plugin.ensureDailyNoteFile = async () => { if (content === null) content = "# 2026-09-08\n"; return file; };
  plugin.app = { vault: {
    getMarkdownFiles: () => content === null ? [] : [file],
    read: async () => content,
    process: async (_, update) => { content = update(content); },
  } };
  return { plugin, getContent: () => content, setContent: (value) => { content = value; } };
}

async function diaryEditor(plugin) {
  const key = plugin.diaryDraftKey(plugin.diaryDate);
  if (!plugin.diaryDrafts.has(key)) await plugin.loadDiaryDraft(plugin.diaryDate, key);
  const root = new Element();
  plugin.renderDiary(root);
  return {
    root,
    editor: root.find((el) => el.tag === "textarea"),
    save: root.find((el) => el.options.text === "保存日记"),
  };
}

test("日记只编辑独立块，切换日期保留草稿，保存保留原文", async () => {
  const original = "# 2026-09-08\n\n原有日记\n";
  const { plugin, getContent } = setup(h.replaceDiaryRecordBlock(original, "早上散步。", "2026-09-08"));
  const { root, editor } = await diaryEditor(plugin);
  assert.equal(editor.value, "早上散步。");
  editor.value += "\n今天跑步了。";
  editor.events.input();
  root.find((el) => el.options.attr?.["aria-label"] === "前一天").events.click();
  assert.equal(plugin.diaryDate, "2026-09-07");
  plugin.diaryDate = "2026-09-08";
  const reopened = await diaryEditor(plugin);
  assert.equal(reopened.editor.value, editor.value);
  await reopened.save.events.click();
  assert.equal(h.parseDiaryRecordBlock(getContent(), plugin.diaryDate), editor.value);
  assert.ok(getContent().startsWith(original));
  assert.equal(plugin.diaryDrafts.get(plugin.diaryDraftKey(plugin.diaryDate)).dirty, false);
});

test("新建日期保存日记块，块内冲突或写入失败保留草稿", async () => {
  const { plugin, getContent, setContent } = setup(null);
  const { editor, save } = await diaryEditor(plugin);
  assert.equal(editor.value, "");
  editor.value = "新的一天";
  editor.events.input();
  await save.events.click();
  assert.equal(getContent(), "# 2026-09-08\n\n> [!time-list-life] 日记 · 2026-09-08\n> 新的一天\n");
  editor.value += "\n未保存的感想";
  editor.events.input();
  const external = h.replaceDiaryRecordBlock(getContent(), "外部修改的日记", plugin.diaryDate);
  setContent(external);
  await save.events.click();
  assert.equal(getContent(), external);
  const draft = plugin.diaryDrafts.get(plugin.diaryDraftKey(plugin.diaryDate));
  assert.equal(draft.text, editor.value);
  assert.equal(draft.dirty, true);
  plugin.app.vault.process = async () => { throw new Error("disk unavailable"); };
  await save.events.click();
  assert.equal(draft.dirty, true);
  assert.equal(save.disabled, false);
  assert.equal(editor.disabled, false);
});

test("日记保存兼容块外更新，多次保存只保留一个块", async () => {
  const { plugin, getContent, setContent } = setup();
  const original = getContent();
  const { editor, save } = await diaryEditor(plugin);
  const life = h.buildLifeRecordBlock({ exercise: { minutes: 30 } }, plugin.diaryDate);
  const otherBlocks = `\n> [!time-list-life] 任务清单 · 2026-09-08\n> - [ ] 测试任务\n\n${life}\n`;
  setContent(original + otherBlocks);
  editor.value = "今天运动了。\n\n- 一点感想\n> 引用 $&\n";
  editor.events.input();
  await save.events.click();
  assert.ok(getContent().startsWith(original + otherBlocks));
  assert.equal(h.parseDiaryRecordBlock(getContent(), plugin.diaryDate), editor.value);
  editor.value += "晚上继续记录。";
  editor.events.input();
  await save.events.click();
  assert.equal((getContent().match(/\] 日记 ·/g) || []).length, 1);
  assert.ok(getContent().includes(otherBlocks));
  assert.equal(h.parseDiaryRecordBlock(getContent(), plugin.diaryDate), editor.value);
  assert.equal(plugin.diaryDrafts.get(plugin.diaryDraftKey(plugin.diaryDate)).dirty, false);
});

test("日记块支持多段 Markdown 与 CRLF，替换保留前后内容", () => {
  const date = "2026-09-08";
  const before = "---\r\ntitle: 今天\r\n---\r\n\r\n";
  const after = "\r\n## 其他记录\r\n\r\n> [!time-list-life] 生活打卡 · 2026-09-08\r\n> 起床：07:00\r\n";
  let markdown = before + "> [!time-list-life] 日记 · 2026-09-08\r\n> 旧日记\r\n" + after;
  for (const text of ["## 今日\n\n- 感想\n> 引用\n```js\nconst x = '$&';\n```\n", ""]) {
    markdown = h.replaceDiaryRecordBlock(markdown, text, date);
    assert.equal(h.parseDiaryRecordBlock(markdown, date), text);
    assert.ok(markdown.startsWith(before));
    assert.ok(markdown.endsWith(after));
    assert.equal((markdown.match(/\] 日记 ·/g) || []).length, 1);
    assert.equal(markdown.replace(/\r\n/g, "").includes("\n"), false);
  }
});

test("重复同步生活打卡只替换打卡区块，保留日记和任务", async () => {
  const { plugin, getContent } = setup("# 2026-09-08\n\n今天很开心。\n\n- [ ] 原有任务\n");
  const record = { exercise: { type: "跑步", minutes: 30, note: "价格 $& · 放松" } };
  await plugin.syncLifeRecordToDailyNote("2026-09-08", record);
  await plugin.syncLifeRecordToDailyNote("2026-09-08", record);
  assert.equal((getContent().match(/生活打卡 ·/g) || []).length, 1);
  assert.ok(getContent().includes("今天很开心。\n\n- [ ] 原有任务"));
  assert.deepEqual(plain(h.parseLifeRecordBlock(getContent(), "2026-09-08").exercise), record.exercise);
});
