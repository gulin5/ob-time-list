const { test } = require("node:test");
const assert = require("node:assert/strict");
const model = require("../features/records/exercise-model");
const { renderExercisePanel } = require("../features/records/exercise-panel");
const options = require("../features/records/exercise-options");
const { selectProject } = require("../features/records/exercise-fields");
const activity = require("../features/records/exercise-activity");
const training = (id = "one") => ({ id, project: "泰拳", minutes: 60, content: "技术练习\n拉伸 <script> $&", details: "3 组 × 10 次" });

test("旧 JSON 记录可读取，保存后转换为可读 Markdown，空内容不展示", () => {
  const record = { ...training(), project: "步行", minutes: 15, content: "", details: "" };
  const legacy = `前文\n<!-- daily-life-log:exercise:start -->\n### 运动记录\n\`\`\`json\n${JSON.stringify({ version: 1, records: [record] }, null, 2)}\n\`\`\`\n<!-- daily-life-log:exercise:end -->\n后文`;
  assert.deepEqual(model.readRecords(legacy), [record]);
  const updated = model.writeRecords(legacy, [record]);
  assert.match(updated, /- \*\*步行\*\* · 15 分钟/);
  assert.match(updated, /^> \[!time-list-exercise\] 运动记录$/m);
  assert.equal(updated.includes("```json"), false);
  assert.equal(updated.includes("训练内容："), false);
  assert.equal(updated.includes("文字备注："), false);
  assert.equal(updated.startsWith("前文\n"), true);
  assert.equal(updated.endsWith("\n后文"), true);
  assert.deepEqual(model.readRecords(updated), [record]);
});

test("训练正文转义 HTML 和 Markdown，隐藏数据不能提前结束注释，外部文字修改不覆盖", () => {
  const record = { ...training(), content: "<!-- -->\n```\n- [ ] 不是学习任务" };
  const markdown = model.writeRecords("", [record]);
  assert.deepEqual(model.readRecords(markdown), [record]);
  assert.equal(markdown.includes("&lt;\\!\\-\\- \\-\\-&gt;"), true);
  const edited = markdown.replace("· 60 分钟", "· 90 分钟");
  assert.equal(model.readRecords(edited)[0].minutes, 90);
  assert.throws(() => model.changeRecord(edited, record, record), /外部修改/);
});

test("可见正文的删除和修改优先于隐藏数据，删除同项目记录保留其余记录 ID", () => {
  const first = { ...training("first"), content: "第一练", details: "" };
  const second = { ...training("second"), minutes: 30, content: "第二练", details: "" };
  const original = model.writeRecords("", [first, second]);
  const deleted = original.replace('> - **泰拳** · 60 分钟\n>   - 文字备注：第一练\n', "");
  assert.deepEqual(model.readRecords(deleted), [second]);
  const edited = deleted.replace("文字备注：第二练", "文字备注：改为拉伸");
  assert.deepEqual(model.readRecords(edited), [{ ...second, content: "改为拉伸" }]);
  const empty = deleted.replace('> - **泰拳** · 30 分钟\n>   - 文字备注：第二练\n', "");
  assert.deepEqual(model.readRecords(empty), []);
  const next = model.changeRecord(empty, training("new"), null);
  assert.deepEqual(model.readRecords(next), [training("new")]);
});

test("运动隐藏范围只覆盖元数据，不覆盖可见记录或代码示例", () => {
  const markdown = model.writeRecords("", [training()]);
  const ranges = model.metadataRanges(markdown);
  assert.equal(ranges.length, 1);
  const visible = ranges.reduceRight((text, range) => text.slice(0, range.from) + text.slice(range.to), markdown);
  assert.match(visible, /\*\*泰拳\*\*/);
  assert.equal(visible.includes('"version"'), false);
  assert.deepEqual(model.metadataRanges('```markdown\n' + markdown + '\n```'), []);
});

test("运动区块往返保存多次训练，编辑和删除保留其他日记区块", () => {
  const prefix = "# 日记\r\n\r\n- [ ] 学习任务\r\n> 生活打卡\r\n";
  let markdown = model.changeRecord(prefix, training(), null);
  assert.equal(markdown.startsWith(prefix), true);
  assert.deepEqual(model.readRecords(markdown), [training()]);
  markdown = model.changeRecord(markdown, training("two"), null);
  assert.equal(model.readRecords(markdown).length, 2);
  const updated = { ...training(), minutes: 90 };
  markdown = model.changeRecord(markdown, updated, training());
  assert.equal(model.readRecords(markdown)[0].minutes, 90);
  assert.throws(() => model.changeRecord(markdown, training(), training()), /外部修改/);
  markdown = model.changeRecord(markdown, updated, updated, true);
  markdown = model.changeRecord(markdown, training("two"), training("two"), true);
  assert.deepEqual(model.readRecords(markdown), []);
  assert.equal(markdown.startsWith(prefix), true);
});

test("损坏、重复区块及外部删除不能被保存覆盖", () => {
  const markdown = model.writeRecords("", [training()]);
  assert.throws(() => model.writeRecords(markdown + markdown, []), /重复/);
  assert.throws(() => model.writeRecords(markdown.replace('"version":2', '"version":9'), []), /版本/);
  assert.throws(() => model.writeRecords(markdown.replace('"minutes":60', '"minutes":-1'), []), /时长/);
  assert.throws(() => model.changeRecord("", training(), training()), /删除/);
  for (const minutes of [0, -1, Infinity, NaN]) assert.throws(() => model.writeRecords("", [{ ...training(), minutes }]), /时长/);
});

test("代码示例中的运动标记保持原样，项目颜色稳定", () => {
  const example = "```markdown\n<!-- daily-life-log:exercise:start -->\n示例\n<!-- daily-life-log:exercise:end -->\n```\n";
  const markdown = model.writeRecords(example, [training()]);
  assert.equal(markdown.startsWith(example), true);
  assert.deepEqual(model.readRecords(markdown), [training()]);
  assert.equal(model.projectColor("泰拳"), model.projectColor("泰拳"));
});

class Element {
  constructor(tag = "div", options = {}) { this.tag = tag; this.options = options; this.children = []; this.events = {}; this.value = options.attr?.value || ""; }
  createEl(tag, options) { const child = new Element(tag, options); this.children.push(child); return child; }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  setAttribute() {}
  setText(text) {this.text=text;}
  addEventListener(name, handler) { this.events[name] = handler; }
  find(predicate) { return predicate(this) ? this : this.children.map((child) => child.find(predicate)).find(Boolean); }
  findVisible(predicate) {
    if (predicate(this)) return this;
    const children = this.tag === "details" && !this.open ? this.children.filter((child) => child.tag === "summary") : this.children;
    return children.map((child) => child.findVisible(predicate)).find(Boolean);
  }
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
function setup() {
  let markdown = "# 既有学习和生活内容\n";
  let fail = false;
  const plugin = {
    settings: { dailyFolder: "Daily" }, render() {},
    queueFileOperation: async (operation) => operation(),
    listDailyFolderMarkdownFiles: () => [],
    findDailyNoteFile: () => ({}),
    app: { vault: { read: async () => markdown } },
    async mutateDailyNote(date, update, create, onWritten) { if (fail) throw new Error("模拟写入失败"); markdown = update(markdown); onWritten?.(); },
  };
  return { plugin, content: () => markdown, fail: () => { fail = true; } };
}
function render(plugin) { const root = new Element(); renderExercisePanel(root, plugin); return root; }
function openSection(root, title) {
  const details = root.find((el) => el.tag === "details" && el.children.some((child) => child.tag === "summary" && child.options.text === title));
  details.open = true;
  details.events.toggle?.();
}
function chooseMinutes(root, minutes) {
  const select = root.find((el) => el.tag === "select" && el.options.attr?.["aria-label"] === "训练时长");
  select.value = String(minutes); select.events.change();
}

test("旧记录两段文字在同一备注框中显示，保存后合并并保留原文", async () => {
  const fixture = setup();
  const { plugin } = fixture;
  const record = { ...training(), content: "训练内容原文", details: "训练细节原文" };
  await plugin.mutateDailyNote("2026-12-30", (markdown) => model.writeRecords(markdown, [record]).replace("文字备注：", "训练内容："));
  render(plugin); await settle();
  render(plugin).find((el) => el.options.text === "编辑").events.click();
  const root = render(plugin);
  const remark = root.findVisible((el) => el.tag === "textarea");
  assert.equal(remark.options.attr["aria-label"], "文字备注");
  assert.equal(remark.value, "训练内容原文\n训练细节原文");
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  const saved = model.readRecords(fixture.content())[0];
  assert.equal(saved.content, "训练内容原文\n训练细节原文");
  assert.equal(saved.details, "");
  assert.match(fixture.content(), /文字备注：训练内容原文/);
});

test("配置文件模式按当前文件生成控件，旧快捷模板不会带回固定健身字段", async () => {
  const fixture = setup();
  const { plugin } = fixture;
  const config = require("../features/records/exercise-config");
  const markdown = "## 常用运动\n- 健身\n- 普拉提\n- 泰拳\n- 步行\n\n## 健身\n- 内容：胸部、背部、肩部\n- 字段：组数 | 计数 | 组 | 按内容\n- 字段：重量 | 数值 | kg | 按内容\n- 字段：热量 | 数值 | kcal | 本次\n";
  plugin.settings.exerciseConfigFile = "daily note/daily exercise.md";
  plugin.settings.exerciseTemplates = { 健身: { minutes: 45, tags: ["胸部", "旧选项"], segments: [{ name: "胸部", sets: 4 }], metrics: { calories: 99 } } };
  plugin.exerciseConfig = config.parse(markdown);
  render(plugin); await settle();
  let root = render(plugin);
  root.findVisible((el) => el.options.text === "健身").events.click();
  root = render(plugin);
  const labeled = (name) => root.findVisible((el) => el.options.attr?.["aria-label"] === name);
  assert.ok(labeled("胸部 · 组数"));
  assert.ok(labeled("胸部 · 重量"));
  assert.ok(labeled("热量"));
  assert.equal(labeled("胸部组数"), undefined);
  assert.equal(labeled("胸部动作"), undefined);
  assert.equal(labeled("本次活动热量（kcal，可选）"), undefined);
  assert.equal(root.findVisible((el) => el.options.text === "旧选项"), undefined);
  assert.equal(root.findVisible((el) => el.options.text === "训练部位 · 可多选"), undefined);
  assert.equal(labeled("胸部 · 次数"), undefined);
  assert.equal(labeled("背部 · 组数"), undefined);
  labeled("胸部 · 组数").value = "4";
  labeled("胸部 · 组数").events.input();
  labeled("胸部 · 重量").value = "20";
  labeled("胸部 · 重量").events.input();
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  const records = model.readRecords(fixture.content());
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].tags, ["胸部"]);
  assert.equal(records[0].segments, undefined);
  assert.equal(records[0].metrics, undefined);
  assert.equal(records[0].measurements.length, 2);
  root = render(plugin);
  root.findVisible((el) => el.options.text === "普拉提").events.click();
  root = render(plugin);
  assert.equal(root.findVisible((el) => el.options.text === "体态调整"), undefined);
  assert.equal(labeled("热量"), undefined);
  assert.ok(root.findVisible((el) => el.options.text === "训练内容"));
  // A failed configuration read must not regenerate the built-in controls.
  plugin.exerciseConfig = null;
  plugin.exerciseConfigError = "读取失败";
  root = render(plugin);
  assert.equal(root.find((el) => el.tag === "form"), undefined);
  assert.ok(root.find((el) => el.options.text === "编辑运动配置文件"));
});

test("日记文件事件自动更新运动面板：修改、删除正文和删除文件，不恢复缓存", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const context = {
    module: { exports: {} }, window: { setTimeout, clearTimeout },
    require: () => ({ Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {}, Notice: class {}, normalizePath: (value) => value.replace(/\\/g, "/") }),
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../main.js"), "utf8"), context);
  const plugin = new context.module.exports();
  const date = "2026-12-30";
  const file = { path: `Daily/${date}.md`, basename: date, extension: "md" };
  let exists = true;
  let markdown = model.writeRecords("# 原有日记\n", [training()]);
  const day = { records: [], draft: { project: "未保存草稿" }, loaded: true };
  plugin.settings = { dailyFolder: "Daily" };
  plugin.exerciseUI = { folder: "Daily", date, days: new Map([[date, day]]) };
  plugin.loadLifeCheckinOptions = async () => {};
  plugin.listDailyFolderMarkdownFiles = () => exists ? [file] : [];
  plugin.app = { vault: { read: async () => markdown } };
  plugin.render = () => {};
  await plugin.reloadFileState();
  assert.equal(day.records[0].minutes, 60);
  const fire = async () => { plugin.handleVaultChange(file); await new Promise((resolve) => setTimeout(resolve, 220)); };
  markdown = markdown.replace("· 60 分钟", "· 30 分钟");
  await fire();
  assert.equal(day.records[0].minutes, 30);
  assert.equal(day.draft.project, "未保存草稿");
  markdown = markdown.replace(/> - \*\*泰拳\*\*[\s\S]*?(?=<!-- daily-life-log:exercise:data)/, "");
  await fire();
  assert.equal(day.records.length, 0);
  exists = false;
  await fire();
  assert.equal(day.records.length, 0);
  assert.equal(day.loaded, true);
});

test("运动表单保存、重新读取恢复、编辑、确认删除", async () => {
  const fixture = setup();
  const plugin = fixture.plugin;
  render(plugin); await settle();
  const day = plugin.exerciseUI.days.get(plugin.exerciseUI.date);
  day.draft = { project: "普拉提", minutes: "45", content: "核心", details: "" };
  const root=render(plugin);root.find(el=>el.options.attr?.["aria-label"]==="运动时间").events.click();root.find(el=>el.options.attr?.["aria-label"]==="运动时间 18时").events.click();
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  assert.equal(day.records.length, 1);
  assert.equal(fixture.content().startsWith("# 既有学习和生活内容\n"), true);
  plugin.exerciseUI = null;
  render(plugin); await settle();
  const restored = plugin.exerciseUI.days.get(plugin.exerciseUI.date);
  assert.equal(restored.records[0].minutes, 45);
  assert.equal(restored.records[0].hour,"18");
  render(plugin).find((el) => el.options.text === "编辑").events.click();
  restored.draft.minutes = "50";
  render(plugin).find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  assert.equal(model.readRecords(fixture.content())[0].minutes, 50);
  assert.equal(model.readRecords(fixture.content())[0].hour,"18");
  render(plugin).find((el) => el.options.text === "删除").events.click();
  assert.equal(model.readRecords(fixture.content()).length, 1);
  render(plugin).find((el) => el.options.text === "确认删除").events.click();
  await settle();
  assert.deepEqual(model.readRecords(fixture.content()), []);
});

test("保存失败保留草稿，不写入文件", async () => {
  const fixture = setup();
  render(fixture.plugin); await settle();
  const day = fixture.plugin.exerciseUI.days.get(fixture.plugin.exerciseUI.date);
  day.draft = { project: "自定义运动", minutes: "30", content: "练习" };
  fixture.fail();
  render(fixture.plugin).find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  assert.equal(day.draft.minutes, "30");
  assert.match(day.error, /写入失败/);
  assert.equal(fixture.content(), "# 既有学习和生活内容\n");
});

test("默认直接记录今天，补记入口折叠；项目和时长快捷选择保留训练内容", async () => {
  const { plugin } = setup();
  render(plugin); await settle();
  let root = render(plugin);
  const dateTools = root.find((el) => el.options.cls === "time-list-life-date-nav time-list-record-date-nav");
  assert.equal(dateTools.tag, "div");
  const day = plugin.exerciseUI.days.get(plugin.exerciseUI.date);
  root.find((el) => el.options.text === "泰拳").events.click();
  root = render(plugin);
  openSection(root, "文字备注");
  root = render(plugin);
  const content = root.find((el) => el.tag === "textarea");
  content.value = "今天练了步法";
  content.events.input();
  chooseMinutes(root, 45);
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  assert.equal(day.records[0].project, "泰拳");
  assert.equal(day.records[0].minutes, 45);
  assert.equal(day.records[0].content, "今天练了步法");
  const refreshed = render(plugin);
  const picker = refreshed.find((el) => el.options.attr?.type === "date");
  picker.value = "2020-01-01";
  picker.events.change();
  render(plugin); await settle();
  const historical = render(plugin);
  assert.equal(historical.find((el) => el.options.attr?.type === "date").value, "2020-01-01");
  historical.find((el) => el.options.text === "今天").events.click();
  assert.notEqual(plugin.exerciseUI.date, "2020-01-01");
});

test("健身部位组数动作和活动数据完整往返，正文修改与删除同步", () => {
  const record = { ...training(), ...options.extras({
    tags: ["热身", "力量训练"],
    segments: [{ name: "背部", sets: "4", movement: "划船", weight: "20.5", reps: "12" }, { name: "肩部" }],
    metrics: { steps: "4500", distance: "3.5", calories: "260" },
  }) };
  const markdown = model.writeRecords("", [record]);
  assert.deepEqual(model.readRecords(markdown), [record]);
  assert.match(markdown, /训练部位：背部/);
  assert.match(markdown, /组数：4 组/);
  const changed = markdown.replace("组数：4 组", "组数：5 组").replace("本次步数：4500 步", "本次步数：5000 步");
  const next = model.readRecords(changed)[0];
  assert.equal(next.segments[0].sets, 5);
  assert.equal(next.metrics.steps, 5000);
  assert.throws(() => model.changeRecord(changed, record, record), /外部修改/);
  const removed = changed.replace('>   - 本次活动热量：260 kcal\n', "");
  assert.equal(model.readRecords(removed)[0].metrics.calories, undefined);
  const removePart = markdown.replace('>   - 训练部位：背部\n>     - 组数：4 组\n>     - 动作：划船\n>     - 重量：20.5 kg\n>     - 次数：12 次\n', "");
  assert.deepEqual(model.readRecords(removePart)[0].segments, [{ name: "肩部" }]);
});

test("新字段均可留空，零步数和零热量与未填写不同，拒绝负数及非整数步数组数", () => {
  assert.deepEqual(options.extras({ metrics: { steps: "", distance: " ", calories: "" }, segments: [] }), {});
  assert.deepEqual(options.extras({ metrics: { steps: "0", calories: "0" } }), { metrics: { steps: 0, calories: 0 } });
  for (const metrics of [{ steps: -1 }, { steps: 1.5 }, { distance: Infinity }, { calories: "abc" }]) assert.throws(() => options.extras({ metrics }));
  for (const sets of [0, -1, 1.5]) assert.throws(() => options.extras({ segments: [{ name: "背部", sets }] }));
  const simple = { ...training(), ...options.extras({}) };
  assert.deepEqual(model.readRecords(model.writeRecords("", [simple])), [simple]);
});

test("逐层展开：项目选择后显示子项，部位选择后显示组数，点击后才显示动作和备注", async () => {
  const { plugin } = setup();
  render(plugin); await settle();
  let root = render(plugin);
  const byLabel = (text) => (el) => el.options.attr?.["aria-label"] === text;
  assert.equal(root.findVisible(byLabel("训练时长")), undefined);
  assert.equal(root.findVisible((el) => el.tag === "textarea"), undefined);
  assert.equal(root.findVisible(byLabel("全天步数（步）")), undefined);
  assert.equal(root.findVisible((el) => el.options.text === "背部"), undefined);
  root.findVisible((el) => el.options.text === "健身").events.click();
  root = render(plugin);
  assert.ok(root.findVisible(byLabel("训练时长")));
  assert.ok(root.findVisible((el) => el.options.text === "背部"));
  assert.equal(root.findVisible(byLabel("背部组数")), undefined);
  assert.equal(root.findVisible(byLabel("本次活动热量（kcal，可选）")), undefined);
  root.findVisible((el) => el.options.text === "背部").events.click();
  root = render(plugin);
  assert.ok(root.findVisible(byLabel("背部组数")));
  assert.equal(root.findVisible(byLabel("肩部组数")), undefined);
  assert.equal(root.findVisible(byLabel("背部重量（kg）")), undefined);
  openSection(root, "动作 / 重量 / 次数（选填）");
  root = render(plugin);
  assert.ok(root.findVisible(byLabel("背部重量（kg）")));
  const detail = root.find((el) => el.tag === "details" && el.children.some((child) => child.options.text === "动作 / 重量 / 次数（选填）"));
  detail.open = false; detail.events.toggle();
  root = render(plugin);
  assert.equal(root.findVisible(byLabel("背部重量（kg）")), undefined);
  root.findVisible((el) => el.options.text === "步行").events.click();
  root = render(plugin);
  assert.equal(root.findVisible(byLabel("背部组数")), undefined);
  assert.equal(root.findVisible(byLabel("本次步数（步，可选）")), undefined);
  root.findVisible((el) => el.options.text === "室外散步").events.click();
  root = render(plugin);
  assert.ok(root.findVisible(byLabel("本次步数（步，可选）")));
  assert.equal(root.findVisible((el) => el.tag === "textarea"), undefined);
  openSection(root, "文字备注");
  root = render(plugin);
  assert.ok(root.findVisible((el) => el.tag === "textarea"));
});

test("只选项目和时长即可保存，自定义时长路径也可保存，不要求填写下一层", async () => {
  const fixture = setup();
  const { plugin } = fixture;
  render(plugin); await settle();
  render(plugin).findVisible((el) => el.options.text === "健身").events.click();
  let root = render(plugin);
  const select = root.find((el) => el.tag === "select");
  select.value = "custom"; select.events.change();
  root = render(plugin);
  assert.equal(root.find((el) => el.tag === "select").value, "custom");
  const custom = root.findVisible((el) => el.options.attr?.["aria-label"] === "自定义训练分钟数");
  assert.equal(custom.required, true);
  custom.value = "37"; custom.events.input();
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} });
  await settle();
  const records = model.readRecords(fixture.content());
  assert.equal(records[0].minutes, 37);
  assert.equal(records[0].segments, undefined);
  assert.equal(records[0].metrics, undefined);
});

test("全天活动与单次运动独立保存，分别修改和删除互不覆盖，正文变化优先", () => {
  const exercise = { ...training(), metrics: { steps: 1200, calories: 80 } };
  let markdown = model.writeRecords("# 原有内容\r\n", [exercise]);
  markdown = activity.write(markdown, { steps: 8000, calories: 500 }, {});
  assert.deepEqual(activity.read(markdown), { steps: 8000, calories: 500 });
  assert.deepEqual(model.readRecords(markdown), [exercise]);
  const changed = markdown.replace("全天步数：8000 步", "全天步数：9000 步");
  assert.equal(activity.read(changed).steps, 9000);
  assert.throws(() => activity.write(changed, { steps: 7000 }, { steps: 8000, calories: 500 }), /外部修改/);
  markdown = model.changeRecord(changed, exercise, exercise, true);
  assert.deepEqual(model.readRecords(markdown), []);
  assert.equal(activity.read(markdown).steps, 9000);
  markdown = activity.write(markdown, {}, { steps: 9000, calories: 500 });
  assert.deepEqual(activity.read(markdown), {});
  assert.equal(markdown.startsWith("# 原有内容\r\n"), true);
});

test("全天活动表单可独立保存、外部修改后保留草稿并可重新核对", async () => {
  const fixture = setup();
  const { plugin } = fixture;
  render(plugin); await settle();
  const day = plugin.exerciseUI.days.get(plugin.exerciseUI.date);
  const root = new Element();
  activity.render(root, plugin, day, plugin.exerciseUI.date);
  const input = root.find((el) => el.options.attr?.['aria-label'] === "全天步数（步）");
  input.value = "8000"; input.events.input();
  const form = root.find((el) => el.tag === "form" && el.children.some((child) => child.options.text === "保存全天数据"));
  await form.events.submit({ preventDefault() {} });
  assert.equal(activity.read(fixture.content()).steps, 8000);
  assert.equal(model.readRecords(fixture.content()).length, 0);
  day.activityDraft = { steps: 8500 }; day.activityDirty = true;
  activity.sync(day, { steps: 9000 });
  assert.equal(day.activityDraft.steps, 8500);
  const legacyRoot = new Element();
  activity.render(legacyRoot, plugin, day, plugin.exerciseUI.date);
  legacyRoot.find((el) => el.options.text === "还原为日记数据").events.click();
  assert.equal(day.activityDraft.steps, 9000);
  assert.equal(day.activityBase.steps, 9000);
});

test("切换项目隔离选项及实际数据，模板只复用时长、部位、组数与训练选项", () => {
  const fitness = { project: "健身", minutes: 60, tags: ["力量训练"], segments: [{ name: "背部", sets: 4, weight: 20, reps: 12, movement: "划船" }], metrics: { calories: 300, steps: 4500, distance: 3 } };
  const template = options.template(fitness);
  assert.deepEqual(template, { minutes: 60, tags: ["力量训练"], segments: [{ name: "背部", sets: 4 }] });
  const day = { draft: fitness };
  selectProject(day, "步行");
  assert.equal(day.draft.metrics, undefined);
  assert.equal(day.draft.segments, undefined);
  day.draft.metrics = { steps: "1200" };
  selectProject(day, "健身");
  assert.equal(day.draft.metrics.calories, 300);
  selectProject(day, "步行");
  assert.equal(day.draft.metrics.steps, "1200");
  const fresh = { draft: {} };
  selectProject(fresh, "健身", { 健身: template });
  assert.equal(fresh.draft.metrics, undefined);
  assert.equal(fresh.draft.segments[0].weight, undefined);
  assert.equal(fresh.draft.segments[0].sets, 4);
});

test("健身点选部位和组数、步行点选方式并填写步数，可保存编辑与重新加载", async () => {
  const fixture = setup();
  const plugin = fixture.plugin;
  let savedTemplates;
  plugin.savePluginData = async () => { savedTemplates = JSON.parse(JSON.stringify(plugin.settings.exerciseTemplates)); };
  render(plugin); await settle();
  const day = plugin.exerciseUI.days.get(plugin.exerciseUI.date);
  render(plugin).find((el) => el.options.text === "健身").events.click();
  render(plugin).find((el) => el.options.text === "背部").events.click();
  render(plugin).find((el) => el.options.text === "4组").events.click();
  render(plugin).find((el) => el.options.text === "肩部").events.click();
  render(plugin).find((el) => el.options.text === "热身").events.click();
  const root = render(plugin);
  chooseMinutes(root, 60);
  const calories = root.find((el) => el.options.attr?.['aria-label'] === "本次活动热量（kcal，可选）");
  calories.value = "200"; calories.events.input();
  root.find((el) => el.tag === "form").events.submit({ preventDefault() {} }); await settle();
  assert.deepEqual(day.records[0].segments, [{ name: "背部", sets: 4 }, { name: "肩部" }]);
  assert.equal(day.records[0].metrics.calories, 200);
  assert.equal(savedTemplates.健身.metrics, undefined);
  render(plugin).find((el) => el.options.text === "编辑").events.click();
  openSection(render(plugin), "动作 / 重量 / 次数（选填）");
  const weight = render(plugin).find((el) => el.options.attr?.['aria-label'] === "背部重量（kg）");
  weight.value = "15"; weight.events.input();
  render(plugin).find((el) => el.tag === "form").events.submit({ preventDefault() {} }); await settle();
  assert.equal(day.records[0].segments[0].weight, 15);
  render(plugin).find((el) => el.options.text === "步行").events.click();
  render(plugin).find((el) => el.options.text === "室外散步").events.click();
  const walk = render(plugin);
  chooseMinutes(walk, 30);
  const steps = walk.find((el) => el.options.attr?.['aria-label'] === "本次步数（步，可选）");
  steps.value = "4500"; steps.events.input();
  walk.find((el) => el.tag === "form").events.submit({ preventDefault() {} }); await settle();
  assert.equal(day.records[1].metrics.steps, 4500);
  assert.equal(day.records[1].metrics.calories, undefined);
  plugin.exerciseUI = null;
  render(plugin); await settle();
  assert.equal(plugin.exerciseUI.days.get(plugin.exerciseUI.date).records[1].metrics.steps, 4500);
});

test("带全角冒号的自定义指标名称可以保存并读取", () => {
  const record = { ...training(), project: "走路", tags: ["走路"], measurements: [{ name: "走路 · 字段：距离", unit: "米", value: 3 }] };
  const markdown = model.changeRecord("", record, null);
  assert.deepEqual(model.readRecords(markdown), [record]);
  assert.throws(() => model.readRecords(markdown.replace("距离：3 米", "距离：-3 米")), /指标需为数字/);
});

test("运动、饮食、消费共享同一个日期栏结构与日期切换规则", () => {
  const dateBar = require("../features/records/record-date");
  const now = new Date();
  const today = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
  for (const kind of ["训练", "饮食", "消费"]) {
    let chosen;
    const host = new Element();
    const header = dateBar.render(host, today, kind, (value) => { chosen = value; return true; });
    assert.equal(header.options.cls, "time-list-record-date");
    const nav = header.children[0];
    assert.equal(nav.options.cls, "time-list-life-date-nav time-list-record-date-nav");
    assert.deepEqual(nav.children.map((el) => el.tag), ["button", "input", "button", "button", "button"]);
    assert.equal(nav.children[1].value, today);
    assert.equal(nav.children[2].disabled, true);
    nav.children[3].events.click();
    assert.ok(chosen < today);
    nav.children[4].events.click();
    assert.equal(chosen, today);
    nav.children[1].value = "9999-01-01";
    nav.children[1].events.change();
    assert.equal(nav.children[1].value, today);
  }
});

test("旧运动起始标记丢失时安全读取，下次保存使用原生 Markdown 边界", () => {
  const original = model.writeRecords("前文\n", [{ ...training(), project: "步行", minutes: 15, content: "", details: "", tags: ["走路"], measurements: [{ name: "走路 · 距离", value: 3000, unit: "米" }] } ]).replace("> [!time-list-exercise] 运动记录","<!-- daily-life-log:exercise:start -->\n> [!time-list-exercise] 运动记录").trimEnd()+"\n<!-- daily-life-log:exercise:end -->\n后文";
  const missing = original.replace("<!-- daily-life-log:exercise:start -->\n", "").replace("\n\n<!-- daily-life-log:exercise:data", "\n<!-- daily-life-log:exercise:data");
  const records = model.readRecords(missing);
  assert.equal(records[0].minutes, 15);
  assert.equal(records[0].measurements[0].value, 3000);
  const ranges = model.metadataRanges(missing);
  assert.equal(ranges.length, 1);
  assert.ok(missing.slice(0, ranges[0].from).includes("> [!time-list-exercise] 运动记录"));
  const repaired = model.writeRecords(missing, records);
  assert.ok(!repaired.includes("<!-- daily-life-log:exercise:start -->"));
  assert.ok(!repaired.includes("<!-- daily-life-log:exercise:end -->"));
  assert.ok(repaired.startsWith("前文"));
  assert.ok(repaired.endsWith("后文"));
  assert.deepEqual(model.readRecords(repaired), records);
  assert.throws(() => model.readRecords(missing.replace("<!-- daily-life-log:exercise:data", "其他正文\n<!-- daily-life-log:exercise:data")), /不完整/);
  assert.throws(() => model.readRecords(missing + missing), /重复或不完整/);
  assert.throws(() => model.readRecords(missing.replace('"version":2', '"version":9')), /版本/);
  assert.deepEqual(model.readRecords("```markdown\n" + missing + "\n```"), []);
});

test("训练选项与同名指标合并展示，同时分组 Markdown 保留全部原数据", () => {
  const leg = { id: "leg", project: "健身", minutes: 30, content: "", details: "", tags: ["腿部"], measurements: [{ name: "腿部 · 重量", value: 10, unit: "kg" }, { name: "腿部 · 组数", value: 4, unit: "组" }] };
  const walk = { id: "walk", project: "步行", minutes: 45, content: "", details: "", tags: ["走路"], measurements: [{ name: "走路 · 距离", value: 5000, unit: "米" }] };
  assert.deepEqual(model.detailLines(leg), ["腿部 · 10 kg · 4 组"]);
  assert.deepEqual(model.detailLines(walk), ["距离 5000 米"]);
  const written=model.writeRecords("# 日记\n",[leg,walk]);
  assert.ok(written.includes(">   - 训练选项：腿部\n>     - 重量：10 kg\n>     - 组数：4 组"));
  assert.deepEqual(model.readRecords(written),[leg,walk]);
  const edited=written.replace("重量：10 kg","重量：15 kg");
  assert.equal(model.readRecords(edited)[0].measurements[0].value,15);
  const plain=written.replace(/<!-- daily-life-log:exercise:.*? -->/g,"");
  assert.equal(model.readRecords(plain)[1].measurements[0].value,5000);
});

test("运动隐藏 JSON 不重复保存详细正文，完整数据和同项目同分钟记录 ID 保留",()=>{
 const first={...training("first"),content:"私人备注一",details:"",tags:["腿部"],measurements:[{name:"腿部 · 重量",unit:"kg",value:10}]};
 const second={...first,id:"second",content:"私人备注二",measurements:[{name:"腿部 · 重量",unit:"kg",value:20}]};
 const markdown=model.writeRecords("",[first,second]);
 const data=JSON.parse(markdown.match(/<!-- daily-life-log:exercise:data (.*?) -->/)[1]);
 assert.equal(data.version,2);
 assert.equal(data.records[0].content,"");
 assert.equal(data.records[0].measurements,undefined);
 assert.equal(data.records[0].tags,undefined);
 assert.ok(data.records[0].sig);
 assert.deepEqual(model.readRecords(markdown),[first,second]);
 const one=markdown.replace(/> - \*\*泰拳\*\* · 60 分钟[\s\S]*?(?=> - \*\*泰拳\*\* · 60 分钟)/,"");
 assert.deepEqual(model.readRecords(one),[second]);
 const legacy=markdown.replace(/<!-- daily-life-log:exercise:data .*? -->/,"<!-- daily-life-log:exercise:data "+JSON.stringify({version:2,records:[first,second]})+" -->");
 assert.deepEqual(model.readRecords(legacy),[first,second]);
});

test("删除整块可见运动内容后，残留隐藏数据不会恢复已删除训练",()=>{
 const raw=model.writeRecords("",[training()]);
 const footer=raw.slice(raw.indexOf("<!-- daily-life-log:exercise:data"));
 assert.deepEqual(model.readRecords(footer),[]);
 const next=training("new");
 const updated=model.writeRecords(footer,[next]);
 assert.deepEqual(model.readRecords(updated),[next]);
 assert.equal((updated.match(/exercise:data/g)||[]).length,1);
});

test("运动小时可选、Markdown 往返，外部修改时间触发冲突且快捷模板不继承",()=>{
 const timed={...training(),hour:"18"},old=training("old");const markdown=model.writeRecords("# 日记\r\n",[timed,old]);
 assert.match(markdown,/运动时间：18时/);assert.deepEqual(model.readRecords(markdown),[timed,old]);
 const changed=markdown.replace("运动时间：18时","运动时间：19时");assert.equal(model.readRecords(changed)[0].hour,"19");assert.throws(()=>model.changeRecord(changed,timed,timed),/外部修改/);
 assert.equal(options.template(timed).hour,undefined);assert.throws(()=>model.writeRecords("",[{...timed,hour:"24"}]),/时间/);
});

test("保存修改失败仍保留旧列表、总结与编辑草稿", async () => {
  const fixture=setup(),p=fixture.plugin,record=training();
  await p.mutateDailyNote("",markdown=>model.writeRecords(markdown,[record]));
  render(p);await settle();
  p.summaryExercise={date:p.exerciseUI.date,records:[record]};
  render(p).find(el=>el.options.text==="编辑").events.click();
  const day=p.exerciseUI.days.get(p.exerciseUI.date);
  day.draft.minutes="90";
  fixture.fail();
  render(p).find(el=>el.tag==="form").events.submit({preventDefault(){}});
  await settle();
  assert.equal(day.records[0].minutes,60);
  assert.equal(p.summaryExercise.records[0].minutes,60);
  assert.equal(day.base.id,record.id);
  assert.equal(day.draft.minutes,"90");
  assert.match(day.error,/写入失败/);
  assert.equal(model.readRecords(fixture.content())[0].minutes,60);
});

test("运动详情按配置表单顺序显示，历史指标不丢失且不修改存储顺序", () => {
  const preset = {tags:["腿部","胸部"],fields:[
    {name:"项目",scope:"按内容"},{name:"组数",scope:"按内容"},
    {name:"次数",scope:"按内容"},{name:"重量",scope:"按内容"},
    {name:"距离",scope:"本次"},
  ]};
  const record={id:"gym",project:"健身",minutes:60,content:"",details:"",tags:["胸部","腿部"],
    measurements:[
      {name:"腿部 · 次数",value:15,unit:"次"},{name:"腿部 · 组数",value:4,unit:"组"},
      {name:"腿部 · 重量",value:19,unit:"kg"},{name:"腿部 · 项目",value:4,unit:"项"},
      {name:"胸部 · 重量",value:10,unit:"kg"},{name:"胸部 · 项目",value:2,unit:"项"},
      {name:"腿部 · 旧指标",value:6,unit:""},{name:"距离",value:4000,unit:"米"},
    ]};
  const original=JSON.stringify(record), markdown=model.writeRecords("",[record]);
  const details=model.detailLines(model.readRecords(markdown)[0],preset);
  assert.deepEqual(details,["腿部 · 4 项 · 4 组 · 15 次 · 19 kg · 旧指标 6","胸部 · 2 项 · 10 kg","距离 4000 米"]);
  model.detailLines(record,preset);
  assert.equal(JSON.stringify(record),original);
  assert.equal(model.writeRecords("",[record]),markdown);
});

test("单位已说明项目数和次数时省略重复标签，距离及其他自定义指标名保留", () => {
  const record={id:"x",project:"健身",minutes:60,content:"",details:"",tags:["腿部"],measurements:[
    {name:"腿部 · 项目",unit:"项",value:4},{name:"腿部 · 组数",unit:"组",value:4},
    {name:"腿部 · 次数",unit:"次",value:15},{name:"腿部 · 重量",unit:"kg",value:19},
    {name:"腿部 · 跳跃",unit:"次",value:5},{name:"距离",unit:"米",value:4000},
    {name:"项目",unit:"",value:3},{name:"次数",unit:"组",value:2}
  ]};
  assert.deepEqual(model.detailLines(record),["腿部 · 4 项 · 4 组 · 15 次 · 19 kg · 跳跃 5 次","距离 4000 米 · 项目 3 · 次数 2 组"]);
});

test("配置可强制显示名称或省略任意名称，隐藏的同值指标也不合并", () => {
  const preset={tags:["腿部"],fields:[
    {name:"项目",scope:"按内容",display:"名称+数值"},
    {name:"跳跃",scope:"按内容",display:"仅数值"},
    {name:"冲刺",scope:"按内容",display:"仅数值"},
    {name:"自定义",scope:"本次",display:"仅数值"},
  ]};
  const record={id:"x",project:"健身",minutes:60,content:"",details:"",tags:["腿部"],measurements:[
    {name:"腿部 · 项目",unit:"项",value:4},{name:"腿部 · 冲刺",unit:"次",value:5},
    {name:"腿部 · 跳跃",unit:"次",value:5},{name:"自定义",unit:"",value:0},
  ]};
  assert.deepEqual(model.detailLines(record,preset),["腿部 · 项目 4 项 · 5 次 · 5 次","0"]);
  assert.deepEqual(model.readRecords(model.writeRecords("",[record])),[record]);
});
