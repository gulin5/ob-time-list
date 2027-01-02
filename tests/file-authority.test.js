const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const notices = [];
const context = {
  module: { exports: {} }, console,
  window: { setTimeout, clearTimeout, setInterval, clearInterval },
  require: (name) => name !== "obsidian" ? require(name) : ({
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {},
    Notice: class { constructor(text) { notices.push(text); } },
    normalizePath: (value) => value.replace(/\\/g, "/"), setIcon: () => {},
  }),
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../main.js"), "utf8") + `
module.exports.prototype.renderRecordsForTest = function(root) { exercisePanel.renderExercisePanel(root, this); };
module.exports.helpers = { normalizeTask, parseDailyNoteTasks, replaceDailyNoteTaskBlock, buildLifeRecordBlock,
  replaceLifeRecordBlock, parseLifeRecordBlock, replaceDiaryRecordBlock, parseDiaryRecordBlock,
  parseDailyRuntime, replaceDailyRuntime, buildLifeSummary, todayKey, shiftDateKey };`, context);
const Plugin = context.module.exports;
const h = Plugin.helpers;
const plain = (value) => JSON.parse(JSON.stringify(value));
const date = h.todayKey();
const dailyPath = `Daily/${date}.md`;
const task = (overrides = {}) => h.normalizeTask({ id: "t1", uid: "t1", date, title: "读书", ...overrides });
const taskNote = (tasks, content = `# ${date}\n`) => h.replaceDailyNoteTaskBlock(content, tasks, [], date);

function setup(initial = {}, initialStored = { settings: { dailyFolder: "Daily" }, storageVersion: 2 }) {
  const files = new Map(Object.entries(initial));
  const events = new Map();
  let stored = plain(initialStored);
  const asFile = (filePath) => ({ path: filePath, basename: path.posix.basename(filePath, ".md"), extension: "md" });
  const plugin = new Plugin();
  plugin.loadData = async () => plain(stored);
  plugin.saveData = async (value) => { stored = plain(value); };
  plugin.diaryDrafts = new Map(); plugin.lifeDrafts = new Map();
  plugin.calendarLoadingDates = new Set(); plugin.calendarLoadedDates = new Set();
  plugin.render = () => {};
  plugin.app = { vault: {
    getAbstractFileByPath: (filePath) => files.has(filePath) ? asFile(filePath) : null,
    getMarkdownFiles: () => [...files.keys()].filter((name) => name.endsWith(".md")).map(asFile),
    read: async (file) => { if (!files.has(file.path)) throw new Error("file missing"); return files.get(file.path); },
    create: async (filePath, text) => { if (files.has(filePath)) throw new Error("already exists"); files.set(filePath, text); return asFile(filePath); },
    createFolder: async () => {},
    process: async (file, update) => { files.set(file.path, update(files.get(file.path))); },
    on: (name, callback) => { events.set(name, callback); return {}; },
  }, workspace: { onLayoutReady: () => {} } };
  plugin.registerView = plugin.registerEditorExtension = plugin.addSettingTab = plugin.addRibbonIcon = plugin.addCommand = plugin.registerEvent = () => {};
  return { plugin, files, events, asFile, stored: () => stored };
}

async function ready(env) { await env.plugin.loadPluginData(); await env.plugin.reloadFileState(); return env; }

test("自定义打卡项目保存设置，重启后恢复，移除不删除历史记录", async () => {
  const note = h.buildLifeRecordBlock({ checkins: ["阅读"], footBath: true }, date);
  const env = await ready(setup({ [dailyPath]: note }));
  await env.plugin.saveDailyCheckins([" 阅读 ", "阅读", "喝水", "泡脚", "", null]);
  assert.deepEqual(env.stored().settings.dailyCheckins, ["阅读", "喝水", "泡脚"]);
  await env.plugin.loadPluginData();
  await env.plugin.reloadFileState();
  assert.deepEqual(plain(env.plugin.settings.dailyCheckins), ["阅读", "喝水", "泡脚"]);
  await env.plugin.saveDailyCheckins(["喝水"]);
  assert.equal(env.files.get(dailyPath), note);
  assert.deepEqual(plain(env.plugin.getLifeRecord(date).checkins), ["阅读"]);
});

test("固定打卡文件读取列表，勾选只写日记，文件外部修改后刷新选项", async () => {
  const source = "Templates/生活打卡.md";
  const template = "---\ntitle: 不作为选项\n---\n# 每日打卡\n- [ ] 阅读\n- [x] 喝水\n1. 拉伸\n阅读\n- 泡脚\n<!-- 隐藏说明 -->\n```md\n- 代码示例\n```\n";
  const env = await ready(setup({ [source]: template, [dailyPath]: taskNote([task()]) }, {
    storageVersion: 2, settings: { dailyFolder: "Daily", lifeCheckinFile: source, dailyCheckins: ["旧选项"] },
  }));
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), ["阅读", "喝水", "拉伸", "泡脚"]);
  assert.deepEqual(plain(env.plugin.getLifeRecord(date).checkins), []);
  await env.plugin.updateLifeCheckin(date, (record) => { record.checkins = ["阅读"]; });
  assert.equal(env.files.get(source), template);
  assert.deepEqual(plain(env.plugin.getLifeRecord(date).checkins), ["阅读"]);
  env.files.set(source, "# 新选项\n- 散步\n- [ ] 喝水\n");
  env.plugin.handleVaultChange(env.asFile(source));
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), ["散步", "喝水"]);
  assert.deepEqual(plain(env.plugin.getLifeRecord(date).checkins), ["阅读"]);
  await env.plugin.loadPluginData();
  await env.plugin.reloadFileState();
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), ["散步", "喝水"]);
  env.files.delete(source);
  await env.plugin.reloadFileState();
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), []);
  assert.match(env.plugin.lifeCheckinFileError, /找不到/);
  assert.equal(env.plugin.state.tasks.length, 1);
  env.plugin.settings.lifeCheckinFile = "";
  await env.plugin.loadLifeCheckinOptions();
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), ["旧选项"]);
});

test("昨天保存中切换今天继续打卡，各自写入正确文件并保留日记正文", async () => {
  const yesterday = h.shiftDateKey(date, -1);
  const yesterdayPath = `Daily/${yesterday}.md`;
  const todayNote = taskNote([task()]);
  const yesterdayNote = `# ${yesterday}\n\n昨天的正文\n`;
  const env = await ready(setup({ [dailyPath]: todayNote, [yesterdayPath]: yesterdayNote }));
  const process = env.plugin.app.vault.process;
  let release, entered;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  env.plugin.app.vault.process = async (file, update) => {
    if (file.path === yesterdayPath) { entered(); await gate; }
    return process(file, update);
  };
  env.plugin.selectLifeDate(yesterday);
  const first = env.plugin.updateLifeCheckin(yesterday, (record) => { record.footBath = true; record.mood = "low"; });
  await started;
  env.plugin.selectLifeDate(date);
  const second = env.plugin.updateLifeCheckin(date, (record) => { record.exercised = true; record.mood = "high"; });
  release();
  await Promise.all([first, second]);
  const previous = h.parseLifeRecordBlock(env.files.get(yesterdayPath), yesterday);
  const current = h.parseLifeRecordBlock(env.files.get(dailyPath), date);
  assert.equal(previous.footBath, true);
  assert.equal(previous.mood, "low");
  assert.equal(previous.exercised, null);
  assert.equal(current.exercised, true);
  assert.equal(current.mood, "high");
  assert.equal(current.footBath, false);
  assert.ok(env.files.get(yesterdayPath).startsWith(yesterdayNote));
  assert.ok(env.files.get(dailyPath).startsWith(todayNote));
  assert.equal(env.plugin.lifeDrafts.size, 0);
});

test("补记不存在的日期会创建对应日记，写入失败草稿留在原日期", async () => {
  const oldDate = "2024-02-29";
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  env.plugin.selectLifeDate(oldDate);
  const process = env.plugin.app.vault.process;
  env.plugin.app.vault.process = async () => { throw new Error("disk unavailable"); };
  await env.plugin.updateLifeCheckin(oldDate, (record) => { record.checkins = ["阅读"]; });
  const key = env.plugin.diaryDraftKey(oldDate);
  assert.match(env.plugin.lifeDrafts.get(key).error, /disk unavailable/);
  env.plugin.selectLifeDate(date);
  assert.deepEqual(plain(env.plugin.getLifeRecord(date).checkins), []);
  env.plugin.app.vault.process = process;
  env.plugin.selectLifeDate(oldDate);
  await env.plugin.saveLifeCheckin(oldDate, key, env.plugin.lifeDrafts.get(key));
  const target = env.plugin.findDailyNoteFile(oldDate);
  assert.ok(target.path.endsWith("2024/02/2024-02-29.md"));
  assert.deepEqual(plain(h.parseLifeRecordBlock(env.files.get(target.path), oldDate).checkins), ["阅读"]);
  assert.equal(h.parseLifeRecordBlock(env.files.get(dailyPath), date), null);
});

test("启动只从文件读取业务记录，旧插件数据先独立备份，设置文件不再存业务数据", async () => {
  const stale = task({ title: "旧缓存独有任务", uid: "stale" });
  const old = { settings: { dailyFolder: "Daily", syncToDailyNote: false }, state: {
    tasks: [stale], lifeRecords: { [date]: { exercise: { minutes: 90 } } }, activePomodoro: null,
  } };
  const env = setup({ [dailyPath]: taskNote([task()]) }, old);
  const original = env.files.get(dailyPath);
  await ready(env);
  assert.deepEqual(plain(env.plugin.state.tasks.map((item) => item.title)), ["读书"]);
  assert.equal(env.files.get(dailyPath), original);
  assert.ok(env.files.get("Daily Time List 旧数据恢复备份.md").includes("旧缓存独有任务"));
  assert.equal(env.stored().state, undefined);
  assert.equal(env.stored().settings.syncToDailyNote, undefined);
  assert.equal(env.stored().storageVersion, 2);
  await env.plugin.loadPluginData();
  assert.equal([...env.files.keys()].filter((name) => name.includes("恢复备份")).length, 1);
});

test("旧数据备份失败不会清除旧数据", async () => {
  const env = setup({}, { settings: { dailyFolder: "Daily" }, state: { tasks: [task()] } });
  env.plugin.app.vault.create = async () => { throw new Error("disk full"); };
  await assert.rejects(env.plugin.loadPluginData(), /disk full/);
  assert.equal(env.stored().state.tasks.length, 1);
});

test("任务精确计时、来源和 ID 均从文件完整恢复，可见编辑和删除优先", () => {
  const original = task({ source: "habit", sourceFile: "habits.md", status: "completed", actualMinutes: 15, summary: "完成\n第二段",
    pomodoros: [{ id: "p1", startedAt: "2026-09-08T02:00:01.123Z", endedAt: "2026-09-08T02:10:03.456Z", minutes: 10 }],
    manualEntries: [{ id: "m1", minutes: 5, recordedAt: "2026-09-08T02:15:06.789Z", note: "备注 $& -->\n第二行" }],
  });
  const content = taskNote([original]);
  assert.deepEqual(plain(h.parseDailyNoteTasks(content, date)[0]), plain(original));
  const changed = content.replace("> - 读书 ✅ ⏱15m 📝完成 第二段", "> - 改名").split("\n").filter((line) => !line.startsWith(">   -")).join("\n");
  const restored = h.parseDailyNoteTasks(changed, date)[0];
  assert.equal(restored.title, "改名");
  assert.equal(restored.status, "pending");
  assert.equal(restored.actualMinutes, 0);
  assert.equal(restored.summary, "");
  assert.equal(restored.pomodoros.length, 0);
  assert.equal(restored.manualEntries.length, 0);
});

test("任务操作使用最新文件并保留同任务的外部修改以及其他块", async () => {
  const diary = h.replaceDiaryRecordBlock(`# ${date}\n`, "我的日记", date);
  const life = h.replaceLifeRecordBlock(diary, { exercise: { minutes: 30 } }, date);
  const env = await ready(setup({ [dailyPath]: taskNote([task()], life) }));
  env.files.set(dailyPath, taskNote([task({ title: "文件中改名", summary: "外部总结" }), task({ id: "t2", uid: "t2", title: "新增任务" })], life));
  assert.equal(await env.plugin.appendManualTime("t1", { minutes: 12 }), true);
  const records = h.parseDailyNoteTasks(env.files.get(dailyPath), date);
  assert.equal(records.length, 2);
  const changed=records.find(record=>record.uid==="t1");
  assert.equal(changed.title, "文件中改名");
  assert.equal(changed.summary, "外部总结");
  assert.equal(changed.manualEntries[0].minutes, 12);
  assert.equal(h.parseDiaryRecordBlock(env.files.get(dailyPath), date), "我的日记");
  assert.equal(h.parseLifeRecordBlock(env.files.get(dailyPath), date).exercise.minutes, 30);
  assert.equal(env.stored().state, undefined);
});

test("外部删除不被操作、刷新或历史统计恢复，文件读取失败清空旧视图并报错", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  env.files.set(dailyPath, `# ${date}\n`);
  assert.equal(await env.plugin.appendManualTime("t1", { minutes: 5 }), false);
  assert.equal(env.files.get(dailyPath), `# ${date}\n`);
  await env.plugin.refreshToday(true);
  assert.equal(env.plugin.state.tasks.length, 0);
  assert.equal(env.plugin.getCalendarTasksForDate(date).length, 0);
  env.files.set(dailyPath, taskNote([task()]));
  await env.plugin.reloadFileState();
  env.plugin.app.vault.read = async () => { throw new Error("permission denied"); };
  await assert.rejects(env.plugin.reloadFileState(), /permission denied/);
  assert.equal(env.plugin.state.tasks.length, 0);
  assert.equal(env.plugin.getCalendarTasksForDate(date).length, 0);
  assert.match(env.plugin.fileReadError, /permission denied/);
});

test("写入失败不改变任务状态，成功后重启仅凭文件恢复", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  const process = env.plugin.app.vault.process;
  env.plugin.app.vault.process = async () => { throw new Error("disk full"); };
  assert.equal(await env.plugin.appendManualTime("t1", { minutes: 10 }), false);
  assert.equal(env.plugin.findTask("t1").manualEntries.length, 0);
  env.plugin.app.vault.process = process;
  assert.equal(await env.plugin.appendManualTime("t1", { minutes: 10 }), true);
  assert.equal(await env.plugin.finishTask("t1", { summary: "完成" }), true);
  const restarted = await ready(setup(Object.fromEntries(env.files)));
  assert.equal(restarted.plugin.findTask("t1").actualMinutes, 10);
  assert.equal(restarted.plugin.findTask("t1").status, "completed");
  await restarted.plugin.deleteTask("t1");
  await restarted.plugin.refreshToday(true);
  assert.equal(restarted.plugin.state.tasks.length, 0);
});

test("活动番茄、暂停和停止记录写入文件，写入失败保留可重试的计时", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  assert.equal(await env.plugin.startPomodoro("t1"), true);
  const id = env.plugin.state.activePomodoro.id;
  assert.equal(h.parseDailyRuntime(env.files.get(dailyPath)).activePomodoro.id, id);
  const restarted = await ready(setup(Object.fromEntries(env.files)));
  assert.equal(restarted.plugin.state.activePomodoro.id, id);
  await restarted.plugin.pausePomodoro();
  assert.equal(h.parseDailyRuntime(restarted.files.get(dailyPath)).activePomodoro.isPaused, true);
  await restarted.plugin.resumePomodoro();
  const process = restarted.plugin.app.vault.process;
  restarted.plugin.app.vault.process = async () => { throw new Error("disk full"); };
  assert.equal(await restarted.plugin.stopPomodoro(true), false);
  assert.equal(restarted.plugin.state.activePomodoro.id, id);
  restarted.plugin.app.vault.process = process;
  assert.equal(await restarted.plugin.stopPomodoro(true), true);
  assert.equal(restarted.plugin.state.activePomodoro, null);
  assert.equal(restarted.plugin.findTask("t1").pomodoros[0].id, id);
});

test("生活打卡冲突不覆盖文件，删除打卡块后统计随之清除", async () => {
  const old = { exercise: { minutes: 20 } };
  const env = await ready(setup({ [dailyPath]: h.replaceLifeRecordBlock(`# ${date}\n`, old, date) }));
  env.files.set(dailyPath, h.replaceLifeRecordBlock(`# ${date}\n`, { exercise: { minutes: 40 } }, date));
  await assert.rejects(env.plugin.syncLifeRecordToDailyNote(date, { exercise: { minutes: 60 } }, old), /已被修改/);
  await env.plugin.reloadFileState();
  assert.equal(env.plugin.getLifeRecord(date).exercise.minutes, 40);
  env.files.set(dailyPath, `# ${date}\n`);
  await env.plugin.refreshToday(true);
  assert.equal(env.plugin.getLifeRecord(date).exercise.minutes, 0);
  assert.equal(h.buildLifeSummary(env.plugin.getLifeRecordsForMonth(date.slice(0, 7))).exerciseDays, 0);
});

test("启动订阅修改、重命名和删除事件，删除文件后所有视图同步清空", async () => {
  const env = setup({ [dailyPath]: taskNote([task()]) });
  await env.plugin.onload();
  for (const name of ["create", "modify", "rename", "delete"]) assert.ok(env.events.has(name));
  env.files.delete(dailyPath);
  env.events.get("delete")(env.asFile(dailyPath));
  await new Promise((resolve) => setTimeout(resolve, 200));
  await env.plugin.fileOperationQueue;
  assert.equal(env.plugin.state.tasks.length, 0);
  assert.equal(env.plugin.getCalendarTasksForDate(date).length, 0);
});

test("习惯仅显式导入，刷新不会恢复已删除的习惯任务", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([]), "habits.md": "- 散步\n" }, { storageVersion: 2, settings: { dailyFolder: "Daily", habitFile: "habits.md" } }));
  assert.equal(await env.plugin.importHabitTasks({ includeDismissed: true }), 1);
  const id = env.plugin.state.tasks[0].id;
  await env.plugin.deleteTask(id);
  await env.plugin.refreshToday(true);
  assert.equal(env.plugin.state.tasks.length, 0);
  assert.equal(await env.plugin.importHabitTasks({ includeDismissed: false }), 0);
  assert.equal(await env.plugin.importHabitTasks({ includeDismissed: true }), 1);
});

test("连续追加时长串行合并最新文件，不丢失任何记录", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  assert.deepEqual(await Promise.all([
    env.plugin.appendManualTime("t1", { minutes: 5 }),
    env.plugin.appendManualTime("t1", { minutes: 8 }),
  ]), [true, true]);
  assert.equal(env.plugin.findTask("t1").manualEntries.reduce((sum, item) => sum + item.minutes, 0), 13);
});

test("文件修改事件更新状态，移出日记文件夹后清除历史统计", async () => {
  const env = setup({ [dailyPath]: taskNote([task()]) });
  await env.plugin.onload();
  env.files.set(dailyPath, taskNote([task({ status: "completed", actualMinutes: 25 })]));
  env.events.get("modify")(env.asFile(dailyPath));
  await new Promise((resolve) => setTimeout(resolve, 200));
  await env.plugin.fileOperationQueue;
  assert.equal(env.plugin.findTask("t1").status, "completed");
  const moved = `Archive/${date}.md`;
  env.files.set(moved, env.files.get(dailyPath)); env.files.delete(dailyPath);
  env.events.get("rename")(env.asFile(moved), dailyPath);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await env.plugin.fileOperationQueue;
  assert.equal(env.plugin.getCalendarTasksForDate(date).length, 0);
});

test("同日重复文件和损坏元数据不被当作空任务覆盖", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  const copy = `Daily/copy/${date}.md`;
  env.files.set(copy, taskNote([task()]));
  assert.equal(await env.plugin.appendManualTime("t1", { minutes: 10 }), false);
  await assert.rejects(env.plugin.reloadFileState(), /多个日记文件/);
  env.files.delete(copy);
  const broken = `# ${date}\n\n> [!time-list-life] 任务清单 · ${date}\n> - 读书 <!-- time-list:{bad-json} -->`;
  env.files.set(dailyPath, broken);
  await assert.rejects(env.plugin.reloadFileState(), /无法解析/);
  assert.equal(env.files.get(dailyPath), broken);
});

test("文件正文的代码示例、属性和日记块不被识别或移除为任务", () => {
  const content = `---\ntags:\n- 读书\n---\n\n\`\`\`markdown\n- 读书\n\`\`\`\n\n> [!time-list-life] 日记 · ${date}\n> - 我的日记\n> <!-- time-list:{故意写的示例} -->\n`;
  assert.equal(h.parseDailyNoteTasks(content, date).length, 0);
  const next = taskNote([task()], content);
  assert.ok(next.startsWith(content.trimEnd()));
  assert.equal(h.parseDailyNoteTasks(next, date).length, 1);
});


test("总结在未打开运动面板时也读取当天运动，删除记录后不显示旧缓存", async () => {
  const model = require("../features/records/exercise-model");
  const record = { id: "walk", project: "走路", minutes: 20, content: "", details: "", tags: ["户外"] };
  const original = model.writeRecords("# 日记\n", [record]);
  const env = await ready(setup({ [dailyPath]: original }));
  assert.equal(env.plugin.exerciseUI, undefined);
  assert.equal(env.plugin.summaryExercise.date, date);
  assert.deepEqual(plain(env.plugin.summaryExercise.records), [record]);
  assert.equal(env.files.get(dailyPath), original);
  env.files.set(dailyPath, "# 日记\n");
  await env.plugin.reloadFileState();
  assert.deepEqual(plain(env.plugin.summaryExercise.records), []);
});


test("固定规则启动补记、再次运行去重、已删历史不重建，每日总结只读金额", async () => {
  const expense = require("../features/records/expense-model");
  const earlier = h.shiftDateKey(date, -1), earlierPath = "Daily/" + earlier + ".md";
  const rule = { id: "rule-a", cents: 3250, category: "餐饮", note: "测试固定", period: "daily", start: earlier, through: "", enabled: true };
  const env = await ready(setup({ [dailyPath]: "# 今日\n", [earlierPath]: "# 昨日\n" }, { storageVersion: 2, settings: { dailyFolder: "Daily", expenseRules: [rule] } }));
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.plugin.getDailyExpenseTotal(date), 32.5);
  assert.equal(env.plugin.getDailyExpenseTotal(earlier), 32.5);
  const before = env.files.get(dailyPath);
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.files.get(dailyPath), before);
  const old = expense.read(before).records[0];
  await env.plugin.mutateDailyNote(date, (markdown) => expense.changeRecord(markdown, old, old, true));
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.plugin.getDailyExpenseTotal(date), 0);
  assert.equal(expense.read(env.files.get(dailyPath)).records.length, 0);
  assert.equal(env.plugin.getDailyExpenseTotal(earlier), 32.5);
  // Externally deleting a previously processed note must not recreate it.
  env.files.delete(earlierPath);
  await env.plugin.reloadFileState();
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.files.has(earlierPath), false);
  assert.equal(env.plugin.getDailyExpenseTotal(earlier), null);
});


test("固定支出配置文档作为唯一编辑来源，旧规则迁移，修改已生效规则不改当日历史，坏表停止生成", async () => {
  const config = require("../features/records/expense-config");
  const filePath = "Daily/daily expense.md";
  const old = { id: "fixed-demo", cents: 2000, category: "餐饮", note: "早餐", period: "daily", start: date, through: "", enabled: true };
  const env = await ready(setup({ [dailyPath]: "# 原日记\n" }, { storageVersion: 2, settings: { dailyFolder: "Daily", expenseRules: [old] } }));
  assert.ok(env.files.has(filePath));
  assert.equal(config.parse(env.files.get(filePath))[0].id, old.id);
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.plugin.getDailyExpenseTotal(date), 20);
  const diary = env.files.get(dailyPath);
  env.files.set(filePath, config.template([{ ...old, cents: 3500 }]));
  await env.plugin.reloadFileState();
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.files.get(dailyPath), diary);
  env.files.set(filePath, "损坏的表格");
  await env.plugin.reloadFileState();
  assert.ok(env.plugin.expenseConfigError);
  await env.plugin.generateRecurringExpenses();
  assert.equal(env.files.get(dailyPath), diary);
  env.files.set(filePath, config.template());
  await env.plugin.reloadFileState();
  assert.equal(env.plugin.settings.expenseRules.length, 0);
  assert.equal(env.files.get(dailyPath), diary);
});

test("任务昨天和今天切换，补记只写历史日记且不伪造时间", async () => {
  const yesterday = h.shiftDateKey(date, -1);
  const yesterdayPath = `Daily/${yesterday}.md`;
  const todayNote = taskNote([task()]);
  const oldTask = task({ id: "y1", uid: "y1", date: yesterday, title: "昨天阅读" });
  const oldNote = h.replaceDailyNoteTaskBlock("# 昨天正文\n", [oldTask], [], yesterday);
  const env = await ready(setup({ [dailyPath]: todayNote, [yesterdayPath]: oldNote }));
  const p = env.plugin;
  assert.equal(p.getTaskDate(), date);
  assert.equal(p.selectTaskDate(h.shiftDateKey(date, 1)), false);
  assert.equal(p.selectTaskDate(yesterday), true);
  assert.equal(p.getTaskDate(), yesterday);
  await p.addTasks("补记学习");
  const added = p.state.tasks.find(item => item.title === "补记学习");
  assert.equal(added.date, yesterday);
  assert.equal(await p.startPomodoro(added.id), false);
  assert.equal(await p.appendManualTime(added.id, { minutes: 20 }), true);
  assert.equal(await p.finishTask(added.id, { summary: "补记" }), true);
  assert.equal(await p.appendManualTime(added.id, { minutes: 5 }), true);
  assert.equal(env.files.get(dailyPath), todayNote);
  const saved = h.parseDailyNoteTasks(env.files.get(yesterdayPath), yesterday).find(item => item.title === "补记学习");
  assert.equal(saved.actualMinutes, 25);
  assert.equal(saved.status, "completed");
  assert.equal(saved.completedAt, "");
  assert.deepEqual(plain(saved.manualEntries.map(item => item.recordedAt)), ["", ""]);
  assert.equal(p.buildCalendarTimelineEntries([saved], yesterday).length, 2);
  assert.equal(p.getTodayTasks().length, 1);
  assert.equal(p.selectTaskDate(date), true);
  assert.equal(p.getTaskDate(), date);
});

test("月历运动和消费读取历史文件，不依赖记录面板，月份合计及外部删除正确", async () => {
  const ex = require("../features/records/exercise-model");
  const exp = require("../features/records/expense-model");
  const first = "2026-11-01", second = "2026-11-02", third = "2026-11-03", previous = "2026-10-31";
  const paths = [first, second, third, previous].map(day => "Daily/" + day + ".md");
  const record = (id, project, minutes) => ({ id, project, minutes, content: "私人备注", details: "" });
  const bill = (id, cents) => ({ id, cents, category: "餐饮", note: "私人消费细节" });
  const firstNote = exp.write(ex.writeRecords(h.buildLifeRecordBlock({ exercise: { type: "旧运动", minutes: 99 } }, first), [record("x1", "普拉提", 30), record("x2", "普拉提", 15), record("x3", "走路", 10)]), { records: [bill("e1", 650), bill("e2", 1350)] });
  const secondNote = exp.write(h.buildLifeRecordBlock({ exercise: { type: "泰拳", minutes: 60 } }, second), { records: [bill("e3", 100)] });
  const previousNote = exp.write(ex.writeRecords("# 日记", [record("x4", "游泳", 90)]), { records: [bill("e4", 999)] });
  const env = await ready(setup({ [paths[0]]: firstNote, [paths[1]]: secondNote, [paths[2]]: "# 无记录", [paths[3]]: previousNote }));
  const p = env.plugin;
  assert.equal(p.exerciseUI, undefined);
  p.summaryMonth = "2026-11"; p.summaryFocusDate = first; p.calendarPanelMode = "timeline";
  assert.equal(p.getCalendarMetric(), "study");
  assert.deepEqual(plain(p.getCalendarRecordDay(first, "exercise")), { minutes: 55, projects: [{ name: "普拉提", minutes: 45 }, { name: "走路", minutes: 10 }] });
  assert.equal(p.getCalendarRecordDay(second, "exercise").minutes, 60);
  assert.equal(p.getCalendarRecordDay(first, "expenses").amount, 2000);
  assert.equal(p.getCalendarRecordDay(third, "expenses").amount, null);
  class Element {
    constructor(props = {}) { this.props = props; this.children = []; this.events = {}; }
    createEl(tag, props) { const el = new Element(props); this.children.push(el); return el; }
    createDiv(props) { return this.createEl("div", props); }
    createSpan(props) { return this.createEl("span", props); }
    addClass() {}
    addEventListener(name, fn) { this.events[name] = fn; }
    setAttribute(name, value) { (this.props.attr ||= {})[name] = value; }
    all(fn) { return [...(fn(this) ? [this] : []), ...this.children.flatMap(c => c.all(fn))]; }
  }
  const root = new Element();
  p.calendarMetric = "exercise"; p.renderCalendar(root);
  assert.ok(root.all(el => el.props.text === "1h55m").length);
  const exerciseGrid=root.all(el=>el.props.cls?.includes("time-list-record-month-grid"))[0];
  assert.equal(exerciseGrid.children.length,36); // Nov 2026 starts Sunday: 6 blanks + 30 days.
  assert.equal(exerciseGrid.children[0].props.cls,"time-list-calendar-leading-blank");
  assert.equal(exerciseGrid.children[6].props.attr["data-date"],first);
  assert.equal(exerciseGrid.children.at(-1).props.attr["data-date"],"2026-11-30");
  assert.equal(root.all(el=>el.props.attr?.["data-date"]===previous).length,0);
  assert.ok(root.all(el => el.props.text === "55m").length);
  assert.ok(root.all(el => el.props.text === "普拉提").length);
  assert.equal(root.all(el => el.props.text === "私人备注").length, 0);
  root.all(el => el.props.text === "消费")[0].events.click();
  const spent = new Element(); p.renderCalendar(spent);
  assert.equal(p.getCalendarMetric(), "expenses");
  const expenseGrid=spent.all(el=>el.props.cls?.includes("time-list-record-month-grid"))[0];
  assert.equal(expenseGrid.children.length,36);
  assert.ok(spent.all(el => el.props.text === "¥21.00").length);
  for (const amount of ["¥20.00", "¥1.00"]) {
    const money=spent.all(el=>el.props.cls==="time-list-calendar-money"&&el.props.attr.title===amount)[0];
    assert.ok(money);
    assert.equal(money.children.map(el=>el.props.text).join(""),amount);
    assert.equal(money.children[1].props.cls,"time-list-calendar-money-fraction");
  }
  assert.equal(spent.all(el => el.props.text === "私人消费细节").length, 0);
  assert.equal(spent.all(el => el.props.attr?.["aria-label"] === "切换到时间线").length, 0);
  const blank = spent.all(el => el.props.attr?.["data-date"] === third)[0];
  assert.equal(blank.children.length, 1);
  spent.all(el => el.props.text === "学习")[0].events.click();
  assert.equal(p.getCalendarMetric(), "study");
  assert.equal(p.calendarPanelMode, "timeline");
  p.calendarPanelMode="month";
  const study=new Element();p.renderSummaryCalendar(study);
  const studyGrid=study.all(el=>el.props.cls==="time-list-calendar-grid")[0];
  assert.equal(studyGrid.children.length,36);
  assert.equal(studyGrid.children[6].props.attr["aria-label"].slice(0,10),first);
  assert.equal(studyGrid.children.at(-1).props.attr["aria-label"].slice(0,10),"2026-11-30");
  env.files.delete(paths[0]); await p.reloadFileState();
  assert.equal(p.getCalendarRecordDay(first, "exercise").minutes, 0);
  assert.equal(p.getCalendarRecordDay(first, "expenses").amount, null);
});

test("直接编辑日记触发 vault 刷新，学习运动饮食消费及月历更新，删除不恢复旧缓存",async()=>{
 const ex=require("../features/records/exercise-model"),exp=require("../features/records/expense-model");
 const make=(mins,kcal,cents)=>exp.write(ex.writeRecords(taskNote([task({status:"completed",actualMinutes:mins})],h.buildLifeRecordBlock({meals:{breakfast:{source:"home",calories:kcal}}},date)),[{id:"ex",project:"步行",minutes:mins,content:"",details:""}]),{records:[{id:"exp",cents,category:"交通",note:""}]});
 const env=await ready(setup({[dailyPath]:make(20,123,600)})),p=env.plugin;
 p.exerciseUI={folder:"Daily",date,days:new Map([[date,{records:[],loaded:true,draft:{}}]])};
 env.files.set(dailyPath,make(35,0,850));p.handleVaultChange(env.asFile(dailyPath));
 await new Promise(resolve=>setTimeout(resolve,250));await p.fileOperationQueue;
 assert.equal(p.getTodayTasks()[0].actualMinutes,35);
 assert.equal(p.summaryExercise.records[0].minutes,35);
 assert.equal(p.exerciseUI.days.get(date).records[0].minutes,35);
 assert.equal(p.getLifeRecord(date).meals.breakfast.calories,0);
 assert.equal(p.getDailyExpenseTotal(date),8.5);
 assert.equal(p.getCalendarRecordDay(date,"expenses").amount,850);
 assert.equal(p.getCalendarRecordDay(date,"exercise").minutes,35);
 env.files.set(dailyPath,"# 日记");p.handleVaultChange(env.asFile(dailyPath));await new Promise(resolve=>setTimeout(resolve,250));await p.fileOperationQueue;
 assert.equal(p.getTodayTasks().length,0);assert.equal(p.summaryExercise.records.length,0);
 assert.equal(p.exerciseUI.days.get(date).records.length,0);assert.equal(p.getDailyExpenseTotal(date),null);
 assert.equal(p.getLifeRecord(date).meals.breakfast.calories,undefined);
});

test("运动饮食分析与消费分析独立切换，保留学习时间线和月份",async()=>{
 const ex=require("../features/records/exercise-model"),exp=require("../features/records/expense-model");
 const day="2026-11-03",path="Daily/"+day+".md";
 const daily=exp.write(ex.writeRecords(h.buildLifeRecordBlock({meals:{breakfast:{source:"home",quality:"balanced",food:"牛奶、鸡蛋、黑麦面包",calories:100},lunch:{source:"canteen",food:"盒饭",calories:0}},waterEntries:[{ml:200,time:""}],bowelTimes:["10:30",""],menstruating:true},day),[{id:"x",project:"步行",minutes:40,content:"不公开",details:""}]),{records:[{id:"fixed-r-2026-11-03",cents:800,category:"交通",note:"隐私备注"},{id:"manual",cents:1230,category:"餐饮",note:"另一备注"}]});
 const previous=exp.write("",{records:[{id:"prior",cents:1000,category:"交通",note:""},{id:"prior2",cents:1500,category:"购物",note:""}]});
 const env=await ready(setup({[path]:daily,["Daily/2026-10-03.md"]:previous})),p=env.plugin;
 p.summaryMonth="2026-11";p.summaryFocusDate=day;p.calendarPanelMode="timeline";
 class Element{
  constructor(props={}){this.props=props;this.children=[];this.events={};}
  createEl(tag,props){const el=new Element(props);this.children.push(el);return el;}
  createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  addClass(){}setText(text){this.props.text=text;}addEventListener(name,fn){this.events[name]=fn;}setAttribute(name,value){(this.props.attr||={})[name]=value;}
  all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 const view=()=>{const root=new Element();p.renderCalendar(root);return root;};
 const label=(root,name)=>root.all(el=>el.props.attr?.["aria-label"]===name)[0];
 const has=(root,txt)=>root.all(el=>el.props.text===txt).length>0;
 p.calendarMetric="exercise";let root=view();
 const marked=root.all(el=>el.props.cls==="time-list-calendar-bowel-icon");assert.equal(marked.length,2);assert.ok(marked.every(el=>el.props.text==="💩"));const group=root.all(el=>el.props.cls==="time-list-calendar-bowel-group")[0];assert.equal(group.props.attr.title,"排便 2 次");
 const menstrual=root.all(el=>el.props.cls?.split(" ").includes("is-menstruating"));assert.equal(menstrual.length,1);assert.equal(menstrual[0].props.attr["data-date"],day);assert.ok(menstrual[0].all(el=>el.props.cls==="time-list-calendar-bowel-icon").length);assert.equal(menstrual[0].children.at(-1),group);assert.equal(menstrual[0].children[0].props.cls,"time-list-calendar-date");
 assert.ok(label(root,"切换到分析"));label(root,"切换到分析").events.click();
 root=view();assert.ok(label(root,"切换到月历"));assert.ok(has(root,"运动概览"));assert.ok(has(root,"饮食概览"));assert.ok(!has(root,"每日运动时长"));assert.ok(!has(root,"饮食来源"));assert.ok(label(root,"均衡 100%"));assert.ok(has(root,"频次占比"));assert.ok(!has(root,"已识别 1 / 2 条食物记录，含加餐"));assert.ok(!has(root,"1 条内容未识别，不推测其中的食材。"));assert.ok(has(root,"每日饮水量"));assert.ok(!has(root,"排便统计"));
 assert.ok(has(root,"40m"));assert.equal(root.all(el=>el.props.cls==="time-list-record-analysis-ring-disc").length,1);const sportChart=root.all(el=>el.props.cls==="time-list-record-analysis-sport-chart")[0];assert.match(sportChart.innerHTML,/2026-11-03 · 40m/);assert.match(sportChart.innerHTML,/data-sport-index="2"/);assert.match(sportChart.innerHTML,/time-list-sport-selected-label" visibility="hidden"/);assert.ok(!has(root,"点击柱子查看当天时长"));assert.equal((sportChart.innerHTML.match(/data-sport-index=/g)||[]).length,1);assert.ok(has(root,"自己做饭"));assert.ok(has(root,"100 kcal"));const waterChart=root.all(el=>el.props.cls==="time-list-record-analysis-water-line")[0];assert.match(waterChart.innerHTML,/2026-11-03 · 200 mL/);assert.match(waterChart.innerHTML,/data-water-index="2"/);assert.equal((waterChart.innerHTML.match(/data-water-index=/g)||[]).length,1);assert.ok(root.all(el=>el.props.attr?.role==="progressbar"&&el.props.attr["aria-label"]==="奶类").length===1);assert.ok(!has(root,"牛奶"));assert.ok(!has(root,"鸡蛋"));assert.ok(!has(root,"黑麦面包"));assert.ok(!has(root,"不公开"));
 p.calendarMetric="expenses";root=view();assert.equal(root.all(el=>el.props.cls==="time-list-calendar-bowel-icon").length,0);assert.equal(root.all(el=>el.props.cls?.split(" ").includes("is-menstruating")).length,0);assert.ok(!has(root,"消费分类"));label(root,"切换到分析").events.click();
 root=view();assert.ok(has(root,"消费分类"));assert.ok(has(root,"每日消费趋势"));
 assert.ok(has(root,"¥20.30"));assert.ok(has(root,"同期累计消费"));assert.ok(has(root,"−¥2.00"));assert.ok(has(root,"−¥15.00"));assert.ok(has(root,"+¥12.30"));const comparison=root.all(el=>el.props.cls==="time-list-expense-cumulative-chart")[0];assert.match(comparison.innerHTML,/2026-11-03 · ¥20.30/);assert.match(comparison.innerHTML,/2026-10-03 · ¥25.00/);assert.ok(has(root,"固定 ¥8.00"));assert.ok(has(root,"其他 ¥12.30"));assert.ok(!has(root,"隐私备注"));
 const d=label(root,day+" · ¥20.30");assert.ok(d);d.events.click();assert.ok(has(root,day+" · ¥20.30 · 固定 ¥8.00"));
 p.calendarMetric="exercise";assert.ok(has(view(),"饮食概览"));assert.equal(p.calendarPanelMode,"timeline");
 label(view(),"切换到月历").events.click();assert.ok(!has(view(),"饮食概览"));
 assert.equal(p.summaryMonth,"2026-11");assert.equal(p.recordCalendarModes.expenses,"analysis");
});

test("月预算通过分析面板写入消费文档，切换月份独立，消费月历仅为已记录日期标注超额",async()=>{
 const config=require("../features/records/expense-config"),exp=require("../features/records/expense-model");
 const month="2026-11",paths=["Daily/2026-11-01.md","Daily/2026-11-02.md","Daily/daily expense.md"];
 const bill=(id,cents)=>exp.write("",{records:[{id,cents,category:"交通",note:""}]});
 const env=await ready(setup({[paths[0]]:exp.write("",{records:[{id:"a1",cents:400,category:"交通",note:"",review:"regret"},{id:"a2",cents:700,category:"购物",note:"",review:"regret"}]}),[paths[1]]:exp.write("",{records:[{id:"b1",cents:600,category:"交通",note:"",review:"worth"},{id:"b2",cents:200,category:"餐饮",note:"",review:"regret"},{id:"b3",cents:100,category:"生活",note:""}]}),[paths[2]]:config.template()})),p=env.plugin;
 assert.equal(p.getMonthlyExpenseBudget(month),null);
 await p.setMonthlyExpenseBudget(month,"300",null);
 assert.equal(p.getMonthlyExpenseBudget(month),30000);
 assert.equal(config.parseBudgets(env.files.get(paths[2]))[month],30000);
 assert.equal(p.getMonthlyExpenseBudget("2026-12"),null);
 assert.deepEqual(config.parse(env.files.get(paths[2])),[]);
 class Element{
  constructor(props={}){this.props=props;this.children=[];this.events={};}
  createEl(tag,props){const el=new Element(props);this.children.push(el);return el;}createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  addClass(){}setText(text){this.props.text=text;}addEventListener(name,fn){this.events[name]=fn;}setAttribute(name,value){(this.props.attr||={})[name]=value;}
  all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 p.summaryMonth=month;const root=new Element();p.renderRecordMonth(root,"expenses");
 const icons=root.all(el=>el.props.cls?.startsWith("time-list-calendar-budget-icon"));assert.equal(icons.length,2);
 const budgetCells=root.all(el=>el.props.cls?.includes("time-list-record-month-cell")&&el.children[0]?.children.some(child=>icons.includes(child)));
 assert.equal(budgetCells.length,2);
 for(const cell of budgetCells)assert.equal(cell.children[0].props.cls,"time-list-calendar-date time-list-calendar-date-with-icon");
 const css=fs.readFileSync(path.join(__dirname,"../styles.css"),"utf8");
 assert.match(css,/align-self:flex-end; margin-top:auto;/);assert.match(css,/is-menstruating \{ box-shadow:inset 0 0 0 1px #d990a6; \}/);
 assert.equal(icons[0].props.attr.title,"超预算 ¥1.00");assert.equal(icons[1].props.attr.title,"预算内");
 const regrets=root.all(el=>el.props.cls==="time-list-calendar-review is-regret"),worth=root.all(el=>el.props.cls==="time-list-calendar-review is-worth");assert.equal(regrets.length,2);assert.equal(worth.length,1);assert.ok(regrets[0].all(el=>el.props.text==="¥11").length);assert.ok(regrets[1].all(el=>el.props.text==="¥2").length);assert.ok(worth[0].all(el=>el.props.text==="¥6").length);regrets[0].events.click();assert.equal(p.expenseUI.date,"2026-11-01");worth[0].events.click();assert.equal(p.expenseUI.date,"2026-11-02");assert.equal(p.recordsTab,"expenses");
 assert.ok(root.all(el=>el.props.text==="每日预算 ¥10.00").length);assert.equal(root.all(el=>el.props.text==="本月预算").length,0);
 const panel=new Element();p.renderRecordAnalysis(panel,"expenses");
 const field=panel.all(el=>el.props.attr?.["aria-label"]==="本月消费预算")[0];assert.equal(field.value,"300.00");
 field.value="600";await field.events.change();assert.equal(p.getMonthlyExpenseBudget(month),60000);
 await p.setMonthlyExpenseBudget(month,"",60000);assert.equal(p.getMonthlyExpenseBudget(month),null);
});

test("新建任务在文件实际写入后确认，不阻塞等待历史日记刷新", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  const p = env.plugin; let releaseWrite, releaseReload, enteredWrite, enteredReload;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  const reloadGate = new Promise(resolve => { releaseReload = resolve; });
  const writeStarted = new Promise(resolve => { enteredWrite = resolve; });
  const reloadStarted = new Promise(resolve => { enteredReload = resolve; });
  const process = p.app.vault.process, reload = p.reloadFileState.bind(p);
  p.app.vault.process = async (file, update) => { enteredWrite(); await writeGate; return process(file, update); };
  p.reloadFileState = async () => { enteredReload(); await reloadGate; return reload(); };
  let confirmed = 0;
  const result = p.addTasks("新学习", date, () => { confirmed++; });
  await writeStarted;
  assert.equal(confirmed, 0);
  releaseWrite(); await reloadStarted;
  assert.equal(confirmed, 1);
  assert.ok(h.parseDailyNoteTasks(env.files.get(dailyPath), date).some(item => item.title === "新学习"));
  releaseReload(); assert.equal(await result, true); assert.equal(confirmed, 1);
  assert.ok(p.state.tasks.some(item => item.title === "新学习"));
});

test("新建任务校验或写入失败时不提前关闭输入弹窗", async () => {
  const env = await ready(setup({ [dailyPath]: taskNote([task()]) }));
  const p = env.plugin; let confirmed = 0;
  const onWritten = () => confirmed++;
  assert.equal(await p.addTasks("", date, onWritten), false);
  p.app.vault.process = async () => { throw new Error("disk unavailable"); };
  assert.equal(await p.addTasks("失败的任务", date, onWritten), false);
  assert.equal(confirmed, 0);
  assert.ok(!h.parseDailyNoteTasks(env.files.get(dailyPath), date).some(item => item.title === "失败的任务"));
});

test("连续保存仅重读改变的日记，同时手动刷新及外部事件仍能发现同尺寸修改", async () => {
  const yesterday = h.shiftDateKey(date,-1), oldPath = "Daily/"+yesterday+".md";
  const env = setup({ [dailyPath]: taskNote([task()]), [oldPath]: "# "+yesterday+"\n" });
  const p=env.plugin;
  const getFiles=p.app.vault.getMarkdownFiles, read=p.app.vault.read;
  const reads=[];
  p.app.vault.getMarkdownFiles=()=>getFiles().map(f=>({...f,stat:{mtime:1,size:env.files.get(f.path).length}}));
  p.app.vault.read=async f=>{reads.push(f.path);return read(f);};
  await ready(env); reads.length=0;
  assert.equal(await p.addTasks("新增学习",date),true);
  assert.ok(reads.includes(dailyPath)); assert.ok(!reads.includes(oldPath));
  reads.length=0;
  await p.refreshToday(true);
  assert.ok(!reads.includes(oldPath)); assert.ok(!reads.includes(dailyPath));
  env.files.set(oldPath, "! "+yesterday+"\n");
  p.handleVaultChange(env.asFile(oldPath));
  await new Promise(r=>setTimeout(r,200)); await p.fileOperationQueue;
  assert.ok(reads.includes(oldPath));
  reads.length=0; await p.refreshToday(false); assert.ok(reads.includes(oldPath)); assert.ok(reads.includes(dailyPath));
});

test("编辑已保存的运动后，文件写入成功即同步列表、总结与时间线，不必等待全量刷新", async () => {
  const ex = require("../features/records/exercise-model");
  const configPath = "Daily/daily exercise.md";
  const config = "## 常用运动\n- 健身\n- 日常\n\n## 健身\n- 内容：腿部\n- 字段：项目 | 计数 | 项 | 按内容\n- 字段：组数 | 计数 | 组 | 按内容\n- 字段：次数 | 计数 | 次 | 按内容\n- 字段：重量 | 数值 | kg | 按内容\n";
  const daily = {id:"walk",project:"日常",minutes:10,hour:"08",content:"",details:"",tags:["爬坡"],measurements:[{name:"爬坡 · 距离",value:4000,unit:"米"}]};
  const gym = {id:"gym",project:"健身",minutes:60,content:"",details:"",tags:["腿部"],measurements:[{name:"腿部 · 重量",value:19,unit:"kg"},{name:"腿部 · 组数",value:4,unit:"组"},{name:"腿部 · 次数",value:15,unit:"次"},{name:"腿部 · 项目",value:4,unit:"项"}]};
  const env = await ready(setup({[dailyPath]:ex.writeRecords("# 日记\n",[daily,gym]),[configPath]:config}, {storageVersion:2,settings:{dailyFolder:"Daily",exerciseConfigFile:configPath}}));
  const p = env.plugin;
  // Use the bundled UI, not a direct model-only write.
  class Element {
    constructor(tag="div",props={}) { this.tag=tag;this.props=props;this.children=[];this.events={};this.value=props.attr?.value||""; }
    createEl(tag,props) { const child=new Element(tag,props);this.children.push(child);return child; }
    createDiv(props){return this.createEl("div",props);} createSpan(props){return this.createEl("span",props);}
    setAttribute(name,value){(this.props.attr||={})[name]=value;} setText(text){this.props.text=text;}
    addEventListener(name,fn){this.events[name]=fn;} addClass(){}
    all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
  }
  const render=()=>{const root=new Element();p.renderRecordsForTest(root);return root;};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  render();await settle();
  let root=render();
  root.all(el=>el.props.text==="编辑")[1].events.click();
  root=render();
  const weight=root.all(el=>el.props.attr?.["aria-label"]==="腿部 · 重量")[0];
  weight.value="25";weight.events.input();
  const minutes=root.all(el=>el.props.attr?.["aria-label"]==="训练时长")[0];
  minutes.value="45";minutes.events.change();
  root=render();
  root.all(el=>el.props.attr?.["aria-label"]==="运动时间 09时")[0].events.click();
  const reload=p.reloadFileState.bind(p);
  let release, started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  p.reloadFileState=async (...args)=>{started();await gate;return reload(...args);};
  root.all(el=>el.tag==="form")[0].events.submit({preventDefault(){}});
  await entered;
  try {
    const written=ex.readRecords(env.files.get(dailyPath));
    assert.equal(written[1].minutes,45);
    assert.equal(written[1].measurements.find(item=>item.name==="腿部 · 重量").value,25);
    assert.equal(written[1].hour,"09");
    assert.deepEqual(written[0],daily);
    const day=p.exerciseUI.days.get(date);
    assert.equal(day.records[1].minutes,45);
    assert.equal(day.base,null);
    assert.equal(p.summaryExercise.records[1].minutes,45);
    assert.equal(p.getCalendarRecordDay(date,"exercise").minutes,55);
    assert.equal(p.buildDailyTrajectory(date).timed.find(item=>item.target==="gym").time,"09:00");
    const view=render();
    assert.ok(view.all(el=>el.props.text==="2 次 · 55 分钟").length);
    const review=new Element();p.renderSummaryExercise(review,p.getLifeRecord(date),p.summaryExercise);
    assert.ok(review.all(el=>el.props.text==="腿部 · 4 项 · 4 组 · 15 次 · 25 kg").length);
    assert.ok(view.all(el=>el.props.text==="腿部 · 4 项 · 4 组 · 15 次 · 25 kg").length);
  } finally { release();await p.fileOperationQueue;await settle(); }
  assert.equal(p.summaryExercise.records[1].minutes,45);
  assert.equal(p.exerciseUI.days.get(date).saving,false);
});

test("适用内容字段只为对应训练显示，旧指标在编辑后仍保留且总结即时更新", async()=>{
 const ex=require("../features/records/exercise-model");
 const configPath="Daily/daily exercise.md";
 const config=["## 常用运动","- 日常","## 日常","- 内容：走路、跑步、爬楼梯、爬坡","","| 名称 | 类型 | 单位 | 范围 | 显示方式 | 适用内容 |","| --- | --- | --- | --- | --- | --- |","| 距离 | 数值 | 米 | 按内容 | 名称+数值 | 走路、跑步、爬坡 |","| 楼层 | 计数 | 层 | 按内容 | 仅数值 | 爬楼梯 |","| 爬升 | 数值 | 米 | 按内容 | | 爬坡 |"].join("\n");
 const old={id:"stairs-old",project:"日常",minutes:10,content:"",details:"",tags:["爬楼梯"],measurements:[{name:"爬楼梯 · 距离",value:84,unit:"米"}]};
 const env=await ready(setup({[dailyPath]:ex.writeRecords("# 日记\n",[old]),[configPath]:config},{storageVersion:2,settings:{dailyFolder:"Daily",exerciseConfigFile:configPath}})),p=env.plugin;
 class Element{
  constructor(tag="div",props={}){this.tag=tag;this.props=props;this.children=[];this.events={};this.value=props.attr?.value||"";}
  createEl(tag,props){const child=new Element(tag,props);this.children.push(child);return child;}
  createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  setAttribute(name,value){(this.props.attr||={})[name]=value;}setText(text){this.props.text=text;}addEventListener(name,fn){this.events[name]=fn;}addClass(){}
  all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 const render=()=>{const root=new Element();p.renderRecordsForTest(root);return root;};
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 render();await settle();
 let root=render(), query=name=>root.all(el=>el.tag==="input"&&el.props.attr?.["aria-label"]===name)[0];
 root.all(el=>el.props.text==="编辑")[0].events.click();root=render();
 assert.equal(query("爬楼梯 · 距离"),undefined);assert.ok(query("爬楼梯 · 楼层"));
 query("爬楼梯 · 楼层").value="29";query("爬楼梯 · 楼层").events.input();
 root.all(el=>el.tag==="form")[0].events.submit({preventDefault(){}});await p.fileOperationQueue;await settle();
 let records=ex.readRecords(env.files.get(dailyPath));
 assert.equal(records.length,1);
 assert.deepEqual(records[0].measurements.map(m=>m.name).sort(),["爬楼梯 · 楼层","爬楼梯 · 距离"].sort());
 assert.equal(records[0].measurements.find(m=>m.name==="爬楼梯 · 距离").value,84);
 assert.equal(p.summaryExercise.records[0].measurements.find(m=>m.name==="爬楼梯 · 楼层").value,29);
 const summary=new Element();p.renderSummaryExercise(summary,p.getLifeRecord(date),p.summaryExercise);
 assert.ok(summary.all(el=>el.props.text==="爬楼梯 · 距离 84 米 · 29 层").length);
 root=render();assert.ok(root.all(el=>el.props.text==="爬楼梯 · 距离 84 米 · 29 层").length);
 root.all(el=>el.tag==="button"&&el.props.text==="日常")[0].events.click();root=render();
 // The shortcut retains the content selection, never previous measured values.
 assert.ok(query("爬楼梯 · 楼层"));assert.equal(query("爬楼梯 · 楼层").value,"");
 assert.equal(query("爬楼梯 · 距离"),undefined);
 query("爬楼梯 · 楼层").value="12";query("爬楼梯 · 楼层").events.input();
 root.all(el=>el.tag==="form")[0].events.submit({preventDefault(){}});await p.fileOperationQueue;await settle();
 records=ex.readRecords(env.files.get(dailyPath));
 assert.equal(records.length,2);
 assert.deepEqual(records[1].measurements,[{name:"爬楼梯 · 楼层",unit:"层",value:12}]);
 assert.equal(records[0].measurements.find(m=>m.name==="爬楼梯 · 距离").value,84);
 assert.equal(env.files.get(configPath),config);
});
test("营养库默认只读，不写日记；点击编辑才创建独立普通文档，已有文件永不覆盖",async()=>{
 const nutrition=require("../features/records/food-nutrition");
 const original="# 日记\n";
 const env=await ready(setup({[dailyPath]:original})),p=env.plugin;
 const configPath="Daily/daily nutrition.md";
 assert.equal(p.foodNutritionRows.length,99);
 assert.equal(env.files.has(configPath),false);
 let opened;
 p.app.workspace.getLeaf=()=>({openFile:async file=>{opened=file.path;}});
 await p.openFoodNutrition();
 assert.equal(opened,configPath);
 assert.equal(nutrition.parse(env.files.get(configPath)).length,99);
 assert.equal(env.files.get(dailyPath),original);
 const custom=nutrition.template([{name:"我的菜",state:"熟",aliases:["自定义"],numbers:[10,2,0,null,null,null,null,null,null,null,null],source:"用户资料"}]);
 env.files.set(configPath,custom);
 await p.refreshToday();
 assert.equal(p.foodNutritionRows.length,1);
 assert.equal(p.foodNutritionRows[0].name,"我的菜");
 await p.openFoodNutrition();
 assert.equal(env.files.get(configPath),custom);
 env.files.set(configPath,"损坏");
 await p.refreshToday();
 assert.ok(p.foodNutritionError);
 assert.equal(p.foodNutritionRows.length,99);
 assert.equal(env.files.get(configPath),"损坏");
 assert.equal(env.files.get(dailyPath),original);
});
test("饮食概览表情来自均衡评价，食物类别只显示占比，铅笔直接打开营养库文档",async()=>{
 const env=await ready(setup({[dailyPath]:h.buildLifeRecordBlock({meals:{breakfast:{source:"home",quality:"balanced",food:"牛肉、牛奶"}}},date)})),p=env.plugin;
 class Element {
  constructor(tag="div",props={}){this.tag=tag;this.props=props;this.children=[];this.events={};this.value=props.attr?.value||"";}
  createEl(tag,props){const el=new Element(tag,props);this.children.push(el);return el;}
  createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  setText(text){this.props.text=text;}addEventListener(name,fn){this.events[name]=fn;}setAttribute(name,value){(this.props.attr||={})[name]=value;}addClass(){}
  empty(){this.children=[];}all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 const before=env.files.get(dailyPath);p.summaryMonth=date.slice(0,7);
 const root=new Element();p.renderRecordAnalysis(root,"exercise");
 const heading=root.all(el=>el.props.cls==="time-list-food-category-heading")[0];
 assert.ok(heading);assert.equal(heading.children[0].props.text,"频次占比");
 assert.equal(heading.children[1].props.cls,"time-list-food-quality-face is-balanced");
 assert.equal(root.all(el=>el.props.cls==="time-list-food-quality-face is-balanced").length,1);
 const center=root.all(el=>el.props.cls==="time-list-record-analysis-ring-center")[0];
 assert.deepEqual(center.children.map(el=>el.props.text),["1 餐","已记录"]);
 const actions=root.all(el=>el.props.cls==="time-list-record-analysis-diet-actions")[0];
 assert.equal(actions.all(el=>el.props.cls?.includes("time-list-food-quality-face")).length,0);
 const list=root.all(el=>el.props.cls==="time-list-food-category-list")[0];
 assert.ok(list);assert.deepEqual(list.all(el=>el.props.cls==="time-list-food-category-percent").map(el=>el.props.text),["50%","50%"]);
 assert.equal(list.all(el=>el.props.text==="牛肉"||el.props.text==="牛奶").length,0);
 assert.equal(root.all(el=>el.tag==="select"||el.tag==="input"||el.tag==="details").length,0);
 const edit=root.all(el=>el.props.attr?.["aria-label"]==="编辑营养库")[0];assert.ok(edit);
 let opened;p.app.workspace.getLeaf=()=>({openFile:async file=>{opened=file.path;}});
 await edit.events.click();
 assert.equal(opened,"Daily/daily nutrition.md");
 assert.equal(env.files.get(dailyPath),before);
 assert.equal(p.getLifeRecord(date).meals.breakfast.calories,undefined);
 // Unknown food should retain its quality icon without creating an empty category section.
 const unknown=await ready(setup({[dailyPath]:h.buildLifeRecordBlock({meals:{breakfast:{source:"home",quality:"balanced",food:"盒饭"}}},date)}));
 unknown.plugin.summaryMonth=date.slice(0,7);
 const unknownRoot=new Element();unknown.plugin.renderRecordAnalysis(unknownRoot,"exercise");
 assert.equal(unknownRoot.all(el=>el.props.cls==="time-list-food-category-heading").length,0);
 const unknownActions=unknownRoot.all(el=>el.props.cls==="time-list-record-analysis-diet-actions")[0];
 assert.equal(unknownActions.all(el=>el.props.cls==="time-list-food-quality-face is-balanced").length,1);
});

test("日记保存复用未变化的营养库，手动刷新和文档修改事件重新读取",async()=>{
 const n=require("../features/records/food-nutrition");
 const configPath="Daily/daily nutrition.md";
 const entry={name:"测试食物",state:"熟",aliases:[],numbers:[10,2,0,1,null,null,null,null,null,null,null],source:"示例"};
 const env=setup({[dailyPath]:"# 日记\n",[configPath]:n.template([entry])}),p=env.plugin;
 const get=p.app.vault.getAbstractFileByPath,read=p.app.vault.read;
 let reads=0;
 p.app.vault.getAbstractFileByPath=path=>{const file=get(path);return file&&{...file,stat:{mtime:1,size:env.files.get(path).length}};};
 p.app.vault.read=async file=>{if(file.path===configPath)reads++;return read(file);};
 await ready(env);assert.equal(reads,1);
 await p.addTasks("学习");assert.equal(reads,1);
 env.files.set(configPath,n.template([{...entry,numbers:[20,...entry.numbers.slice(1)]}]));
 p.handleVaultChange(env.asFile(configPath));
 await new Promise(r=>setTimeout(r,200));await p.fileOperationQueue;
 assert.equal(reads,2);
 assert.equal(p.foodNutritionRows[0].numbers[0],20);
 env.files.set(configPath,n.template([{...entry,numbers:[30,...entry.numbers.slice(1)]}]));
 await p.refreshToday();assert.equal(reads,3);
 assert.equal(p.foodNutritionRows[0].numbers[0],30);
});

test("每日小事直接刷新配置文件，漏掉移动端修改事件仍能刷新且不重读历史", async () => {
  const source = "Daily/daily action.md";
  const note = h.buildLifeRecordBlock({ checkins: ["写日记"] }, date);
  const env = await ready(setup({ [source]: "- 写日记\n- 防晒", [dailyPath]: note }, {
    storageVersion: 2, settings: { dailyFolder: "Daily", lifeCheckinFile: source },
  }));
  const p = env.plugin;
  p.currentTab = "life";
  let renders = 0, fullReloads = 0;
  p.render = () => { renders++; };
  p.reloadFileState = async () => { fullReloads++; };
  env.files.set(source, "- 写日记\n- 泡脚\n- 运动");
  p.handleVaultChange(env.asFile(source));
  await p.lifeCheckinRefreshPromise;
  assert.deepEqual(plain(p.getLifeCheckinOptions()), ["写日记", "泡脚", "运动"]);
  assert.equal(renders, 1);
  assert.equal(fullReloads, 0);
  env.files.set(source, "- 午睡");
  await p.refreshLifeCheckinOptions(); // visible-page fallback, no vault event
  assert.deepEqual(plain(p.getLifeCheckinOptions()), ["午睡"]);
  assert.equal(renders, 2);
  await p.refreshLifeCheckinOptions();
  assert.equal(renders, 2);
  assert.equal(fullReloads, 0);
  assert.equal(env.files.get(dailyPath), note);
  assert.deepEqual(plain(p.getLifeRecord(date).checkins), ["写日记"]);
});

test("消费月历窄格金额整数与缩小的小数同一行，较大金额保留完整数值",async()=>{
 const env=await ready(setup({})),p=env.plugin;
 const day1="2026-12-01",day2="2026-12-02",day3="2026-12-03";
 p.summaryMonth="2026-12";
 p.getCalendarRecordDay=date=>date===day1?{amount:2280,worth:1280,regret:0}:date===day2?{amount:0,worth:0,regret:0}:date===day3?{amount:123456789,worth:0,regret:0}:{amount:null};
 class Element{
  constructor(props={}){this.props=props;this.children=[];this.events={};}
  createEl(tag,props){const el=new Element(props);this.children.push(el);return el;}
  createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  addClass(){}addEventListener(name,fn){this.events[name]=fn;}
  all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 const root=new Element();p.renderRecordMonth(root,"expenses");
 const amounts=["¥22.80","¥0.00","¥1234567.89","¥12.80"];
 let prev=0;
 for(const value of amounts){
  const el=root.all(el=>el.props.cls==="time-list-calendar-money"&&el.props.attr.title===value)[0];
  assert.ok(el,value);assert.equal(el.children.map(c=>c.props.text).join(""),value);
  const unit=Number(el.props.attr.style.split(":")[1]);assert.ok(unit>0);
  if(value==="¥22.80") prev=unit;
  if(value==="¥1234567.89") assert.ok(unit>prev);
 }
 const css=fs.readFileSync(path.join(__dirname,"../styles.css"),"utf8");
 assert.match(css,/\.time-list-record-month-value\.is-money[^{}]*\{[^}]*white-space:nowrap/);
 assert.match(css,/\.time-list-calendar-money-fraction\s*\{[^}]*font-size:\.72em/);
 assert.match(css,/\.time-list-calendar-money\s*\{[^}]*100cqi/);
});

test("运动月历时长完整单行适配，运动标签保持原样",async()=>{
 const env=await ready(setup({})),p=env.plugin;
 p.summaryMonth="2026-12";
 p.getCalendarRecordDay=date=>date==="2026-12-01"?{minutes:70,projects:[{name:"日常",minutes:10},{name:"健身",minutes:60}]}:date==="2026-12-02"?{minutes:720+35,projects:[{name:"游泳",minutes:755}]}:{minutes:0,projects:[]};
 class Element{
  constructor(props={}){this.props=props;this.children=[];this.events={};}
  createEl(tag,props){const el=new Element(props);this.children.push(el);return el;}
  createDiv(props){return this.createEl("div",props);}createSpan(props){return this.createEl("span",props);}
  addClass(){}addEventListener(name,fn){this.events[name]=fn;}
  all(fn){return [...(fn(this)?[this]:[]),...this.children.flatMap(c=>c.all(fn))];}
 }
 const root=new Element();p.renderRecordMonth(root,"exercise");
 const times=root.all(el=>el.props.cls==="time-list-record-month-value is-duration");
 assert.deepEqual(times.map(el=>el.props.text),["1h10m","12h35m"]);
 assert.ok(Number(times[0].props.attr.style.split(":")[1])<Number(times[1].props.attr.style.split(":")[1]));
 assert.deepEqual(root.all(el=>el.props.cls==="time-list-calendar-project-tag").map(el=>el.props.text),["日常","健身","游泳"]);
 const css=fs.readFileSync(path.join(__dirname,"../styles.css"),"utf8");
 assert.match(css,/\.time-list-record-month-value\.is-duration\s*\{[^}]*white-space:nowrap/);
 assert.match(css,/\.time-list-record-month-value\.is-duration\s*\{[^}]*100cqi/);
});

test("跨端同步漏发 vault 事件时，自动识别文档变动并只重读变化日记",async()=>{
 const ex=require("../features/records/exercise-model"), exp=require("../features/records/expense-model");
 const yesterday=h.shiftDateKey(date,-1),oldPath="Daily/"+yesterday+".md";
 const lifeConfig="Daily/daily action.md";
 const env=setup({[dailyPath]:taskNote([task()]),[oldPath]:"# 昨天",[lifeConfig]:"- 阅读"},{
   storageVersion:2,settings:{dailyFolder:"Daily",lifeCheckinFile:lifeConfig}
 }), p=env.plugin;
 const getFiles=p.app.vault.getMarkdownFiles,getFile=p.app.vault.getAbstractFileByPath,read=p.app.vault.read;
 const stamps=new Map(),reads=[];
 const stat=f=>f?{...f,stat:{mtime:stamps.get(f.path)||1,size:env.files.get(f.path).length}}:null;
 p.app.vault.getMarkdownFiles=()=>getFiles().map(stat);p.app.vault.getAbstractFileByPath=path=>stat(getFile(path));
 p.app.vault.read=async f=>{reads.push(f.path);return read(f);};
 await ready(env);reads.length=0;
 assert.equal(await p.pollSyncedDocuments(),false);assert.deepEqual(reads,[]);
 const changed=exp.write(ex.writeRecords(h.replaceLifeRecordBlock(taskNote([task({title:"同步后的任务"})]),{checkins:["阅读"],meals:{breakfast:{source:"home",food:"牛奶"}}},date),[{id:"e1",project:"健身",minutes:35,tags:[],content:"",details:""}]),{records:[{id:"b1",cents:2280,category:"餐饮",note:""}]});
 env.files.set(dailyPath,changed);stamps.set(dailyPath,2);
 env.files.set(lifeConfig,"- 拉伸");stamps.set(lifeConfig,2);
 assert.equal(await p.pollSyncedDocuments(),true);
 assert.ok(reads.includes(dailyPath));assert.ok(!reads.includes(oldPath));
 assert.equal(p.getTodayTasks()[0].title,"同步后的任务");
 assert.equal(p.getLifeRecord(date).meals.breakfast.food,"牛奶");
 assert.deepEqual(plain(p.getLifeCheckinOptions()),["拉伸"]);
 assert.equal(p.getDailyExpenseTotal(date),22.8);
 assert.equal(p.getCalendarRecordDay(date,"exercise").minutes,35);
 assert.equal(env.files.get(dailyPath),changed);
 reads.length=0;assert.equal(await p.pollSyncedDocuments(),false);assert.deepEqual(reads,[]);
 // Sync delete without an event removes stale records from every snapshot.
 env.files.delete(dailyPath);
 assert.equal(await p.pollSyncedDocuments(),true);
 assert.equal(p.getTodayTasks().length,0);
 assert.equal(p.getDailyExpenseTotal(date),null);
 assert.equal(p.getCalendarRecordDay(date,"exercise").minutes,0);
 assert.ok(!reads.includes(oldPath));
});

test("同步文件暂时不可读时不写入，后台自动重试后恢复，卸载时停止检查",async()=>{
 const env=setup({[dailyPath]:taskNote([task()])}),p=env.plugin;
 const get=p.app.vault.getMarkdownFiles,read=p.app.vault.read;
 let stamp=1,unavailable=false;
 p.app.vault.getMarkdownFiles=()=>get().map(f=>({...f,stat:{mtime:stamp,size:env.files.get(f.path).length}}));
 p.app.vault.read=async f=>{if(unavailable&&f.path===dailyPath)throw Error("sync writing");return read(f);};
 await ready(env);
 const source=taskNote([task({title:"同步完成"})]);env.files.set(dailyPath,source);stamp=2;unavailable=true;
 assert.equal(await p.pollSyncedDocuments(),false);
 assert.match(p.fileReadError,/sync writing/);assert.equal(env.files.get(dailyPath),source);
 unavailable=false;
 assert.equal(await p.pollSyncedDocuments(),true);
 assert.equal(p.getTodayTasks()[0].title,"同步完成");
 assert.equal(p.fileReadError,"");assert.equal(env.files.get(dailyPath),source);
 p.unloading=true;stamp++;
 assert.equal(await p.pollSyncedDocuments(true),false);
});

test("批量整理补充信息后插件继续读取、编辑、同步固定消费，恢复格式保留全部数据", async()=>{
  const exercise=require('../features/records/exercise-model');
  const expense=require('../features/records/expense-model');
  const friendly=require('../features/records/friendly-metadata');
  const runtime={activePomodoro:null,dismissedHabitTasks:['阅读']};
  const activity={id:'ex1',project:'健身',minutes:60,content:'跑步',details:''};
  const entry={id:'manual-expense',cents:1480,category:'餐饮',note:'午饭'};
  const skip=expense.recurringId('1',date);
  const base=h.replaceDailyRuntime(expense.write(exercise.writeRecords(taskNote([task()]),[activity]),{records:[entry],skipped:[skip]}),runtime);
  const env=await ready(setup({[dailyPath]:base}));
  const result=await env.plugin.convertFriendlyMetadata();
  assert.equal(result.changed,1);
  assert.equal(result.failed,0);
  assert.ok(friendly.equivalent(env.files.get(dailyPath),base));
  assert.equal(env.plugin.exerciseSnapshots.get(date).records[0].id,'ex1');
  assert.equal(env.plugin.getDailyExpenseTotal(date),14.8);
  assert.ok(env.plugin.state.dismissedHabitTasks[date].includes('阅读'));
  assert.equal(env.stored().settings.friendlyMetadataEnabled,true);
  await env.plugin.mutateDailyNote(date,content=>expense.changeRecord(content,{...entry,cents:1500},entry));
  const edited=env.files.get(dailyPath);
  assert.equal(friendly.ranges(edited).length,1);
  assert.equal(expense.read(edited).records[0].cents,1500);
  assert.ok(expense.read(edited).skipped.includes(skip));
  assert.equal(exercise.readRecords(edited)[0].id,'ex1');
  const restored=await env.plugin.convertFriendlyMetadata(true);
  assert.equal(restored.changed,1);
  assert.equal(env.files.get(dailyPath),friendly.unpack(edited).text);
  assert.equal(env.stored().settings.friendlyMetadataEnabled,false);
});
