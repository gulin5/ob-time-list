const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EditorState, StateEffect, StateField } = require("@codemirror/state");
const { EditorView } = require("@codemirror/view");

const setPreview = StateEffect.define();
const editorLivePreviewField = StateField.define({
  create: () => true,
  update: (value, tr) => tr.effects.find((effect) => effect.is(setPreview))?.value ?? value,
});
const context = {
  module: { exports: {} },
  require: (name) => name !== "obsidian" ? require(name) : {
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {},
    editorLivePreviewField,
  },
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../main.js"), "utf8") + `
module.exports.helpers = { createTaskMetadataEditorExtension, getTaskMetadataEditorRanges,
  normalizeTask, renderDailyNoteLine, renderTaskDetailLines, parseDailyNoteTasks };`, context);
const h = context.module.exports.helpers;
const task = h.normalizeTask({
  id: "mts2ayda-mrnhq0", uid: "mts2ayda-mrnhq0", title: "足弓足踝训练", date: "2026-09-08",
  status: "completed", actualMinutes: 18,
  manualEntries: [
    { id: "m1", minutes: 9, recordedAt: "2026-09-08T02:40:39.878Z", note: "" },
    { id: "m2", minutes: 9, recordedAt: "2026-09-08T02:50:19.872Z", note: "" },
  ],
});
const taskLine = h.renderDailyNoteLine(task);
const doc = ["> [!time-list-life] 任务清单 · 2026-09-08", taskLine, ...h.renderTaskDetailLines(task)]
  .map((line, i) => i ? `> ${line}` : line).join("\n");
const plain = (value) => JSON.parse(JSON.stringify(value));

test("运动注释在实时预览隐藏，修改删除正文后仍隐藏，学习任务范围保持不变", () => {
  const model = require("../features/records/exercise-model");
  const exercise = model.writeRecords("", [{ id: "exercise-one", project: "瑜伽", minutes: 30, content: "练习", details: "" }]);
  const full = doc + "\n" + exercise;
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc: full, extensions: [editorLivePreviewField, field] });
  assert.equal(state.field(field).size, 3);
  const from = full.indexOf("> - **瑜伽**");
  const to = full.indexOf("<!-- daily-life-log:exercise:data");
  state = state.update({ changes: { from, to, insert: "" } }).state;
  assert.equal(state.field(field).size, 3);
  assert.equal(model.readRecords(state.doc.toString()).length, 0);
  state = state.update({ effects: setPreview.of(false) }).state;
  assert.equal(state.field(field).size, 0);
});

test("运动区块回车生成空列表项和多行空白时，隐藏数据保持整行折叠", () => {
  const model = require("../features/records/exercise-model");
  const exercise = model.writeRecords("", [{ id: "exercise-one", project: "普拉提", minutes: 60, content: "", details: "", tags: ["臀腿"] }]);
  const full = doc + "\n\n" + exercise + "\n后续正文";
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc: full, extensions: [editorLivePreviewField, field] });
  const insertAt = full.indexOf(">   - 训练选项：臀腿") + ">   - 训练选项：臀腿".length;
  state = state.update({ changes: { from: insertAt, insert: "\n>   - \n\n\n" } }).state;
  const edited = state.doc.toString();
  assert.equal(model.readRecords(edited)[0].tags[0], "臀腿");
  assert.equal(state.field(field).size, 3);
  const ranges = model.metadataRanges(edited);
  assert.equal(ranges.length, 2);
  assert.ok(ranges.every((range) => range.block));
  const footer = edited.slice(ranges[1].from, ranges[1].to);
  assert.match(footer, /^\n{2,}<!-- daily-life-log:exercise:data/);
  assert.ok(footer.endsWith("<!-- daily-life-log:exercise:end -->"));
  assert.equal(footer.includes("后续正文"), false);
  // While typing an incomplete field, its visible text stays editable and the
  // well formed metadata remains hidden. Saving must refuse to overwrite it.
  const emptyRow = edited.indexOf(">   - \n");
  state = state.update({ changes: { from: emptyRow + ">   - ".length, insert: "正在输入" } }).state;
  assert.equal(state.field(field).size, 3);
  assert.throws(() => model.readRecords(state.doc.toString()), /格式暂无法识别/);
  assert.equal(model.metadataRanges(state.doc.toString()).length, 2);
  state = state.update({ effects: setPreview.of(false) }).state;
  assert.equal(state.field(field).size, 0);
  assert.match(state.doc.toString(), /正在输入/);
});

test("现有任务的 JSON 在实时预览中隐藏，点击任务和编辑标题不损坏计时记录", () => {
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc, extensions: [editorLivePreviewField, field] });
  assert.equal(state.field(field).size, 1);
  const titleStart = doc.indexOf(task.title);
  state = state.update({ selection: { anchor: titleStart + 2 } }).state;
  assert.equal(state.field(field).size, 1);
  state = state.update({ changes: { from: titleStart, to: titleStart + task.title.length, insert: "足踝训练" } }).state;
  const ranges = state.field(field);
  assert.equal(ranges.size, 1);
  assert.ok(state.doc.sliceString(ranges.iter().from, ranges.iter().to).startsWith(" <!-- time-list:"));
  assert.equal(state.facet(EditorView.decorations)[0], ranges);
  assert.equal(state.facet(EditorView.atomicRanges)[0]({ state }), ranges);
  const restored = h.parseDailyNoteTasks(state.doc.toString(), task.date)[0];
  assert.equal(restored.title, "足踝训练");
  assert.equal(restored.actualMinutes, 18);
  assert.equal(restored.uid, task.uid);
  assert.deepEqual(plain(restored.manualEntries), plain(task.manualEntries));
});

test("源码模式展示原始内容，切回实时预览重新隐藏，整个过程不修改文件内容", () => {
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc, extensions: [editorLivePreviewField, field] });
  state = state.update({ effects: setPreview.of(false) }).state;
  assert.equal(state.field(field).size, 0);
  assert.equal(state.doc.toString(), doc);
  state = state.update({ effects: setPreview.of(true) }).state;
  assert.equal(state.field(field).size, 1);
  assert.equal(state.doc.toString(), doc);
});

test("代码示例、日记块、普通注释和损坏数据保持可见", () => {
  for (const example of [
    `---\nexample: value\n${taskLine}\n---`,
    `\`\`\`markdown\n${doc}\n\`\`\``,
    `> [!time-list-life] 日记 · 2026-09-08\n> ${taskLine}`,
    `> [!time-list-life] 任务清单 · 2026-09-08\n> \`\`\`\n> ${taskLine}\n> \`\`\``,
    "- 任务 <!-- 普通注释 -->", "- 任务 <!-- time-list:{bad-json} -->",
    "<!-- time-list-runtime:{bad-json} -->",
  ]) assert.equal(h.getTaskMetadataEditorRanges(example).length, 0, example);
  assert.equal(h.getTaskMetadataEditorRanges("- 旧任务 <!-- time-list:legacy-uid -->").length, 1);
  assert.equal(h.getTaskMetadataEditorRanges('<!-- time-list-runtime:{"activePomodoro":null,"dismissedHabitTasks":[]} -->').length, 1);
});

test("任务增删后隐藏范围更新，任务之外的正文保持原样", () => {
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc: "正文\n", extensions: [editorLivePreviewField, field] });
  state = state.update({ changes: { from: state.doc.length, insert: doc } }).state;
  assert.equal(state.field(field).size, 1);
  const start = state.doc.toString().indexOf("> - ");
  const end = state.doc.toString().indexOf("\n", start);
  state = state.update({ changes: { from: start, to: end + 1 } }).state;
  assert.equal(state.field(field).size, 0);
  assert.ok(state.doc.toString().startsWith("正文\n"));
});


test("任务注释不依赖正文完整，回车拆行或继续输入时仍隐藏", () => {
  const field = h.createTaskMetadataEditorExtension();
  const cases = [
    ["> [!time-list-life] 任务清单 · 2026-09-08", "> - " + taskLine.slice(taskLine.indexOf("<!-- time-list:"))],
    ["> [!time-list-life] 任务清单 · 2026-09-08", "> - 足弓足踝训练", "> " + taskLine.slice(taskLine.indexOf("<!-- time-list:"))],
    ["> [!time-list-life] 任务清单 · 2026-09-08", "> - 足弓足踝训练", "", "> " + taskLine.slice(taskLine.indexOf("<!-- time-list:"))],
    ["> [!time-list-life] 任务清单 · 2026-09-08", "> " + taskLine + " 继续输入"],
  ];
  for (const lines of cases) {
    const source = lines.join("\n");
    const state = EditorState.create({ doc: source, extensions: [editorLivePreviewField, field] });
    assert.equal(state.field(field).size, 1, source);
    assert.match(state.doc.sliceString(state.field(field).iter().from, state.field(field).iter().to), /<!-- time-list:/);
    assert.equal(state.doc.toString(), source);
    assert.equal(state.update({ effects: setPreview.of(false) }).state.field(field).size, 0);
  }
  for (const source of [
    "> [!time-list-life] 日记 · 2026-09-08\n> " + taskLine,
    "> [!time-list-life] 任务清单 · 2026-09-08\n> - 任务\n\n> [!note] 其他\n> " + taskLine,
    "> [!time-list-life] 任务清单 · 2026-09-08\n> ```\n> " + taskLine + "\n> ```",
    "> [!time-list-life] 任务清单 · 2026-09-08\n> <!-- time-list:{bad-json} -->",
  ]) assert.equal(h.getTaskMetadataEditorRanges(source).length, 0, source);
});

test("任务清单内的正文被临时修改时，从行末追加内容不展示 JSON", () => {
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc, extensions: [editorLivePreviewField, field] });
  const end = doc.indexOf("\n", doc.indexOf("<!-- time-list:"));
  state = state.update({ changes: { from: end, insert: " 补充" } }).state;
  assert.equal(state.field(field).size, 1);
  const range = state.field(field).iter();
  assert.ok(state.doc.sliceString(range.from, range.to).endsWith("-->"));
  assert.equal(state.doc.sliceString(range.to, range.to + 3), " 补充");
});
