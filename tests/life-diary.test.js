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
module.exports.helpers = { normalizeLifeRecord, hasLifeRecord, buildLifeRecordBlock, parseLifeRecordBlock, buildLifeSummary, parseDiaryRecordBlock, replaceDiaryRecordBlock, parseHappinessRecordBlock, replaceHappinessRecordBlock, setupInputModalLayout, hideMobileInputModal, InputModal, addIconButton, todayKey, shiftDateKey, buildLifeChartDays, renderLifeCombinedTrendSvg, renderLifeTrendSvg, renderLifeDonutSvg, isValidLifeDate, calculateLifeStreak, calculateLifeWeekRate, renderRecordsPanel: recordsPanel.renderRecordsPanel };`, context);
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
    this.value = options.attr?.value || "";
  }
  createEl(tag, options) { const child = new Element(tag, options); this.children.push(child); return child; }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addEventListener(event, callback) { this.events[event] = callback; }
  addClass() {}
  empty() { this.children=[]; }
  setText(text) { this.text = text; }
  checkValidity() { return true; }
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
  assert.ok(root.find(el=>el.options.cls==="time-list-diary-heading"&&el.children.some(child=>child.options.text==="保存日记")));
  assert.equal(root.find(el=>el.options.text==="打开日记文件"||el.options.text==="可以开始记录了"),undefined);
  assert.ok(root.find(el=>el.options.text==="幸福时刻"));
  const diaryCard=root.find(el=>el.options.cls==="time-list-summary-card time-list-diary-card");
  const actions=diaryCard.children.find(el=>el.options.cls==="time-list-diary-heading");
  assert.equal(actions.children[0].options.text,"幸福时刻");assert.equal(actions.children[1].options.text,"保存日记");
  assert.ok(diaryCard.children.indexOf(actions)<diaryCard.children.indexOf(editor));
  assert.equal(diaryCard.children.find(el=>el.options.cls==="time-list-happiness-card"),undefined);
  assert.ok(root.find(el=>el.options.attr?.["aria-label"]==="补记昨天"));
  assert.ok(root.find(el=>el.options.attr?.["aria-label"]==="回到今天日记"));
  editor.value += "\n今天跑步了。";
  editor.events.input();
  root.find((el) => el.options.attr?.["aria-label"] === "前一天日记").events.click();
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

test("快捷打卡完整往返，未熬夜与未记录区分，兼容旧心情", () => {
  for (const lateNight of [true, false, null]) {
    for (const mood of ["low", "medium", "high", "calm", "anxious", "irritable", "sad"]) {
      const record = { lateNight, earlyRise: lateNight, mood, energy: "high", exercised: true, footBath: true,
        checkins: ["阅读", "阅读", '拉伸 · 心情：差 $& "引号"', "__proto__"] };
      const block = h.buildLifeRecordBlock(record, "2026-09-08");
      assert.deepEqual(plain(h.parseLifeRecordBlock(block, "2026-09-08")), plain(h.normalizeLifeRecord(record)));
      assert.equal(h.parseLifeRecordBlock(block, "2026-09-08").mood, mood);
    }
  }
  assert.equal(h.hasLifeRecord({ lateNight: false }), true);
  assert.equal(h.hasLifeRecord({ footBath: true }), true);
  assert.equal(h.hasLifeRecord({ checkins: ["阅读"] }), true);
  assert.equal(h.parseLifeRecordBlock("> [!time-list-life] 生活打卡 · 2026-09-08\n> 心情：高", "2026-09-08").mood, "high");
});

test("无时长运动、泡脚、自定义打卡和跨月昨晚熬夜计入统计", () => {
  const summary = h.buildLifeSummary([
    { date: "2026-09-01", lateNight: true }, // 属于八月最后一晚
    { date: "2026-09-08", exercised: true, footBath: true, checkins: ["阅读", "阅读"] },
    { date: "2026-09-09", exercise: { minutes: 30 }, checkins: ["阅读"] },
    { date: "2026-09-10", exercised: false, exercise: { minutes: 60 }, lateNight: false, sleepTime: "23:30" },
    { date: "2026-10-01", lateNight: true, footBath: true, checkins: ["阅读"] },
  ], "2026-09");
  assert.equal(summary.exerciseDays, 2);
  assert.equal(summary.exerciseTimedDays, 1);
  assert.equal(summary.exerciseMinutes, 30);
  assert.equal(summary.footBathDays, 1);
  assert.equal(summary.checkinCounts["阅读"], 2);
  assert.equal(summary.lateSleepDays, 1);
  assert.equal(summary.averageSleepMinutes, 0);
  assert.equal(h.buildLifeSummary([{ date: "2026-09-08", earlyRise: true }, { date: "2026-09-09", earlyRise: false, wakeTime: "06:00" }], "2026-09").earlyWakeDays, 1);
});

test("连续快捷打卡串行保存，重新读取保留所有点击与撤销", async () => {
  const { plugin, getContent } = setup();
  plugin.lifeDrafts = new Map();
  plugin.state = { lifeRecords: {} };
  const date = plugin.diaryDate;
  const first = plugin.updateLifeCheckin(date, (record) => { record.lateNight = false; });
  const second = plugin.updateLifeCheckin(date, (record) => { record.footBath = true; });
  const third = plugin.updateLifeCheckin(date, (record) => { record.exercised = true; record.checkins = ["阅读"]; });
  await Promise.all([first, second, third]);
  const saved = h.parseLifeRecordBlock(getContent(), date);
  assert.equal(saved.lateNight, false);
  assert.equal(saved.footBath, true);
  assert.equal(saved.exercised, true);
  assert.deepEqual(plain(saved.checkins), ["阅读"]);
  assert.equal(plugin.lifeDrafts.size, 0);
  await plugin.updateLifeCheckin(date, (record) => { record.footBath = false; record.checkins = []; });
  assert.equal(h.parseLifeRecordBlock(getContent(), date).footBath, false);
  assert.ok(getContent().includes("原有日记"));
});

test("自动保存失败可重试，遇到外部修改保留草稿并不覆盖", async () => {
  const { plugin, getContent, setContent } = setup();
  plugin.lifeDrafts = new Map();
  plugin.state = { lifeRecords: {} };
  const process = plugin.app.vault.process;
  plugin.app.vault.process = async () => { throw new Error("disk unavailable"); };
  const date = plugin.diaryDate;
  const key = plugin.diaryDraftKey(date);
  await plugin.updateLifeCheckin(date, (record) => { record.footBath = true; });
  const draft = plugin.lifeDrafts.get(key);
  assert.match(draft.error, /disk unavailable/);
  assert.equal(h.parseLifeRecordBlock(getContent(), date), null);
  plugin.app.vault.process = process;
  await plugin.saveLifeCheckin(date, key, draft);
  assert.equal(h.parseLifeRecordBlock(getContent(), date).footBath, true);
  const external = getContent().replace("泡脚：已完成", "昨晚熬夜：否");
  setContent(external);
  await plugin.updateLifeCheckin(date, (record) => { record.exercised = true; });
  assert.equal(getContent(), external);
  assert.match(plugin.lifeDrafts.get(key).error, /已被修改/);
});

test("生活界面合并作息与状态，饮食独立录入且保留原数据", async () => {
  const plugin = new Plugin();
  plugin.settings = { dailyFolder: "Daily", dailyCheckins: ["阅读"] };
  plugin.state = { lifeRecords: { [h.todayKey()]: h.normalizeLifeRecord({ exercised: true, footBath: true }) } };
  plugin.lifeDrafts = new Map();
  plugin.lifeMonth = "2026-09";
  plugin.render = () => {};
  plugin.syncLifeRecordToDailyNote = async (date, record) => { plugin.state.lifeRecords[date] = h.normalizeLifeRecord(record); };
  const render = () => { const root = new Element(); plugin.renderLife(root); return root; };
  const renderMeals = () => { const root = new Element(); h.renderRecordsPanel(root, "meals", () => {}, plugin); return root; };
  const click = async (label, view = render) => {
    const button = view().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === label);
    assert.ok(button, label);
    await button.events.click();
  };
  const root = render();
  assert.equal(root.find((el) => el.tag === "select"), undefined);
  assert.equal(root.find((el) => (el.tag === "input" && el.options.attr?.type !== "date") || el.tag === "textarea"), undefined);
  assert.equal(root.find((el) => el.options.text === "补充详情（可选）"), undefined);
  const states = root.find((el) => el.options.cls === "time-list-life-states");
  for (const label of ["睡眠记录", "精力", "情绪"]) assert.ok(states.find((el) => el.options.attr?.["aria-label"] === label));
  for (const label of ["早餐", "午餐", "晚餐"]) {
    assert.equal(root.find((el) => el.options.attr?.["aria-label"] === label), undefined);
    assert.ok(renderMeals().find((el) => el.options.attr?.["aria-label"] === label));
  }
  assert.equal(states.find((el) => el.tag === "details"), undefined);
  const checkin = root.find((el) => el.options.cls === "time-list-summary-card time-list-life-checkin");
  const groups = checkin.children.map((el) => el.options.cls);
  assert.ok(groups.indexOf("time-list-life-state-section") < groups.indexOf("time-list-life-habits"));
  assert.equal(groups.includes("time-list-life-routine"), false);
  assert.ok(states.find(el=>el.options.attr?.["aria-label"]==="睡觉"));
  assert.ok(states.find(el=>el.options.attr?.["aria-label"]==="起床"));
  await click("充沛");
  assert.equal(Object.values(plugin.state.lifeRecords)[0].energyLevel, "full");
  assert.equal(render().find((el) => el.options.attr?.["aria-label"] === "精力状态（选填）"), undefined);
  await click("偏低");
  assert.equal(Object.values(plugin.state.lifeRecords)[0].energyLevel, "reduced");
  await click("偏低");
  assert.equal(Object.values(plugin.state.lifeRecords)[0].energyLevel, "");
  await click("充沛");
  for (const [label, key] of [["喜悦", "joy"], ["焦虑", "anxiety"], ["愤怒", "anger"]]) {
    await click(label);
    assert.deepEqual(plain(Object.values(plugin.state.lifeRecords)[0].emotions), [key]);
  }
  await click("愤怒");
  assert.deepEqual(plain(Object.values(plugin.state.lifeRecords)[0].emotions), []);
  await click("焦虑");
  assert.deepEqual(plain(Object.values(plugin.state.lifeRecords)[0].emotions), ["anxiety"]);
  assert.equal(render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === "运动"), undefined);
  assert.ok(root.find(el=>el.options.cls==="time-list-life-state-section").find(el=>el.options.cls==="time-list-life-subhead").find(el=>el.options.attr?.["aria-label"]==="经期中"));
  assert.equal(states.find(el=>el.options.attr?.["aria-label"]==="经期中"),undefined);
  await click("经期中");
  const periodDate=h.todayKey();
  assert.equal(plugin.getLifeRecord(periodDate).menstruating,true);
  assert.equal(render().find(el=>el.options.attr?.["aria-label"]==="经期中").options.attr["aria-pressed"],"true");
  assert.ok(h.hasLifeRecord({menstruating:true}));
  assert.equal(h.parseLifeRecordBlock(h.buildLifeRecordBlock({menstruating:true},periodDate),periodDate).menstruating,true);
  assert.equal(h.parseLifeRecordBlock(h.buildLifeRecordBlock({footBath:true},periodDate),periodDate).menstruating,false);
  await click("经期中");
  assert.equal(plugin.getLifeRecord(periodDate).menstruating,false);
  assert.ok(!h.buildLifeRecordBlock(plugin.getLifeRecord(periodDate),periodDate).includes("经期："));
  assert.equal(render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === "泡脚"), undefined);
  assert.equal(render().find((el) => el.options.cls === "time-list-life-progress"), undefined);
  await click("阅读");
  assert.equal(render().find((el) => el.options.cls === "time-list-life-progress"), undefined);
  assert.equal(render().find((el) => el.options.text === "已记录"), undefined);
  assert.ok(plugin.recordNotice);
  const record = Object.values(plugin.state.lifeRecords)[0];
  assert.equal(record.lateNight, null);
  assert.equal(record.earlyRise, null);
  assert.equal(record.energy, "");
  assert.equal(record.energyState, "");
  assert.equal(record.energyLevel, "full");
  assert.equal(record.mood, "");
  assert.deepEqual(plain(record.emotions), ["anxiety"]);
  assert.equal(record.exercised, true);
  assert.equal(record.footBath, true);
  assert.deepEqual(plain(record.checkins), ["阅读"]);

  // Further edits must preserve the historical exercise and foot-bath values.
  assert.equal(Object.values(plugin.state.lifeRecords)[0].lateNight, null);
  assert.equal(Object.values(plugin.state.lifeRecords)[0].footBath, true);
  const quality = () => renderMeals().find((el) => el.options.attr?.["aria-label"] === "早餐感受");
  assert.ok(quality());
  for(const meal of ["早餐","午餐","晚餐"]){
    const group=renderMeals().find(el=>el.options.attr?.["aria-label"]===meal+"感受");
    assert.deepEqual(group.children[0].children.map(el=>el.options.attr["aria-label"]),["均衡","偏油/重口","随便应付"]);
  }
  for(const value of ["balanced","heavy","quick"]){
    const input={meals:{breakfast:{source:"home",quality:value}}};
    assert.equal(h.parseLifeRecordBlock(h.buildLifeRecordBlock(input,h.todayKey()),h.todayKey()).meals.breakfast.quality,value);
  }
  assert.equal(quality().find((el) => el.tag === "button").disabled, true);
  await click("自己做饭", renderMeals);
  assert.ok(quality());
  assert.equal(renderMeals().find((el) => el.options.attr?.["aria-label"] === "午餐感受").find((el) => el.tag === "button").disabled, true);
  await click("均衡", renderMeals);
  assert.equal(Object.values(plugin.state.lifeRecords)[0].meals.breakfast.quality, "balanced");
  await click("均衡", renderMeals);
  assert.equal(Object.values(plugin.state.lifeRecords)[0].meals.breakfast.quality, "");
  await click("偏油/重口", renderMeals);
  await click("未吃", renderMeals);
  assert.ok(quality());
  assert.equal(quality().find((el) => el.tag === "button").disabled, true);
  assert.equal(Object.values(plugin.state.lifeRecords)[0].meals.breakfast.quality, "");
  await click("自己做饭", renderMeals);
  await click("随便应付", renderMeals);
  await click("自己做饭", renderMeals);
  assert.ok(quality());
  assert.equal(quality().find((el) => el.tag === "button").disabled, true);
  assert.equal(Object.values(plugin.state.lifeRecords)[0].meals.breakfast.quality, "");
});

test("日期入口和图表日历都能补记，今天与昨天独立，拒绝未来或无效日期", async () => {
  const plugin = new Plugin();
  const today = h.todayKey();
  const yesterday = h.shiftDateKey(today, -1);
  plugin.settings = { dailyFolder: "Daily", dailyCheckins: ["阅读"] };
  plugin.state = { lifeRecords: { [today]: h.normalizeLifeRecord({ mood: "high" }), [yesterday]: h.normalizeLifeRecord({ checkins: ["旧选项"], mood: "low" }) } };
  plugin.lifeDrafts = new Map();
  plugin.lifeMonth = today.slice(0, 7);
  plugin.render = () => {};
  plugin.syncLifeRecordToDailyNote = async (date, record) => { plugin.state.lifeRecords[date] = h.normalizeLifeRecord(record); };
  const render = () => { const root = new Element(); plugin.renderLife(root); return root; };
  const button = (label) => render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === label);
  assert.equal(button("后一天打卡").disabled, true);
  button("补记昨天").events.click();
  assert.equal(plugin.lifeDate, yesterday);
  assert.equal(render().find((el) => el.options.attr?.["aria-label"] === "打卡日期").value, yesterday);
  assert.equal(button("旧选项").options.attr["aria-pressed"], "true");
  assert.equal(render().find((el) => el.options.text === "旧心情：差（原记录）"), undefined);
  assert.equal(plugin.getLifeRecord(yesterday).mood, "low");
  await button("阅读").events.click();
  assert.deepEqual(plain(plugin.state.lifeRecords[yesterday].checkins), ["旧选项", "阅读"]);
  assert.deepEqual(plain(plugin.state.lifeRecords[today].checkins), []);
  button("回到今天打卡").events.click();
  assert.equal(render().find((el) => el.options.text === "旧心情：好（原记录）"), undefined);
  assert.equal(plugin.getLifeRecord(today).mood, "high");
  assert.equal(plugin.selectLifeDate(h.shiftDateKey(today, 1)), false);
  assert.equal(plugin.selectLifeDate("2026-02-30"), false);
  const dateInput = render().find((el) => el.options.attr?.["aria-label"] === "打卡日期");
  dateInput.value = "2024-02-29";
  dateInput.events.change();
  assert.equal(plugin.lifeMonth, "2024-02");
  assert.equal(plugin.lifeDate, "2024-02-29");
  const day = render().find((el) => el.options.attr?.["aria-label"] === "2024-02-28，未记录，点击补记");
  assert.ok(day);
  day.events.click();
  assert.equal(plugin.lifeDate, "2024-02-28");
  await button("阅读").events.click();
  assert.deepEqual(plain(plugin.state.lifeRecords["2024-02-28"].checkins), ["阅读"]);
});

test("饮食面板可独立选日期，读取旧三餐并保存到对应日记，生活状态不受影响", async () => {
  const plugin = new Plugin();
  const today = h.todayKey();
  const yesterday = h.shiftDateKey(today, -1);
  plugin.settings = { dailyFolder: "Daily", dailyCheckins: ["阅读"] };
  plugin.state = { lifeRecords: {
    [today]: h.normalizeLifeRecord({ mood: "high" }),
    [yesterday]: h.normalizeLifeRecord({ energy: "low", checkins: ["阅读"], meals: { breakfast: { source: "home", quality: "balanced" } } }),
  } };
  // Use the stored normalized record, including the original meal fields.
  const before = plain(plugin.getLifeRecord(yesterday));
  plugin.lifeDrafts = new Map();
  plugin.render = () => {};
  plugin.syncLifeRecordToDailyNote = async (date, record) => { plugin.state.lifeRecords[date] = h.normalizeLifeRecord(record); };
  const render = () => { const root = new Element(); h.renderRecordsPanel(root, "meals", () => {}, plugin); return root; };
  const button = (label) => render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === label);
  assert.equal(button("后一天饮食").disabled, true);
  button("补记昨天").events.click();
  assert.equal(plugin.mealDate, yesterday);
  assert.equal(plugin.lifeDate, undefined);
  assert.equal(render().find((el) => el.options.attr?.["aria-label"] === "饮食日期").value, yesterday);
  const breakfast = render().find((el) => el.options.attr?.["aria-label"] === "早餐");
  await breakfast.find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === "未吃").events.click();
  const saved = plain(plugin.getLifeRecord(yesterday));
  assert.equal(saved.meals.breakfast.source, "skip");
  assert.equal(saved.meals.breakfast.quality, "");
  assert.equal(saved.energy, before.energy);
  assert.deepEqual(saved.checkins, before.checkins);
  assert.equal(plugin.getLifeRecord(today).meals.breakfast.source, "");
  assert.equal(plugin.getLifeRecord(today).mood, "high");
  button("回到今天饮食").events.click();
  assert.equal(render().find((el) => el.options.attr?.["aria-label"] === "饮食日期").value, today);
  const picker = render().find((el) => el.options.attr?.["aria-label"] === "饮食日期");
  picker.value = h.shiftDateKey(today, 1);
  picker.events.change();
  assert.equal(picker.value, today);
});

test("单选情绪在日历格子内叠层显示，替换和取消时同步刷新", async () => {
  const plugin = new Plugin();
  const today = h.todayKey();
  const yesterday = h.shiftDateKey(today, -1);
  plugin.settings = { dailyFolder: "Daily", dailyCheckins: [] };
  plugin.state = { lifeRecords: { [today]: h.normalizeLifeRecord({ energy: "high" }) } };
  plugin.lifeDrafts = new Map();
  plugin.lifeMonth = today.slice(0, 7);
  plugin.render = () => {};
  plugin.syncLifeRecordToDailyNote = async (date, record) => { plugin.state.lifeRecords[date] = h.normalizeLifeRecord(record); };
  const render = () => { const root = new Element(); plugin.renderLife(root); return root; };
  const click = async (label) => render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === label).events.click();
  const day = () => render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"]?.startsWith(today + "，"));
  const badge = () => day().find((el) => el.options.cls === "time-list-life-calendar-emotion");
  assert.equal(badge(), undefined);
  await click("喜悦");
  assert.equal(badge().options.attr["data-emotion"], "joy");
  const art = (element) => element.find((el) => el.options.cls === "time-list-emotion-animal");
  const pickerFace = render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === "喜悦");
  assert.match(art(badge()).innerHTML, /<svg viewBox="0 0 32 32"/);
  assert.equal(art(badge()).innerHTML, art(pickerFace).innerHTML);
  const unique = new Set(["喜悦", "满足", "期待", "焦虑", "愤怒", "悲伤", "失望", "厌恶", "孤独", "无聊"].map((label) => art(render().find((el) => el.tag === "button" && el.options.attr?.["aria-label"] === label)).innerHTML));
  assert.equal(unique.size, 10);
  assert.match(day().options.cls, /\bhas-emotion\b/);
  assert.equal(day().children[0].options.cls, "time-list-life-calendar-badge");
  assert.equal(day().children[1].options.cls, "time-list-life-calendar-number");
  assert.equal(day().children[1].options.text, String(Number(today.slice(8))));
  assert.match(day().options.attr.title, /情绪：喜悦/);
  await click("焦虑");
  assert.deepEqual(plain(plugin.getLifeRecord(today).emotions), ["anxiety"]);
  assert.equal(badge().options.attr["data-emotion"], "anxiety");
  await click("焦虑");
  assert.deepEqual(plain(plugin.getLifeRecord(today).emotions), []);
  assert.doesNotMatch(day().options.cls, /\bhas-emotion\b/);
  assert.equal(badge(), undefined);
  // Existing multi-select records are not silently migrated on load.
  plugin.state.lifeRecords[yesterday] = h.normalizeLifeRecord({ emotions: ["joy", "anger"] });
  assert.deepEqual(plain(plugin.getLifeRecord(yesterday).emotions), ["joy", "anger"]);
});

test("图表按月逐日呈现，漏记保持空白，未来记录不进入图表", () => {
  const days = h.buildLifeChartDays([
    { date: "2024-02-01", mood: "low" },
    { date: "2024-02-03", energy: "high" },
    { date: "2024-02-20", mood: "high" },
    { date: "2024-03-01", footBath: true },
  ], "2024-02", "2024-02-15");
  assert.equal(days.length, 29);
  assert.equal(days.filter((day) => day.hasRecord).length, 2);
  assert.equal(days[0].legacyMood, "low");
  assert.equal(days[0].energyState, "");
  assert.equal(days[1].hasRecord, false);
  assert.deepEqual(plain(days[1].emotions), []);
  assert.equal(days[2].legacyEnergy, "high");
  assert.equal(days[19].future, true);
  assert.equal(days[19].hasRecord, false);
  assert.equal(h.isValidLifeDate("2024-02-29"), true);
  assert.equal(h.isValidLifeDate("2023-02-29"), false);
});

test("生活概览顶部展示作息与精力三色折线，连续记录移入日历标题，不展示已记录天数", () => {
  const plugin = new Plugin();
  const today = h.todayKey();
  plugin.settings = { dailyFolder: "Daily", dailyCheckins: [] };
  plugin.state = { lifeRecords: { [today]: h.normalizeLifeRecord({ energyLevel: "full", energyState: "mental" }) } };
  plugin.lifeDrafts = new Map();
  plugin.lifeMonth = today.slice(0, 7);
  plugin.render = () => {};
  const render = () => { const root = new Element(); plugin.renderLife(root); return root; };
  const root = render();
  const overview = root.find((el) => el.options.cls === "time-list-life-overview-stats");
  assert.ok(overview.find((el) => el.options.text === "作息与精力"));
  assert.ok(overview.find((el) => el.options.text === "昨晚入睡"));
  assert.equal(overview.find((el) => el.options.text === "本周完成率"), undefined);
  assert.equal(overview.find((el) => el.options.cls === "time-list-life-week-progress"), undefined);
  assert.ok(overview.find((el) => el.options.cls === "time-list-life-combined-svg").innerHTML.includes("充沛"));
  assert.match(overview.find((el) => el.options.cls === "time-list-life-combined-svg").innerHTML, /viewBox="0 0 320 122"/);
  assert.equal(overview.find((el) => el.options.text?.startsWith("连续记录")), undefined);
  const calendar = root.find((el) => el.options.cls === "time-list-life-calendar-chart");
  assert.equal(calendar.find((el) => el.options.cls === "time-list-life-chart-note time-list-life-calendar-streak").options.text, "连续记录 1 天");
  assert.equal(calendar.find((el) => /^已记录\s+\d/.test(el.options.text || "")), undefined);
  assert.equal(root.find((el) => el.options.attr?.["aria-label"] === "概览图表"), undefined);
  assert.equal(root.find((el) => el.options.text === "情绪出现天数"), undefined);
  assert.equal(root.find((el) => el.options.text === "就餐方式"), undefined);
  assert.equal(root.find((el) => el.options.text === "饮食感受"), undefined);
  assert.ok(root.find((el) => el.options.attr?.["aria-label"] === "打卡图表"));
  // A stale prior tab value cannot hide the calendar after this update.
  plugin.lifeChartTab = "meals";
  assert.ok(render().find((el) => el.options.cls === "time-list-life-calendar-chart"));
  // The removed entry was only UI; old note content remains available.
  assert.equal(plugin.getLifeRecord(today).energyState, "mental");
});

test("五档精力等级独立记录，折线支持全部五档和旧等级，选填状态不覆盖强弱", () => {
  const levels = ["exhausted", "reduced", "average", "good", "full"];
  const labels = ["耗尽", "偏低", "正常", "较好", "充沛"];
  const records = levels.map((energyLevel, i) => ({ date: `2024-02-0${i+1}`, energyLevel, energyState: "mental" }));
  for (let i = 0; i < records.length; i++) {
    const block = h.buildLifeRecordBlock(records[i], records[i].date);
    assert.match(block, new RegExp("精力等级：" + labels[i]));
    const restored = h.parseLifeRecordBlock(block, records[i].date);
    assert.equal(restored.energyLevel, levels[i]);
    assert.equal(restored.energyState, "mental");
  }
  records.push({ date: "2024-02-06", energy: "medium" });
  records.push({ date: "2024-02-08", energyState: "sleepy" });
  const days = h.buildLifeChartDays(records, "2024-02", "2024-02-08");
  assert.deepEqual(plain(days.slice(0, 8).map((day) => day.energy)), [1, 2, 3, 4, 5, 3, null, null]);
  assert.equal(days[5].energyLabel, "旧等级：中");
  const svg = h.renderLifeTrendSvg(days.map((day) => ({ date: day.date, value: day.energy, label: day.energyLabel })), "精力趋势", labels);
  assert.equal((svg.match(/<circle /g) || []).length, 0);
  assert.equal((svg.match(/data-trend-point=/g) || []).length, 6);
  assert.doesNotMatch(svg, /time-list-life-ecg-paper|time-list-life-ecg-minor/);
  assert.match(svg, /time-list-life-ecg-trace/);
  assert.doesNotMatch(svg, /<text |<line /);
  assert.match(svg, / L[\d.]+,[\d.]+/);
  assert.doesNotMatch(svg, / C[\d.]+,[\d.]+/);
  for (const label of labels) assert.ok(svg.includes(label));
  assert.match(svg, /旧等级：中/);
  assert.equal(/NaN|Infinity/.test(svg), false);
});

test("六种精力状态完整往返且旧等级保留，按日期分类统计而非打分", () => {
  const states = ["energized", "normal", "sleepy", "physical", "mental", "scattered"];
  const labels = ["充沛", "平常", "困倦", "身体疲劳", "脑力疲劳", "涣散"];
  for (let i = 0; i < states.length; i++) {
    const block = h.buildLifeRecordBlock({ energy: "medium", energyState: states[i] }, "2024-02-01");
    assert.match(block, new RegExp("精力状态：" + labels[i]));
    const restored = h.parseLifeRecordBlock(block, "2024-02-01");
    assert.equal(restored.energy, "medium");
    assert.equal(restored.energyState, states[i]);
  }
  assert.equal(h.hasLifeRecord({ energyState: "sleepy" }), true);
  const summary = h.buildLifeSummary([
    { date: "2024-02-01", energy: "medium", energyState: "sleepy" },
    { date: "2024-02-01", energyState: "sleepy" },
    { date: "2024-02-02", energyState: "mental" },
    { date: "2024-02-03", energy: "high" },
  ], "2024-02");
  assert.equal(summary.energyStateCounts.sleepy, 1);
  assert.equal(summary.energyStateCounts.mental, 1);
  assert.equal(summary.energyStateDays, 2);
  assert.equal(summary.legacyEnergyDays, 2);
  assert.equal("averageEnergyScore" in summary, false);
});

test("具体情绪可多选，日记往返不丢失旧心情，概览按不同日期去重计数", () => {
  const all = ["joy", "satisfaction", "anticipation", "anxiety", "anger", "sadness", "disappointment", "disgust", "loneliness", "boredom"];
  const input = { mood: "high", energy: "medium", emotions: [...all, "joy"] };
  const block = h.buildLifeRecordBlock(input, "2024-02-01");
  assert.match(block, /情绪：喜悦、满足、期待、焦虑、愤怒、悲伤、失望、厌恶、孤独、无聊/);
  assert.match(block, /心情：好/);
  const restored = h.parseLifeRecordBlock(block, "2024-02-01");
  assert.deepEqual(plain(restored.emotions), all);
  assert.equal(restored.mood, "high");
  assert.equal(h.hasLifeRecord({ emotions: ["joy"] }), true);
  const records = [
    { date: "2024-02-01", mood: "high", emotions: ["joy", "anxiety", "joy"] },
    { date: "2024-02-01", emotions: ["joy"] },
    { date: "2024-02-02", emotions: ["joy", "anger"] },
    { date: "2024-02-03", mood: "low" },
    { date: "2024-03-01", emotions: ["joy"] },
  ];
  const summary = h.buildLifeSummary(records, "2024-02");
  assert.equal(summary.emotionCounts.joy, 2);
  assert.equal(summary.emotionCounts.anxiety, 1);
  assert.equal(summary.emotionCounts.anger, 1);
  assert.equal(summary.emotionDays, 2);
  assert.equal(summary.legacyMoodDays, 2);
  assert.equal("averageMoodScore" in summary, false);
});

test("折线图不跨漏记日期连线，环形图安全处理空数据与完整占比", () => {
  const svg = h.renderLifeTrendSvg([
    { date: "2024-02-01", value: 1 },
    { date: "2024-02-02", value: 2 },
    { date: "2024-02-03", value: null },
    { date: "2024-02-04", value: 3 },
  ], "心情", ["差", "普通", "好"]);
  assert.equal((svg.match(/<path d=/g) || []).length, 2);
  assert.equal((svg.match(/<circle /g) || []).length, 0);
  assert.equal((svg.match(/data-trend-point=/g) || []).length, 3);
  assert.match(svg, / L[\d.]+,[\d.]+/);
  assert.doesNotMatch(svg, / C[\d.]+,[\d.]+/);
  assert.ok(svg.includes("2024-02-04：好"));
  assert.equal(/NaN|Infinity/.test(svg), false);
  assert.equal(h.renderLifeDonutSvg([{ label: "外卖", count: 0 }], "就餐方式", "餐"), "");
  const donut = h.renderLifeDonutSvg([{ label: "自己做饭", count: 4 }, { label: "外卖", count: 0 }], "就餐方式", "餐");
  assert.equal((donut.match(/<circle /g) || []).length, 1);
  assert.ok(donut.includes("自己做饭 4餐"));
  assert.equal(/NaN|Infinity/.test(donut), false);
});

test("连续打卡和本周完成率按今天倒推，断档后连续天数归零", () => {
  const today = "2024-02-12"; // 周一
  const records = [
    { date: "2024-02-12", mood: "high" },
    { date: "2024-02-11", footBath: true },
    { date: "2024-02-10", exercised: true },
    { date: "2024-02-08", mood: "low" },
  ];
  assert.equal(h.calculateLifeStreak(records, today), 3);
  assert.deepEqual(plain(h.calculateLifeWeekRate(records, today)), { completed: 4, total: 7, percent: 57 });
  assert.equal(h.calculateLifeStreak(records.filter((record) => record.date !== today), today), 0);
  assert.deepEqual(plain(h.calculateLifeWeekRate([], today)), { completed: 0, total: 7, percent: 0 });
  assert.equal(h.calculateLifeStreak([{ date: "2024-02-29", mood: "high" }], "2024-03-01"), 0);
});

test("每日小事标题右侧仅显示编辑文件图标且仍可打开打卡文件", async () => {
  const plugin = new Plugin();
  plugin.settings = { dailyFolder: "Daily", lifeCheckinFile: "Daily/actions.md" };
  plugin.state = { lifeRecords: {} };
  plugin.lifeDrafts = new Map();
  plugin.getLifeCheckinOptions = () => ["写日记"];
  const file = { extension: "md" };
  let opened;
  plugin.app = { vault: { getAbstractFileByPath: () => file }, workspace: { getLeaf: () => ({ openFile: async (target) => { opened = target; } }) } };
  const root = new Element();
  plugin.renderLife(root);
  const title = root.find((el) => el.options.cls === "time-list-life-habits").find((el) => el.options.cls === "time-list-life-subhead");
  assert.equal(title.children[0].options.text, "每日小事");
  const button = title.find((el) => el.options.attr?.["aria-label"] === "编辑打卡文件");
  assert.ok(button);
  assert.equal(button.children.length, 1);
  assert.equal(root.find((el) => el.options.text === "编辑打卡文件"), undefined);
  assert.equal(root.find((el) => el.options.cls === "time-list-life-habit-actions"), undefined);
  await button.events.click();
  assert.equal(opened, file);
});


test("总结页十条学习记录图表互斥，时长同步，运动饮食使用真实数据，不显示完成数量", async () => {
  const plugin = new Plugin();
  const date = h.todayKey();
  plugin.settings = { dailyFolder: "Daily", summaryChartMode: "ring" };
  plugin.state = {
    tasks: Array.from({ length: 10 }, (_, index) => ({ date, title: "学习" + index, status: "completed", actualMinutes: 10 })),
    lifeRecords: { [date]: h.normalizeLifeRecord({ meals: { breakfast: { source: "home", quality: "balanced", calories: 450 } } }) },
  };
  plugin.summaryExercise = { date, records: [{ project: "走路", minutes: 20, tags: ["户外"], metrics: { steps: 2300 }, content: "私人备注" }] };
  plugin.render = () => {};
  let saved;
  plugin.savePluginData = async () => { saved = plugin.settings.summaryChartMode; };
  const render = () => { const root = new Element(); plugin.renderSummary(root); return root; };
  const collect = (el, predicate) => [ ...(predicate(el) ? [el] : []), ...el.children.flatMap((child) => collect(child, predicate)) ];
  let root = render();
  const header = root.find(el=>el.options.cls==="time-list-review-header");
  assert.equal(header.find(el=>el.options.cls==="time-list-review-reading-cat"),undefined);
  assert.equal(root.find(el=>el.options.cls==="time-list-review-cat is-study").options.attr["aria-hidden"],"true");
  const right=header.find(el=>el.options.cls==="time-list-review-header-right");
  assert.equal(right.children[0].options.cls,"time-list-review-controls");
  assert.equal(right.children[0].children[1].options.text,"/");
  assert.equal(right.children[1].options.cls,"time-list-review-weekday");
  assert.equal(collect(root, (el) => el.options.cls === "time-list-review-task").length, 10);
  assert.ok(root.find((el) => el.options.cls === "time-list-review-ring"));
  assert.equal(root.find((el) => el.options.cls === "time-list-review-track"), undefined);
  assert.match(root.find((el) => el.options.cls === "time-list-review-ring").innerHTML, /1h40m/);
  assert.equal(root.find((el) => el.options.text === "完成任务数"), undefined);
  assert.equal(root.find((el) => el.options.text === "私人备注"), undefined);
  assert.ok(root.find((el) => el.options.text === "步数 2300 步" || String(el.options.text).includes("步数 2300 步")));
  assert.ok(root.find((el) => el.options.text === "450 kcal"));
  assert.ok(root.find((el) => el.options.text === "自己做饭"));
  assert.ok(root.find((el) => el.options.text === "均衡"));
  assert.equal(root.find((el) => el.options.cls?.split(" ").includes("time-list-review-expense")).find((el) => el.options.cls === "time-list-review-total").options.text, "—");
  await root.find((el) => el.options.text === "进度条").events.click();
  assert.equal(saved, "bars");
  root = render();
  assert.equal(root.find((el) => el.options.cls === "time-list-review-ring"), undefined);
  assert.equal(collect(root, (el) => el.options.cls === "time-list-review-track").length, 10);
  assert.equal(root.find((el) => el.options.cls?.split(" ").includes("time-list-review-study")).find((el) => el.options.cls === "time-list-review-total").options.text, "1h40m");
  await root.find((el) => el.options.text === "环形图").events.click();
  assert.equal(saved, "ring");
  const expense = new Element();
  plugin.renderSummaryExpense(expense, 32.5);
  assert.equal(expense.find((el) => el.options.cls === "time-list-review-total").options.text, "¥32.50");
});

test("饮食小时与多次加餐可保存、删除、往返，隐藏热量输入但保留历史数据",async()=>{
 const date=h.todayKey(),plugin=new Plugin();
 plugin.settings={dailyFolder:"Daily"};plugin.state={lifeRecords:{[date]:h.normalizeLifeRecord({meals:{breakfast:{source:"home",calories:450.5}}})}};plugin.lifeDrafts=new Map();plugin.render=()=>{};
 plugin.syncLifeRecordToDailyNote=async(day,record)=>{plugin.state.lifeRecords[day]=h.normalizeLifeRecord(record);};
 const root=new Element();plugin.renderMealRecords(root);
 const query=label=>root.find(el=>el.options.attr?.["aria-label"]===label);
 assert.equal(query("早餐热量"),undefined);const hour=query("早餐时间");hour.events.click();const menu=query("早餐时间小时选择");assert.equal(menu.hidden,false);assert.equal(menu.children.length,16);assert.ok(query("早餐时间 07时"));assert.ok(query("早餐时间 21时"));assert.equal(query("早餐时间 06时"),undefined);await query("早餐时间 07时").events.click();assert.equal(menu.hidden,true);
 const food=query("加餐内容"),snackHour=query("加餐时间");food.value="猕猴桃";snackHour.events.click();query("加餐时间 10时").events.click();await query("添加加餐").events.click();food.value="牛奶";snackHour.events.click();query("加餐时间 16时").events.click();await query("添加加餐").events.click();
 const record=plugin.getLifeRecord(date),markdown=h.buildLifeRecordBlock(record,date);assert.match(markdown,/早餐时间：07时/);assert.match(markdown,/加餐（10时）：猕猴桃/);assert.equal(record.meals.breakfast.calories,450.5);assert.deepEqual(plain(h.parseLifeRecordBlock(markdown,date)),plain(record));assert.equal(record.snacks.length,2);
 await query("删除加餐 1").events.click();assert.deepEqual(plain(plugin.getLifeRecord(date).snacks),[{food:"牛奶",hour:"16"}]);
 assert.equal(h.hasLifeRecord({snacks:[{food:"苹果",hour:"15"}]}),true);
 plugin.calendarNoteCache=new Map();const trajectory=plugin.buildDailyTrajectory(date);assert.ok(trajectory.timed.some(e=>e.title==="早餐"&&e.time==="07:00"));assert.ok(trajectory.timed.some(e=>e.title==="加餐"&&e.time==="16:00"&&e.detail==="牛奶"));
});

test("饮食面板固定节点，选择和自动保存不重建页面，同上次一键复用食物而不复制历史热量或时间", async () => {
  const date = h.todayKey(), previous = h.shiftDateKey(date, -1);
  const plugin = new Plugin();
  plugin.settings = { dailyFolder: "Daily" };
  plugin.state = { tasks: [], lifeRecords: {
    [previous]: h.normalizeLifeRecord({ meals: { breakfast: { source: "home", quality: "balanced", food: "牛奶和鸡蛋", calories: 450 } } }),
  } };
  plugin.lifeDrafts = new Map();
  plugin.currentTab = "records";
  plugin.recordsTab = "meals";
  const root = new Element();
  let cleared = 0;
  root.contains = (candidate) => Boolean(root.find((el) => el === candidate));
  root.empty = () => { cleared += 1; root.children = []; };
  plugin.view = { contentEl: root };
  plugin.syncLifeRecordToDailyNote = async (day, record) => { plugin.state.lifeRecords[day] = h.normalizeLifeRecord(record); };
  plugin.renderMealRecords(root);
  const query = (label) => root.find((el) => el.options.attr?.["aria-label"] === label);
  const meal = query("早餐");
  const food = query("早餐内容"), hour = query("早餐时间"), quality = query("早餐感受");
  assert.ok(meal && food && hour && quality);
  assert.equal(food.disabled, true);
  assert.equal(quality.find((el) => el.tag === "button").disabled, true);
  await query("早餐同上次").events.click();
  assert.equal(cleared, 0);
  assert.equal(query("早餐"), meal);
  assert.equal(query("早餐内容"), food);
  assert.equal(query("早餐时间"), hour);
  assert.equal(food.disabled, false);
  assert.equal(food.value, "牛奶和鸡蛋");
  assert.equal(plugin.getLifeRecord(date).meals.breakfast.calories, undefined);
  food.value = "酸奶、鸡蛋";
  await food.events.change();
  const markdown = h.buildLifeRecordBlock(plugin.getLifeRecord(date), date);
  assert.match(markdown, /早餐内容：酸奶、鸡蛋/);
  assert.equal(h.parseLifeRecordBlock(markdown, date).meals.breakfast.food, "酸奶、鸡蛋");
  const review = new Element();
  plugin.renderSummaryMeals(review, plugin.getLifeRecord(date));
  assert.equal(review.find((el) => el.options.text === "酸奶、鸡蛋"), undefined);
  await meal.find((el) => el.options.attr?.["aria-label"] === "未吃").events.click();
  assert.equal(query("早餐内容"), food);
  assert.equal(food.disabled, true);
  assert.equal(plugin.getLifeRecord(date).meals.breakfast.food, undefined);
  assert.equal(plugin.getLifeRecord(date).meals.breakfast.calories, undefined);
  assert.equal(cleared, 0);
});

test("喝水和排便一键记录、自动时间、撤销和补记日期准确，历史记录可往返且不进入公开总结", async () => {
  const plugin = new Plugin(), date = h.todayKey(), past = h.shiftDateKey(date, -1);
  plugin.settings = { dailyFolder: "Daily" };
  plugin.state = { tasks: [], lifeRecords: {} };
  plugin.lifeDrafts = new Map();
  plugin.render = () => {};
  plugin.syncLifeRecordToDailyNote = async (day, record) => { plugin.state.lifeRecords[day] = h.normalizeLifeRecord(record); };
  const render = () => { const root = new Element(); plugin.renderMealRecords(root); return root; };
  let root = render();
  const click = (label) => root.find((el) => el.options.attr?.["aria-label"] === label).events.click();
  await Promise.all([click("喝水 150 mL"), click("喝水 350 mL")]);
  await click("记录一次排便");
  await click("记录一次排便");
  assert.equal(plugin.getLifeRecord(date).waterEntries.reduce((sum, item) => sum + item.ml, 0), 500);
  assert.match(plugin.getLifeRecord(date).waterEntries[0].time, /^\d\d:\d\d$/);
  assert.equal(plugin.getLifeRecord(date).bowelTimes.length, 2);
  await click("撤销上次喝水");
  await click("撤销上次排便");
  const record = plugin.getLifeRecord(date);
  assert.equal(record.waterEntries.length, 1);
  assert.equal(record.bowelTimes.length, 1);
  assert.deepEqual(plain(h.parseLifeRecordBlock(h.buildLifeRecordBlock(record, date), date)), plain(record));
  assert.equal(h.hasLifeRecord({ waterEntries: [{ ml: 200, time: "" }] }), true);
  assert.equal(h.hasLifeRecord({ bowelTimes: [""] }), true);
  const summary = new Element();
  plugin.renderSummary(summary);
  assert.equal(summary.find((el) => el.options.text === "排便"), undefined);
  assert.equal(summary.find((el) => el.options.text === "喝水"), undefined);
  plugin.mealDate = past;
  root = render();
  await click("喝水 550 mL");
  await click("记录一次排便");
  assert.equal(plugin.getLifeRecord(past).waterEntries[0].time, "");
  assert.deepEqual(plain(plugin.getLifeRecord(past).bowelTimes), [""]);
  assert.equal(plugin.getLifeRecord(date).bowelTimes.length, 1);
  assert.deepEqual(plain(h.parseLifeRecordBlock(h.buildLifeRecordBlock(plugin.getLifeRecord(past), past), past)), plain(plugin.getLifeRecord(past)));
});

test("总结区分缺失热量、明确为零、读取消费失败和无消费记录",()=>{
 const plugin=new Plugin(),root=new Element();
 plugin.renderSummaryMeals(root,h.normalizeLifeRecord({meals:{breakfast:{source:"home"},lunch:{source:"canteen",calories:0}}}));
 assert.ok(root.find(el=>el.options.text==="0 kcal"));
 assert.equal(root.find(el=>el.options.text==="—"&&el.options.attr?.title==="热量未记录"),undefined);
 assert.ok(root.find(el=>el.options.cls==="time-list-review-meal-row has-calories"));
 const missing=new Element();plugin.renderSummaryExpense(missing,null);assert.ok(missing.find(el=>el.options.text==="—"));
 const zero=new Element();plugin.renderSummaryExpense(zero,0);assert.ok(zero.find(el=>el.options.text==="¥0.00"));
 const error=new Element();plugin.renderSummaryExpense(error,null,"bad data");assert.ok(error.find(el=>el.options.text==="读取失败"));
});

test("顶部日期与导航不受任务页面影响，新建和日期选择只在任务列表前",()=>{
 const plugin=new Plugin(),root=new Element();root.empty=()=>{root.children=[];};
 plugin.view={contentEl:root};plugin.settings={};plugin.currentTab="tasks";
 plugin.state={tasks:[],activePomodoro:null,lifeRecords:{}};plugin.taskDate=h.shiftDateKey(h.todayKey(),-1);
 plugin.renderSummary=()=>{};plugin.render();
 let toolbar=root.find(el=>el.options.cls==="time-list-toolbar-card");
 assert.equal(toolbar.children.length,2);
 assert.equal(toolbar.find(el=>el.options.attr?.["aria-label"]==="新建任务"),undefined);
 assert.equal(toolbar.find(el=>el.options.cls==="time-list-date").options.text,h.todayKey());
 const section=root.find(el=>el.options.cls==="time-list-section time-list-tasks-section");
 assert.ok(section.children[0].options.cls.includes("time-list-task-date-row"));
 assert.ok(section.children[0].find(el=>el.options.attr?.["aria-label"]==="新建任务"));
 plugin.currentTab="summary";plugin.render();
 toolbar=root.find(el=>el.options.cls==="time-list-toolbar-card");assert.equal(toolbar.children.length,2);
 assert.equal(root.find(el=>el.options.attr?.["aria-label"]==="新建任务"),undefined);
});

test("睡觉与起床快捷记录跨午夜及跨月配对，旧标志仅在新记录时替换", async () => {
  const p=new Plugin();p.settings={dailyFolder:"Daily"};p.state={lifeRecords:{}};p.lifeDrafts=new Map();p.render=()=>{};
  p.syncLifeRecordToDailyNote=async(day,record)=>{p.state.lifeRecords[day]=h.parseLifeRecordBlock(h.buildLifeRecordBlock(record,day),day);};
  const evening=new Date(2026,11,31,22,20),morning=new Date(2027,0,1,6,50);
  await p.recordSleepTap("sleepTime",evening);
  assert.equal(p.getLifeRecord("2026-12-31").sleepTime,"");
  assert.equal(p.getLifeRecord("2027-01-01").sleepTime,"22:20");
  await p.recordSleepTap("wakeTime",morning);
  const record=p.getLifeRecord("2027-01-01");
  assert.equal(record.wakeTime,"06:50");assert.equal(record.lateNight,null);assert.equal(record.earlyRise,null);
  const summary=h.buildLifeSummary([{...record,date:"2027-01-01"}],"2026-12");
  assert.equal(summary.averageSleepMinutes,510);assert.equal(summary.lateSleepDays,1);
  assert.equal(h.buildLifeSummary([{...record,date:"2027-01-01"}],"2027-01").earlyWakeDays,1);
  await p.recordSleepTap("wakeTime",morning);assert.equal(p.getLifeRecord("2027-01-01").wakeTime,"");
  const afterMidnight=new Date(2027,0,2,0,25);await p.recordSleepTap("sleepTime",afterMidnight);
  assert.equal(p.getLifeRecord("2027-01-02").sleepTime,"00:25");
  await p.recordSleepTap("wakeTime",new Date(2027,0,2,8,25));
  assert.equal(h.buildLifeSummary([{...p.getLifeRecord("2027-01-02"),date:"2027-01-02"}],"2027-01").averageSleepMinutes,480);
  const old=h.normalizeLifeRecord({lateNight:true,earlyRise:false});
  p.state.lifeRecords["2027-01-03"]=old;await p.recordSleepTap("wakeTime",new Date(2027,0,3,6,40));
  assert.equal(p.getLifeRecord("2027-01-03").lateNight,true);assert.equal(p.getLifeRecord("2027-01-03").earlyRise,null);
});

test("幸福时刻独立于日记正文，可多条记录、修改和删除，保留原日记草稿与历史",async()=>{
 const {plugin,getContent,setContent}=setup("# 标题\n\n其他正文\n");
 const date=plugin.diaryDate,key=plugin.diaryDraftKey(date);
 const {editor,save}=await diaryEditor(plugin);const draft=plugin.diaryDrafts.get(key);
 editor.value="独立日记草稿";editor.events.input();
 assert.equal(await plugin.saveHappinessMoment(date,key,draft,"晒了太阳"),true);
 assert.equal(await plugin.saveHappinessMoment(date,key,draft,"吃到喜欢的早餐"),true);
 assert.deepEqual(plain(h.parseHappinessRecordBlock(getContent(),date)),[{time:"",text:"晒了太阳"},{time:"",text:"吃到喜欢的早餐"}]);
 assert.ok(draft.dirty);assert.equal(draft.text,"独立日记草稿");
 const base=JSON.stringify(draft.happiness);
 await plugin.saveHappinessMoment(date,key,draft,"晒了温暖的太阳",0,base);
 await save.events.click();
 assert.equal(h.parseDiaryRecordBlock(getContent(),date),"独立日记草稿");
 assert.deepEqual(plain(h.parseHappinessRecordBlock(getContent(),date)),[{time:"",text:"晒了温暖的太阳"},{time:"",text:"吃到喜欢的早餐"}]);
 assert.equal(await plugin.saveHappinessMoment(date,key,draft,"",1,base),false);
 await plugin.saveHappinessMoment(date,key,draft,"",1,JSON.stringify(draft.happiness));
 assert.equal(h.parseHappinessRecordBlock(getContent(),date).length,1);
 assert.ok(getContent().includes("其他正文"));
 const raw=h.replaceHappinessRecordBlock("# 日记\r\n",[{time:"10:30",text:"读书 · $&"}],date);
 assert.deepEqual(plain(h.parseHappinessRecordBlock(raw,date)),[{time:"10:30",text:"读书 · $&"}]);
 assert.equal(raw.replace(/\r\n/g,"").includes("\n"),false);
 assert.throws(()=>h.replaceHappinessRecordBlock(raw+"\r\n"+raw,[],date),/重复/);
 assert.equal(h.parseHappinessRecordBlock(h.replaceHappinessRecordBlock(raw,[],date),date).length,0);
});

test("所有输入弹窗共用的视觉窗口监听随手机键盘变化并清理监听",()=>{
 const props=new Map(),listeners=new Map(),winListeners=new Map(),classes=new Set();
 const viewport={height:850,width:393,offsetTop:0,offsetLeft:0,addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
 let focusedWith;
 const win={visualViewport:viewport,innerHeight:850,innerWidth:393,addEventListener:(name,fn)=>winListeners.set(name,fn),removeEventListener:name=>winListeners.delete(name),setTimeout:fn=>{fn();return 1;},clearTimeout(){}};
 const closeListeners=new Map();let selector="";
 const closeButton={addEventListener:(name,fn)=>closeListeners.set(name,fn),removeEventListener:name=>closeListeners.delete(name)};
 const modal={style:{setProperty:(k,v)=>props.set(k,v),removeProperty:k=>props.delete(k)},classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)},querySelector:s=>{selector=s;return closeButton;}};
 const field={classList:{contains:()=>false}},footer={classList:{contains:key=>key==="time-list-modal-actions"}};
 const doc={defaultView:win,body:{classList:{contains:key=>key==="is-mobile"}}};
 const inserted=[];
 const content={ownerDocument:doc,children:[field,footer],closest:()=>modal,createDiv:()=>({appendChild(){}}),insertBefore(child){inserted.push(child);},contains:()=>false};
 const cleanup=h.setupInputModalLayout(content,{focus:opts=>focusedWith=opts});
 assert.equal(inserted.length,1);assert.notEqual(inserted[0],footer);
 assert.match(selector,/\.modal-header-button/);assert.ok(closeListeners.has("click"));
 assert.equal(h.InputModal.prototype.canAnimate(),false);
 assert.equal(props.get("--time-list-visible-height"),"850px");
 assert.equal(props.get("--time-list-keyboard-safe-height"),"442px");
 assert.equal(focusedWith.preventScroll,true);assert.ok(classes.has("time-list-input-modal"));
 viewport.height=420;viewport.offsetTop=45;listeners.get("resize")();
 assert.equal(props.get("--time-list-visible-height"),"420px");assert.equal(props.get("--time-list-keyboard-safe-height"),"420px");assert.equal(props.get("--time-list-visible-top"),"45px");assert.equal(props.get("--time-list-visible-width"),"393px");
 viewport.height=850;viewport.offsetTop=0;listeners.get("scroll")();assert.equal(props.get("--time-list-visible-top"),"0px");
 cleanup();assert.equal(props.size,0);assert.equal(listeners.size,0);assert.equal(winListeners.size,0);assert.equal(classes.size,0);assert.equal(closeListeners.size,0);
});

test("新建任务和共用导航图标只保留一个无障碍提示",()=>{
 const root=new Element();
 const button=h.addIconButton(root,"calendar","日历",()=>{});
 assert.equal(button.options.attr["aria-label"],"日历");assert.equal(button.options.attr.title,undefined);
 const p=new Plugin();p.taskDate="";p.renderCreateRow(root);
 const create=root.find(el=>el.options.attr?.["aria-label"]==="新建任务");
 assert.ok(create);assert.equal(create.options.attr.title,undefined);
});

test("总结页经典、猫咪两种风格切换，旧陪伴设置自动回退，统计内容不变且保存失败恢复",async()=>{
 const p=new Plugin(),date=h.todayKey();p.settings={dailyFolder:"Daily",summaryChartMode:"bars"};p.state={tasks:[{date,title:"阅读",status:"completed",actualMinutes:50}],lifeRecords:{[date]:h.normalizeLifeRecord({meals:{breakfast:{source:"home",calories:300}}})}};p.summaryExercise={date,records:[{project:"步行",minutes:20}]};p.render=()=>{};let saved;p.savePluginData=async()=>{saved=p.settings.summaryVisualStyle;};
 const render=()=>{const root=new Element();p.renderSummary(root);return root;};
 const has=(root,cls)=>!!root.find(el=>el.options.cls===cls);
 let root=render();assert.equal(p.getSummaryVisualStyle(),"cats");assert.ok(has(root,"time-list-review-cat is-study"));assert.ok(has(root,"time-list-review-cat is-exercise"));assert.ok(has(root,"time-list-review-cat is-meals"));
 await p.setSummaryVisualStyle("classic");assert.equal(saved,"classic");root=render();assert.ok(!has(root,"time-list-review-cat is-study"));assert.ok(!has(root,"time-list-review-cat is-companion"));
 assert.equal(await p.setSummaryVisualStyle("companion"),false);assert.equal(saved,"classic");p.settings.summaryVisualStyle="companion";assert.equal(p.getSummaryVisualStyle(),"cats");root=render();assert.ok(has(root,"time-list-review-cat is-study"));await p.setSummaryVisualStyle("classic");root=render();
 assert.ok(root.find(el=>el.options.text==="50m"));assert.ok(root.find(el=>el.options.text==="300 kcal"));assert.equal(p.settings.summaryChartMode,"bars");
 p.savePluginData=async()=>{throw Error("disk");};assert.equal(await p.setSummaryVisualStyle("cats"),false);assert.equal(p.getSummaryVisualStyle(),"classic");
});

test("今日轨迹区分实际、补录与三餐参考时间，未标时间仍使用同一轴",()=>{
 const p=new Plugin(),date="2026-12-31",next="2027-01-01";p.settings={};
 p.state={lifeRecords:{[date]:h.normalizeLifeRecord({sleepTime:"23:00",wakeTime:"07:00",waterEntries:[{ml:150,time:"09:00"}],bowelTimes:["09:00"],meals:{breakfast:{source:"home"}}}),[next]:h.normalizeLifeRecord({sleepTime:"22:30"})}};
 p.calendarNoteCache=new Map([[date,[{id:"a",title:"阅读",status:"completed",actualMinutes:120,manualEntries:[{id:"m",minutes:120,recordedAt:date+"T21:00:00"}]},{id:"b",title:"英语",status:"completed",actualMinutes:30,pomodoros:[{id:"p",minutes:30,startedAt:date+"T10:00:00",endedAt:date+"T10:30:00"}]}]]]);
 p.exerciseSnapshots=new Map([[date,{records:[{project:"步行",minutes:40,hour:"17"}]}]]);
 p.happinessSnapshots=new Map([[date,{records:[{time:"18:00",text:"看到了晚霞"},{time:"",text:"一杯热茶"}]}]]);
 const result=p.buildDailyTrajectory(date);
 assert.deepEqual(plain(result.timed.map(e=>[e.time,e.title])),[["07:00","起床"],["08:00","早餐"],["09:00","喝水"],["09:00","排便"],["10:00","英语"],["17:00","步行"],["18:00","幸福时刻"],["21:00","阅读"],["22:30","睡觉"]]);
 assert.ok(result.timed.some(e=>e.title==="阅读"&&e.detail==="2h"));assert.ok(result.timed.some(e=>e.title==="步行"&&e.time==="17:00"&&e.estimate));assert.ok(result.timed.some(e=>e.title==="早餐"&&e.estimate));assert.ok(result.untimed.some(e=>e.detail==="一杯热茶"));assert.ok(!result.untimed.some(e=>e.title==="阅读"));
 const root=new Element();p.renderSummaryTimeline(root,date,{embedded:true});assert.ok(root.find(e=>e.options.text==="今日轨迹"));assert.ok(!root.find(e=>e.options.text==="当日记录 · 未标时间"));
 const timeline=root.find(e=>e.options.cls==="time-list-trajectory-timeline");assert.equal(timeline.children.length,8+result.untimed.length);assert.ok(root.find(e=>e.options.text==="约08:00"));assert.equal(timeline.children.filter(e=>e.options.cls==="time-list-trajectory-row is-untimed").length,result.untimed.length);
});

test("今日轨迹点击跳到同一天对应记录，跨日睡眠与旧学习日期不跳错",async()=>{
 const p=new Plugin(),today=h.todayKey(),old=h.shiftDateKey(today,-4),yesterday=h.shiftDateKey(today,-1);
 p.settings={dailyFolder:"Daily"};p.render=()=>{};const opened=[];p.findDailyNoteFile=date=>({basename:date});p.app={workspace:{getLeaf:()=>({openFile:async(file)=>opened.push(file.basename)})}};
 await p.openTrajectoryRecord({kind:"study",date:yesterday,target:"task-1"},yesterday);assert.equal(p.currentTab,"tasks");assert.equal(p.getTaskDate(),yesterday);
 await p.openTrajectoryRecord({kind:"study",date:old},old);assert.deepEqual(opened,[old]);
 await p.openTrajectoryRecord({kind:"meal",date:old,target:"lunch"},old);assert.equal(p.recordsTab,"meals");assert.equal(p.mealDate,old);
 await p.openTrajectoryRecord({kind:"exercise",date:old,target:"exercise-1"},old);assert.equal(p.recordsTab,"exercise");assert.equal(p.exerciseUI.date,old);
 await p.openTrajectoryRecord({kind:"sleep",date:yesterday},old);assert.equal(p.currentTab,"life");assert.equal(p.lifeDate,yesterday);
 await p.openTrajectoryRecord({kind:"happy",date:old},old);assert.equal(p.currentTab,"diary");assert.equal(p.diaryDate,old);
 p.state={lifeRecords:{[old]:h.normalizeLifeRecord({meals:{breakfast:{source:"home"}}})}};p.calendarNoteCache=new Map();
 const root=new Element();p.renderSummaryTimeline(root,old,{embedded:true});await root.find(e=>e.options.attr?.["aria-label"]==="查看 早餐 "+old).events.click();assert.equal(p.recordsTab,"meals");assert.equal(p.mealDate,old);
});

test("同一面板多次刷新保持手机滚动位置，切换面板不恢复旧位置", () => {
  const plugin = new Plugin(), root = new Element();
  const drawer = { scrollTop: 0, scrollHeight: 1200, clientHeight: 500, parentElement: null };
  root.parentElement = drawer; root.scrollTop = 0;
  root.empty = () => { root.children = []; root.scrollTop = 0; drawer.scrollTop = 0; };
  plugin.view = { contentEl: root };
  plugin.settings = {}; plugin.state = {}; plugin.currentTab = "life";
  plugin.renderLife = () => {}; plugin.renderTasks = () => {};
  plugin.render();
  for (const [inner, outer] of [[250, 620], [280, 710]]) {
    root.scrollTop = inner; drawer.scrollTop = outer;
    plugin.render();
    assert.equal(root.scrollTop, inner); assert.equal(drawer.scrollTop, outer);
  }
  plugin.currentTab = "tasks"; plugin.render();
  assert.equal(root.scrollTop, 0); assert.equal(drawer.scrollTop, 0);
});

test("选择小时不会在触屏强制焦点，键盘操作保留焦点但不滚动页面", () => {
  const picker = require("../features/records/record-hour-picker");
  const root = new Element(), focused = [], selected = [];
  const control = picker.create(root)(root, "午餐", "时间", value => selected.push(value));
  control.button.focus = options => focused.push(options);
  const option = root.find(el => el.options.attr?.["aria-label"] === "午餐 12时");
  option.events.click({ detail: 1 });
  assert.deepEqual(selected, ["12"]); assert.deepEqual(focused, []);
  option.events.click({ detail: 0 });
  assert.deepEqual(focused, [{ preventScroll: true }]);
});

test("手机关闭输入弹窗时立即隐藏弹窗和遮罩，不等待键盘动画",()=>{
 const classes=new Set(),outer=new Set();
 const classList=s=>({add:k=>s.add(k),contains:k=>s.has(k)});
 const container={classList:classList(outer)};
 const modal={classList:classList(classes),closest:s=>s===".modal-container"?container:null};
 const content={ownerDocument:{body:{classList:{contains:s=>s==="is-mobile"}}},closest:()=>modal};
 h.hideMobileInputModal(content);
 assert.ok(classes.has("time-list-input-modal-closing"));assert.ok(outer.has("time-list-input-modal-closing"));
});

test("日记保存与后台刷新保持原输入框、继续编辑不丢字，并能读取外部修改", async () => {
  const {plugin:p,getContent,setContent}=setup();
  const date=p.diaryDate,key=p.diaryDraftKey(date);
  await p.loadDiaryDraft(date,key);
  const root=new Element();
  root.contains=child=>Boolean(root.find(el=>el===child));
  p.view={contentEl:root};p.state={};p.reloadFileState=async()=>{};p.render=Plugin.prototype.render.bind(p);
  p.render();
  const editor=root.find(el=>el.tag==="textarea"),save=root.find(el=>el.options.text==="保存日记");
  editor.scrollTop=75;
  editor.value="第一次保存";editor.events.input();
  const process=p.app.vault.process;let started,release;
  const gate=new Promise(r=>release=r),entered=new Promise(r=>started=r);
  p.app.vault.process=async(file,update)=>{started();await gate;return process(file,update);};
  const saving=save.events.click();await entered;
  assert.equal(editor.disabled,false);
  editor.value+="，继续输入";editor.events.input();
  release();await saving;
  assert.equal(root.find(el=>el.tag==="textarea"),editor);
  assert.equal(editor.scrollTop,75);
  assert.equal(h.parseDiaryRecordBlock(getContent(),date),"第一次保存");
  assert.equal(p.diaryDrafts.get(key).dirty,true);
  p.app.vault.process=process;
  await save.events.click();
  await p.refreshToday(true);
  assert.equal(root.find(el=>el.tag==="textarea"),editor);
  assert.equal(h.parseDiaryRecordBlock(getContent(),date),"第一次保存，继续输入");
  assert.equal(p.diaryDrafts.get(key).dirty,false);
  setContent(h.replaceDiaryRecordBlock(getContent(),"外部更新",date));
  await p.refreshToday(true);
  assert.equal(root.find(el=>el.tag==="textarea"),editor);
  assert.equal(editor.value,"外部更新");
});

test("总结页番茄计时只更新时钟，不重绘页面或中断滑动", () => {
  const oldWindow=context.window;
  let tick, renders=0, text="";
  context.window={setInterval(fn){tick=fn; return 1;},clearInterval(){}};
  try {
    const plugin=new Plugin();
    plugin.expenseRunDate=h.todayKey();
    plugin.currentTab="summary";
    plugin.state={activePomodoro:{startedAt:Date.now()-65000,pausedMs:0,isPaused:false}};
    plugin.view={contentEl:{querySelector(selector){assert.equal(selector,".time-list-timer-clock");return {setText(value){text=value;}};}}};
    plugin.render=()=>{renders++;};
    plugin.startTicker();
    tick();
    assert.equal(renders,0);
    assert.match(text,/01:05|00:01:05/);
    plugin.stopTicker();
  } finally { context.window=oldWindow; }
});

test("手机总结页随内容增长，不把长卡片挤进固定视口", () => {
  const css=fs.readFileSync(path.join(__dirname,"../styles.css"),"utf8");
  assert.match(css,/\.is-mobile \.time-list-root:has\(> \.time-list-summary-section\)\s*\{\s*height: auto;\s*min-height: 100%;/);
  assert.match(css,/\.is-mobile \.time-list-summary-section,\s*\.is-mobile \.time-list-summary-section > \.time-list-daily-review\s*\{\s*flex-shrink: 0;/);
});

test("分享用总结每餐营养标签与均衡同一行，具体食物和营养查询不显示",()=>{
 const p=new Plugin(),root=new Element();
 p.renderSummaryMeals(root,h.normalizeLifeRecord({meals:{
  breakfast:{source:"home",quality:"balanced",food:"牛奶"},
  lunch:{source:"canteen",quality:"balanced",food:"西兰花、米饭"},
  dinner:{source:"out",food:"盒饭"},
 },snacks:[{food:"猕猴桃"}]}));
 const breakfast=root.find(el=>el.options.cls==="time-list-review-meal-row"&&el.find(c=>c.options.text==="早餐"));
 const lunch=root.find(el=>el.options.cls==="time-list-review-meal-row"&&el.find(c=>c.options.text==="午餐"));
 const dinner=root.find(el=>el.options.cls==="time-list-review-meal-row"&&el.find(c=>c.options.text==="晚餐"));
 const right=breakfast.find(el=>el.options.cls==="time-list-review-meal-right");
 assert.ok(right.find(el=>el.options.text==="钙"));
 assert.ok(right.find(el=>el.options.text==="均衡"));
 assert.equal(breakfast.find(el=>el.options.text==="碳水"),undefined);
 const lunchRight=lunch.find(el=>el.options.cls==="time-list-review-meal-right");
 assert.ok(lunchRight.find(el=>el.options.text==="碳水"));
 assert.ok(lunchRight.find(el=>el.options.text==="维C"));
 assert.ok(lunchRight.find(el=>el.options.text==="均衡"));
 assert.equal(dinner.find(el=>el.options.cls==="time-list-review-nutrient-chips"),undefined);
 for(const privateText of ["牛奶","西兰花、米饭","猕猴桃","主要营养来源","食物营养参考（每 100g）","编辑营养库"])
  assert.equal(root.find(el=>el.options.text===privateText),undefined);
 assert.equal(root.find(el=>el.tag==="details"||el.tag==="select"||el.tag==="input"),undefined);
 assert.equal(root.find(el=>String(el.options.text||"").includes("不代表实际摄入")),undefined);
});

test("当前月打卡天数仅显示配置文件四项，旧项目保留在历史月份",()=>{
 const p=new Plugin(),today=h.todayKey(),month=today.slice(0,7),previousMonth=h.shiftDateKey(month+"-01",-1).slice(0,7),oldDate=previousMonth+"-15";
 p.settings={dailyFolder:"Daily",lifeCheckinFile:"Daily/daily action.md",dailyCheckins:["旧配置"]};
 p.lifeCheckinSourcePath="Daily/daily action.md";
 p.fileDailyCheckins=["写日记","防晒","泡沫滚轴","午睡"];
 p.state={lifeRecords:{
  [today]:h.normalizeLifeRecord({checkins:["写日记","历史旧项目"],footBath:true,exercised:true,earlyRise:true}),
  [oldDate]:h.normalizeLifeRecord({checkins:["历史旧项目"],footBath:true,exercised:true,earlyRise:true}),
 }};
 p.lifeDrafts=new Map();p.lifeMonth=month;
 const render=()=>{const root=new Element();p.renderLifeOverview(root,today);return root;};
 const labels=root=>root.find(el=>el.options.cls==="time-list-life-bar-chart").children.filter(el=>el.options.cls?.startsWith("time-list-life-chart-bar-row")).map(el=>el.find(el=>el.options.cls==="time-list-life-chart-bar-label").options.text);
 const current=render();
 assert.deepEqual(labels(current),["写日记","防晒","泡沫滚轴","午睡"]);
 assert.ok(current.find(el=>el.options.attr?.["aria-label"]==="写日记 1 天"));
 assert.ok(current.find(el=>el.options.attr?.["aria-label"]==="防晒 0 天"));
 p.lifeMonth=previousMonth;
 assert.deepEqual(labels(render()),["写日记","防晒","泡沫滚轴","午睡","历史旧项目","运动","泡脚"]);
 assert.ok(p.getLifeRecord(today).checkins.includes("历史旧项目"));
 assert.equal(p.getLifeRecord(oldDate).footBath,true);
 assert.equal(render().find(el=>el.options.attr?.["aria-label"]==="作息统计"),undefined);
});

test("熬夜日历数字标红，不展示天数，保留表情和跨月昨晚记录",()=>{
 const p=new Plugin(), month="2026-12";
 p.settings={dailyFolder:"Daily",lifeCheckinFile:"Daily/daily action.md"};
 p.lifeCheckinSourcePath=p.settings.lifeCheckinFile;p.fileDailyCheckins=["午睡"];
 p.lifeDrafts=new Map();p.lifeMonth=month;
 p.state={lifeRecords:{
  "2026-12-01":h.normalizeLifeRecord({sleepTime:"22:54",wakeTime:"07:00",emotions:["joy"]}),
  "2026-12-02":h.normalizeLifeRecord({sleepTime:"21:55",wakeTime:"07:01"}),
  "2026-12-03":h.normalizeLifeRecord({sleepTime:"21:54",wakeTime:"06:59"}),
  "2027-01-01":h.normalizeLifeRecord({sleepTime:"22:11",wakeTime:"07:14"}),
 }};
 const root=new Element();p.renderLifeOverview(root,"2026-12-02");
 const routine=root.find(el=>el.options.attr?.["aria-label"]==="作息统计");
 assert.equal(routine,undefined);
 const day=date=>root.find(el=>el.tag==="button"&&el.options.attr?.["aria-label"]?.startsWith(date+"，"));
 const num=date=>day(date).find(el=>el.options.cls?.startsWith("time-list-life-calendar-number"));
 assert.equal(num("2026-12-01").options.cls,"time-list-life-calendar-number is-late-night");
 assert.ok(day("2026-12-01").options.cls.includes("has-emotion"));
 assert.ok(day("2026-12-01").options.attr["aria-label"].includes("熬夜"));
 assert.equal(num("2026-12-02").options.cls,"time-list-life-calendar-number");
 assert.equal(num("2026-12-31").options.cls,"time-list-life-calendar-number is-late-night");
 assert.ok(!day("2026-12-31").options.cls.includes("has-record"));
 assert.equal(day("2027-01-01"),undefined);
 assert.equal(root.find(el=>el.options.text==="早起"||el.options.text==="熬夜"),undefined);
 assert.match(fs.readFileSync(path.join(__dirname,"../styles.css"),"utf8"),/\.time-list-life-calendar-number\.is-late-night\s*\{\s*color:/);
});

test("配置文件变更后每日小事按钮与打卡统计同步重绘，不删除之前的完成记录", async ()=>{
 const p=new Plugin(), today=h.todayKey(), source="Daily/daily action.md";
 p.settings={dailyFolder:"Daily",lifeCheckinFile:source};
 p.currentTab="life";p.lifeMonth=today.slice(0,7);p.lifeDrafts=new Map();
 p.state={lifeRecords:{[today]:h.normalizeLifeRecord({checkins:["写日记"]})}};
 let text="- 写日记\n- 防晒", root;
 p.app={vault:{getAbstractFileByPath:()=>({path:source,extension:"md"}),read:async()=>text}};
 p.render=()=>{root=new Element();p.renderLife(root);};
 await p.refreshLifeCheckinOptions();
 assert.ok(root.find(el=>el.tag==="button"&&el.options.attr?.["aria-label"]==="写日记"));
 text="- 午睡\n- 泡脚";
 await p.refreshLifeCheckinOptions();
 assert.equal(root.find(el=>el.tag==="button"&&el.options.attr?.["aria-label"]==="写日记"),undefined);
 for(const label of ["午睡","泡脚"]){
  assert.ok(root.find(el=>el.tag==="button"&&el.options.attr?.["aria-label"]===label));
  assert.ok(root.find(el=>el.options.attr?.["aria-label"]===label+" 0 天"));
 }
 assert.deepEqual(plain(p.getLifeRecord(today).checkins),["写日记"]);
});

test("作息精力三色折线使用独立轴，跨午夜连续，漏记断开，未来不绘制",()=>{
 const days=h.buildLifeChartDays([
  {date:"2026-12-01",sleepTime:"23:50",wakeTime:"07:00",energyLevel:"full"},
  {date:"2026-12-02",sleepTime:"00:10",wakeTime:"07:10",energyLevel:"average"},
  {date:"2026-12-04",sleepTime:"22:00",wakeTime:"06:45",energyLevel:"good"},
  {date:"2026-12-05",sleepTime:"22:20",wakeTime:"06:55",energyLevel:"good"},
 ],"2026-12","2026-12-04");
 assert.equal(days[0].sleepDate,"2026-11-30");
 assert.equal(days[1].sleepDate,"2026-12-02");
 const svg=h.renderLifeCombinedTrendSvg(days);
 for(const key of ["sleep","wake","energy"]){
  assert.equal((svg.match(new RegExp('data-series-point="'+key+'"','g'))||[]).length,3);
  assert.equal((svg.match(new RegExp('data-series="'+key+'"','g'))||[]).length,1);
 }
 assert.match(svg,/23:50（前一晚）/);
 assert.match(svg,/00:10/);
 assert.match(svg,/左轴时间、右轴精力等级/);
 assert.doesNotMatch(svg,/2026-12-05/);
 const sleepYs=[...svg.matchAll(/data-series-point="sleep"[^>]*cy="([0-9.]+)"/g)].map(m=>Number(m[1]));
 assert.ok(Math.abs(sleepYs[0]-sleepYs[1])<5);
 assert.ok(sleepYs[1]<sleepYs[0]);
 assert.doesNotMatch(svg,/NaN|Infinity/);
});

test("作息时间轴默认07:00–24:00，实际早起或凌晨入睡才扩展",()=>{
 const days=h.buildLifeChartDays([
  {date:"2026-12-01",sleepTime:"22:54",wakeTime:"08:03",energyLevel:"good"},
  {date:"2026-12-02",sleepTime:"22:11",wakeTime:"07:14"},
 ],"2026-12","2026-12-02");
 const svg=h.renderLifeCombinedTrendSvg(days);
 const axis=src=>[...src.matchAll(/text-anchor="end"[^>]*>([^<]+)<\/text>/g)].map(m=>m[1]);
 assert.deepEqual(axis(svg),["07:00","12:00","16:00","20:00","24:00"]);
 const y=(src,key)=>Number(src.match(new RegExp('data-series-point="'+key+'"[^>]*cy="([0-9.]+)"'))[1]);
 assert.ok(y(svg,"sleep")<y(svg,"wake"));
 const extended=h.renderLifeCombinedTrendSvg(h.buildLifeChartDays([
  {date:"2026-12-01",sleepTime:"00:20",wakeTime:"06:45"},
 ],"2026-12","2026-12-01"));
 assert.deepEqual(axis(extended),["06:30","12:00","16:00","20:00","00:30"]);
 assert.ok(y(extended,"sleep")>=8 && y(extended,"wake")<=100);
 assert.match(extended,/00:20/);assert.match(extended,/06:45/);
});

test("生活打卡天数进度条按本月已过天数或历史整月天数计算",()=>{
 const p=new Plugin(),today=h.todayKey(),month=today.slice(0,7),previous=h.shiftDateKey(month+"-01",-1),previousMonth=previous.slice(0,7);
 p.settings={dailyFolder:"Daily",dailyCheckins:["写日记","午睡"]};
 p.lifeDrafts=new Map();
 p.state={lifeRecords:{[today]:h.normalizeLifeRecord({checkins:["写日记"]}),[previous]:h.normalizeLifeRecord({checkins:["写日记"]})}};
 const verify=(selected,date,denominator)=>{
  p.lifeMonth=selected;const root=new Element();p.renderLifeOverview(root,date);
  const track=root.find(el=>el.options.attr?.["aria-label"]==="写日记 1 天");
  assert.equal(track.options.attr.title,"1 / "+denominator+" 天");
  assert.equal(track.children[0].options.attr.style,"width:"+1/denominator*100+"%");
  const blank=root.find(el=>el.options.attr?.["aria-label"]==="午睡 0 天");
  assert.equal(blank.children[0].options.attr.style,"width:0%");
 };
 verify(month,today,Number(today.slice(8)));
 verify(previousMonth,previous,Number(previous.slice(8)));
});
