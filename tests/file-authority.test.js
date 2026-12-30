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
  assert.deepEqual(env.stored().settings.dailyCheckins, ["阅读", "喝水"]);
  await env.plugin.loadPluginData();
  await env.plugin.reloadFileState();
  assert.deepEqual(plain(env.plugin.settings.dailyCheckins), ["阅读", "喝水"]);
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
  assert.deepEqual(plain(env.plugin.getLifeCheckinOptions()), ["阅读", "喝水", "拉伸"]);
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
  assert.equal(records[0].title, "文件中改名");
  assert.equal(records[0].summary, "外部总结");
  assert.equal(records[0].manualEntries[0].minutes, 12);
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
