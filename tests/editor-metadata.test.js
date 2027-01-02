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
  normalizeTask, renderDailyNoteLine, renderTaskDetailLines, parseDailyNoteTasks, getRecordCalloutGaps, getRecordEditorRanges, normalizeRecordCalloutSpacing, missingRecordSeparators, maskNonTaskLines };`, context);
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
  assert.equal(state.field(field).size, 2);
  const from = full.indexOf("> - **瑜伽**");
  const to = full.indexOf("<!-- daily-life-log:exercise:data");
  state = state.update({ changes: { from, to, insert: "" } }).state;
  assert.equal(state.field(field).size, 2);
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
  assert.equal(state.field(field).size, 2);
  const ranges = model.metadataRanges(edited);
  assert.equal(ranges.length, 1);
  assert.ok(ranges.every((range) => range.block));
  const footer = edited.slice(ranges[0].from, ranges[0].to);
  assert.match(footer, /^\n{2,}<!-- daily-life-log:exercise:data/);
  assert.ok(footer.endsWith(" -->"));
  assert.ok(!footer.includes("exercise:end"));
  assert.equal(footer.includes("后续正文"), false);
  // While typing an incomplete field, its visible text stays editable and the
  // well formed metadata remains hidden. Saving must refuse to overwrite it.
  const emptyRow = edited.indexOf(">   - \n");
  state = state.update({ changes: { from: emptyRow + ">   - ".length, insert: "正在输入" } }).state;
  assert.equal(state.field(field).size, 2);
  assert.throws(() => model.readRecords(state.doc.toString()), /格式暂无法识别/);
  assert.equal(model.metadataRanges(state.doc.toString()).length, 1);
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

test("实时预览复制含任务、运动、消费与活动的日记只携带可见 Markdown，源码模式不修改剪贴板", () => {
  const ex = require("../features/records/exercise-model");
  const exp = require("../features/records/expense-model");
  const activity = require("../features/records/exercise-activity");
  const exercise = { id: "exercise-one", project: "普拉提", minutes: 30, content: "原备注", details: "" };
  const bill = { id: "fixed-rule-2026-09-08", cents: 650, category: "餐饮", note: "早餐" };
  const full = activity.write(exp.write(ex.writeRecords(doc, [exercise]), { records: [bill] }), { steps: 3000 }, {}) + "\n其他正文";
  const field = h.createTaskMetadataEditorExtension();
  let state = EditorState.create({ doc: full, extensions: [editorLivePreviewField, field], selection: { anchor: 0, head: full.length } });
  const filter = state.facet(EditorView.clipboardOutputFilter)[0];
  const copied = filter(full,state);
  assert.ok(copied.includes("足弓足踝训练"));
  assert.ok(copied.includes("普拉提"));
  assert.ok(copied.includes("¥6.50"));
  assert.ok(copied.includes("其他正文"));
  assert.equal(copied.includes("<!--"),false);
  assert.equal(state.doc.toString(),full);
  assert.equal(h.parseDailyNoteTasks(copied, task.date)[0].actualMinutes, 18);
  assert.equal(ex.readRecords(copied)[0].minutes, 30);
  assert.equal(exp.read(copied).records[0].cents, 650);
  assert.equal(exp.isRecurring(exp.read(copied).records[0].id), false);
  assert.equal(activity.read(copied).steps, 3000);
  const updated = ex.writeRecords(copied, ex.readRecords(copied));
  assert.ok(!updated.includes("<!-- daily-life-log:exercise:start -->"));
  assert.ok(!updated.includes("<!-- daily-life-log:exercise:end -->"));
  assert.ok(updated.includes("其他正文"));
  state = state.update({ effects: setPreview.of(false) }).state;
  assert.equal(filter(full,state),full);
});
test("选择单条任务复制、无选择复制一行和普通 fenced 代码正常", () => {
  const field = h.createTaskMetadataEditorExtension();
  const from = doc.indexOf("> - "), to = doc.indexOf("\n",from);
  let state = EditorState.create({doc, extensions:[editorLivePreviewField, field], selection:{anchor:from,head:to}});
  const filter = state.facet(EditorView.clipboardOutputFilter)[0];
  assert.equal(filter(state.sliceDoc(from,to),state).includes("<!--"),false);
  state=state.update({selection:{anchor:from+3}}).state;
  assert.equal(filter(state.sliceDoc(from,to),state).includes("<!--"),false);
  const code="```md\n"+doc+"\n```";
  state=EditorState.create({doc:code,extensions:[editorLivePreviewField,field],selection:{anchor:0,head:code.length}});
  assert.equal(filter(code,state),code);
});
test("正文粘贴无隐藏 ID 的消费行可统计，复制两笔相同消费得到独立 ID", () => {
  const exp = require("../features/records/expense-model");
  const copied = "> [!time-list-expenses] 消费记录\n> - **¥6.50** · 餐饮\n> - **¥6.50** · 餐饮\n其他正文";
  const rows = exp.read(copied).records;
  assert.equal(rows.length,2);
  assert.notEqual(rows[0].id,rows[1].id);
  assert.equal(exp.total(rows),1300);
  const saved=exp.write(copied,{records:rows});
  assert.equal(exp.read(saved).records.length,2);
  assert.ok(saved.endsWith("其他正文"));
});

test("已保存的重复消费行被删除一笔后再复制粘贴，自动分配不冲突的 ID", () => {
  const exp = require("../features/records/expense-model");
  const line="> - **¥6.50** · 餐饮";
  const raw="> [!time-list-expenses] 消费记录\n"+line+"\n"+line;
  const records=exp.read(raw).records;
  let saved=exp.write(raw,{records:[records[1]]});
  saved=saved.trimEnd()+"\n"+line;
  const next=exp.read(saved).records;
  assert.equal(next.length,2);
  assert.notEqual(next[0].id,next[1].id);
  assert.equal(next[0].id,records[1].id);
});

test("插件相邻记录框的空白与隐藏标记统一折叠，普通正文间距和源码保持原样", () => {
  const ex = require("../features/records/exercise-model");
  const exp = require("../features/records/expense-model");
  const exercise = ex.writeRecords("", [{ id: "exercise-one", project: "瑜伽", minutes: 30, content: "", details: "" }]);
  const bill = exp.write("",{records:[{id:"e1",cents:600,category:"交通",note:""}]});
  const full = "普通正文\n\n\n" + doc + "\n\n\n\n" + exercise + "\n\n\n" + bill + "\n\n\n尾部正文";
  const gaps=h.getRecordCalloutGaps(full);
  assert.equal(gaps.length,2);
  const clean=h.normalizeRecordCalloutSpacing(full);
  assert.ok(clean.startsWith("普通正文\n\n\n"));
  assert.ok(clean.endsWith("\n\n\n尾部正文"));
  assert.equal(h.normalizeRecordCalloutSpacing(clean),clean);
  assert.equal(ex.readRecords(clean)[0].minutes,30);
  assert.equal(exp.read(clean).records[0].cents,600);
  const field=h.createTaskMetadataEditorExtension();
  let state=EditorState.create({doc:full,extensions:[editorLivePreviewField,field]});
  const ranges=h.getRecordEditorRanges(full);
  assert.ok(ranges.every(range=>!full.slice(range.from,range.to).includes("> [!")));
  assert.ok(gaps.every(gap=>ranges.some(range=>range.from===gap.from&&range.to===gap.to)));
  assert.equal(state.doc.toString(),full);
  state=state.update({effects:setPreview.of(false)}).state;
  assert.equal(state.field(field).size,0);
  const separate=doc+"\n\n我的分隔文字\n\n"+exercise;
  assert.equal(h.getRecordCalloutGaps(separate).length,0);
  assert.equal(h.normalizeRecordCalloutSpacing(separate),separate);
});

test("消费 ID 与结束标记被回车拆到下一行或粘在文字后仍隐藏且不丢记录", () => {
  const exp=require("../features/records/expense-model");
  const record={id:"fixed-rule-2026-09-08",cents:600,category:"交通",note:"早上坐车"};
  const normal="<!-- daily-life-log:expenses:start -->\n"+exp.write("",{records:[record]})+"<!-- daily-life-log:expenses:end -->";
  const broken=normal.replace(" <!-- daily-life-log:expense:id","\n>  <!-- daily-life-log:expense:id").replace(" -->\n<!-- daily-life-log:expenses:end"," --><!-- daily-life-log:expenses:end");
  assert.deepEqual(exp.read(broken).records,[record]);
  const field=h.createTaskMetadataEditorExtension();
  let state=EditorState.create({doc:broken,extensions:[editorLivePreviewField,field]});
  const ranges=h.getRecordEditorRanges(broken);
  const visible=ranges.reduceRight((text,range)=>text.slice(0,range.from)+text.slice(range.to),broken);
  assert.equal(visible.includes("<!--"),false);
  assert.ok(visible.includes("早上坐车"));
  const joined=normal.replace(" -->\n<!-- daily-life-log:expenses:end"," --><!-- daily-life-log:expenses:end");
  assert.deepEqual(exp.read(joined).records,[record]);
  const joinedRanges=h.getRecordEditorRanges(joined);
  assert.equal(joinedRanges.reduceRight((text,range)=>text.slice(0,range.from)+text.slice(range.to),joined).includes("<!--"),false);
  assert.equal(exp.read(exp.write(broken,{records:[record]})).records[0].id,record.id);
  assert.equal(state.doc.toString(),broken);
});
test("运动结束标记粘到可见内容仍能读取，代码示例不处理", () => {
  const ex=require("../features/records/exercise-model");
  const record={id:"x",project:"瑜伽",minutes:20,content:"",details:""};
  const normal="<!-- daily-life-log:exercise:start -->\n"+ex.writeRecords("",[record])+"<!-- daily-life-log:exercise:end -->";
  const broken=normal.replace("\n\n<!-- daily-life-log:exercise:data","<!-- daily-life-log:exercise:data").replace(" -->\n<!-- daily-life-log:exercise:end"," --><!-- daily-life-log:exercise:end");
  assert.deepEqual(ex.readRecords(broken),[record]);
  const ranges=h.getRecordEditorRanges(broken);
  assert.equal(ranges.reduceRight((text,range)=>text.slice(0,range.from)+text.slice(range.to),broken).includes("<!--"),false);
  assert.equal(h.getRecordEditorRanges("```md\n"+broken+"\n```").length,0);
});

test("单次退格或 Delete 跨过隐藏消费编号而不删除它，主动选择删除不受阻",()=>{
 const exp=require("../features/records/expense-model");
 const raw=exp.write("",{records:[{id:"fixed-rule-2026-09-08",cents:600,category:"交通",note:"乘车"}]});
 const field=h.createTaskMetadataEditorExtension();
 const from=raw.indexOf(" <!-- daily-life-log:expense:id"),to=raw.indexOf(" -->",from)+4;
 let state=EditorState.create({doc:raw,extensions:[editorLivePreviewField,field],selection:{anchor:to}});
 state=state.update({changes:{from,to},userEvent:"delete.backward"}).state;
 assert.equal(state.doc.toString(),raw);
 assert.equal(state.selection.main.anchor,from);
 state=state.update({changes:{from,to},userEvent:"delete.forward"}).state;
 assert.equal(state.doc.toString(),raw);
 assert.equal(state.selection.main.anchor,to);
 state=state.update({selection:{anchor:from,head:to}}).state;
 state=state.update({changes:{from,to},userEvent:"delete.backward"}).state;
 assert.ok(!state.doc.toString().includes("fixed-rule"));
});

test("任务元数据精简重复和空字段，精确计时与旧版兼容",()=>{
 const pending=h.normalizeTask({id:"pending",uid:"pending",title:"硬笔字",date:task.date,source:"habit",sourceFile:"习惯.md"});
 const line=h.renderDailyNoteLine(pending);
 const hidden=JSON.parse(line.split("<!-- time-list:")[1].split(" -->")[0]);
 assert.deepEqual(Object.keys(hidden).sort(),["createdAt","source","sourceFile","uid","v"].sort());
 assert.equal(h.parseDailyNoteTasks(line,task.date)[0].title,"硬笔字");
 const restored=h.parseDailyNoteTasks(doc,task.date)[0];
 assert.deepEqual(plain(restored.manualEntries),plain(task.manualEntries));
 const old=taskLine.replace(/<!-- time-list:.*? -->/,()=> "<!-- time-list:"+JSON.stringify({...task,detailDisplay:h.renderTaskDetailLines(task)})+" -->");
 const oldDoc=["> [!time-list-life] 任务清单 · "+task.date,"> "+old,...h.renderTaskDetailLines(task).map(line=>"> "+line)].join("\n");
 assert.deepEqual(plain(h.parseDailyNoteTasks(oldDoc,task.date)[0].manualEntries),plain(task.manualEntries));
});

test("原位输入框明文修改时保留原有 Markdown 加粗和链接格式",()=>{
 const edit=require("../features/records/inline-editor");
 assert.equal(edit.plainInline("**¥6.00** · 交通"),"¥6.00 · 交通");
 assert.equal(edit.applyPlainEdit("**¥6.00** · 交通","¥8.50 · 交通"),"**¥8.50** · 交通");
 assert.equal(edit.applyPlainEdit("**健身** · 30 分钟","健身 · 45 分钟"),"**健身** · 45 分钟");
});

test("进入记录框时使用原生 CodeMirror 选区编辑，保留框样式并隐藏 Markdown 前缀",()=>{
 const ex=require("../features/records/exercise-model");
 const exp=require("../features/records/expense-model");
 const inline=require("../features/records/inline-editor");
 const full=exp.write(ex.writeRecords(doc,[{id:"x",project:"瑜伽",minutes:20,content:"",details:""}]),{records:[{id:"e",cents:600,category:"交通",note:""}]});
 const cards=inline.cardsFor(full,h.getTaskMetadataEditorRanges(full),h.maskNonTaskLines);
 const card=cards.find(item=>item.title==="消费记录"),row=card.rows.find(row=>row.body.includes("¥"));
 assert.ok(card&&row);assert.ok(inline.rowPosition(row,3)>row.from);
 const field=h.createTaskMetadataEditorExtension(true);
 let state=EditorState.create({doc:full,extensions:[editorLivePreviewField,field],selection:{anchor:inline.rowPosition(row,3)}});
 let found=[];for(let it=state.field(field).iter();it.value;it.next())found.push(it.value.spec.attributes?.class||"");
 assert.ok(found.some(name=>name.includes("time-list-native-card-top")));
 const start=full.indexOf("6.00",row.from);
 state=state.update({changes:{from:start,to:start+4,insert:"8.50"},userEvent:"input"}).state;
 assert.equal(exp.read(state.doc.toString()).records[0].cents,850);
 assert.equal(exp.read(state.doc.toString()).records[0].id,"e");
 assert.equal(ex.readRecords(state.doc.toString())[0].minutes,20);
 state=state.update({effects:setPreview.of(false)}).state;assert.equal(state.field(field).size,0);
});

test("渲染列表与原始行依顺序对齐：重复训练项、嵌套行和中文点击位置不串行",()=>{
 const inline=require("../features/records/inline-editor");
 const sample="> [!time-list-exercise] 运动记录\n> - **步行** · 15 分钟\n>   - 训练选项：走路\n>   - 指标 走路 · 距离：3000 米\n> - **步行** · 15 分钟";
 const rows=inline.cardsFor(sample,[],h.maskNonTaskLines)[0].rows;
 const rendered="步行 · 15 分钟训练选项：走路指标 走路 · 距离：3000 米步行 · 15 分钟";
 const matches=inline.alignRenderedRows(rows,rendered).matches;
 assert.equal(matches.length,4);assert.equal(matches[2].row,rows[2]);assert.ok(matches[3].start>matches[0].end);
 const second=matches[2],index=second.plain.indexOf("3000");
 const sourcePosition=inline.rowPosition(second.row,index);
 assert.equal(sample.slice(sourcePosition,sourcePosition+4),"3000");
 const first=matches[0],position=inline.rowPosition(first.row,first.plain.indexOf("15"));
 assert.equal(sample.slice(position,position+2),"15");
});

test("连续记录缺失注释两侧空行时自动补齐，防止相邻框退回裸引用且光标随原文映射",()=>{
 const exp=require("../features/records/expense-model");
 const life="> [!time-list-life] 生活打卡 · 2026-12-31\n> 早餐：自己做饭";
 const raw=life+"\n<!-- daily-life-log:expenses:start -->\n"+exp.write("",{records:[{id:"e1",cents:600,category:"交通",note:""}]})+"<!-- daily-life-log:expenses:end -->\n> [!time-list-life] 任务清单 · 2026-12-31\n> - 学习";
 const field=h.createTaskMetadataEditorExtension(true);
 let state=EditorState.create({doc:raw,extensions:[editorLivePreviewField,field]});
 const pos=raw.indexOf("6.00");
 state=state.update({selection:{anchor:pos},userEvent:"select.pointer"}).state;
 const fixed=state.doc.toString();
 assert.ok(fixed.includes("早餐：自己做饭\n\n<!-- daily-life-log:expenses:start -->\n\n> [!"));
 assert.equal(fixed.slice(state.selection.main.anchor,state.selection.main.anchor+4),"6.00");
 assert.equal(exp.read(fixed).records[0].cents,600);
 assert.equal(h.missingRecordSeparators(fixed).length,0);
 assert.equal(h.normalizeRecordCalloutSpacing(fixed),fixed);
 const ordinary=life+"\n\n一段不应更改的正文\n\n"+doc;
 assert.equal(h.missingRecordSeparators(ordinary).length,0);
});

test("点击依据实际文字行与字符矩形定位，换行和嵌套列表不会落到上一行",()=>{
 const inline=require("../features/records/inline-editor");
 const rows=[{body:"指标 腿部 · 重量：10 kg"},{body:"指标 腿部 · 组数：4 组"}];
 const aligned=inline.alignRenderedRows(rows,rows.map(r=>r.body).join(""));
 const rect=(left,top)=>({left,right:left+10,top,bottom:top+20,height:20});
 const bounds=aligned.matches.map((m,i)=>({...m,rect:rect(100,100+i*33),lastRect:rect(240,100+i*33)}));
 const hit=inline.nearestRenderedRow(bounds,142);
 assert.equal(hit.row,rows[1]);
 const offset=inline.renderedOffset(hit,i=>rect(100+(i-hit.start)*10,133),126,142);
 assert.equal(offset,hit.plainPositions[3]);
 // A wrapped row uses the character on the second painted line.
 const wrapped={...hit};
 const end=inline.renderedOffset(wrapped,i=>rect(100+((i-hit.start)%5)*10,133+Math.floor((i-hit.start)/5)*33),104,176);
 assert.equal(end,hit.plainPositions[5]);
});

test("末尾运动框的隐藏数据不产生额外引用行，自动补齐页末分隔",()=>{
 const model=require("../features/records/exercise-model");
 const source=model.writeRecords("",[{id:"e",project:"步行",minutes:15,content:"",details:""}]).replace("<!-- daily-life-log:exercise:start -->\n","").replace("\n\n<!-- daily-life-log:exercise:data","\n<!-- daily-life-log:exercise:data");
 const field=h.createTaskMetadataEditorExtension(true);
 let state=EditorState.create({doc:source,extensions:[editorLivePreviewField,field]});
 state=state.update({selection:{anchor:source.indexOf("15")},userEvent:"select.pointer"}).state;
 const repaired=state.doc.toString();
 assert.ok(repaired.includes("15 分钟\n\n<!-- daily-life-log:exercise:data"));
 assert.equal(repaired.slice(state.selection.main.anchor,state.selection.main.anchor+2),"15");
 assert.equal(model.readRecords(repaired)[0].minutes,15);
 assert.equal(h.missingRecordSeparators(repaired).length,0);
 const hidden=h.getRecordEditorRanges(repaired).filter(r=>r.block);
 assert.equal(hidden.length,1);
 assert.ok(repaired.slice(hidden[0].from,hidden[0].to).includes("<!-- daily-life-log:exercise:data"));
 assert.ok(!repaired.includes("exercise:end"));
});

test('原生折叠附加信息在已安装插件的编辑器中整块隐藏，原文件仍可逆',()=>{
 const f=require('../features/records/friendly-metadata');
 const exercise=require('../features/records/exercise-model');
 const expense=require('../features/records/expense-model');
 const raw=expense.write(exercise.writeRecords(doc+'\n',[{id:'e1',project:'走路',minutes:10,content:'',details:''}]),{records:[],skipped:['fixed-1-2026-09-08']});
 const folded=f.fold(raw);
 assert.ok(f.equivalent(folded,raw));
 const hidden=h.getTaskMetadataEditorRanges(folded);
 for(const range of f.ranges(folded))assert.ok(hidden.some(item=>item.from===range.from&&item.to===range.to&&item.block));
 const state=EditorState.create({doc:folded,extensions:[editorLivePreviewField,h.createTaskMetadataEditorExtension()]});
 assert.ok(state.doc.toString().includes('运动记录索引'));
 assert.equal(exercise.readRecords(state.doc.toString())[0].id,'e1');
});
