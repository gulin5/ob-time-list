const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const config = require("../features/records/exercise-config");
const fields = require("../features/records/exercise-generated-fields");
const model = require("../features/records/exercise-model");
const options = require("../features/records/exercise-options");

class Element {
  constructor(tag, props = {}) { this.tag = tag; this.props = props; this.children = []; this.events = {}; }
  createEl(tag, props) { const next = new Element(tag, props); this.children.push(next); return next; }
  createDiv(props) { return this.createEl("div", props); }
  createSpan(props) { return this.createEl("span", props); }
  addEventListener(key, handler) { this.events[key] = handler; }
  setAttribute() {}
  find(fn) { return fn(this) ? this : this.children.map((el) => el.find(fn)).find(Boolean); }
}
const input = "## 常用运动\n- 击剑\n\n## 击剑\n- 内容：步法、对抗\n- 字段：回合 | 计数 | 回合 | 按内容\n- 字段：距离 | 数值 | km | 本次\n";

test("统一模板支持任意运动，示例文件可解析，错误字段不静默忽略", () => {
  const parsed = config.parse(input);
  assert.deepEqual(parsed.common, ["击剑"]);
  assert.equal(parsed.presets.击剑.fields[0].scope, "按内容");
  assert.throws(() => config.parse(input.replace("| 计数 |", "| 错误 |")), /字段格式/);
  const sample = config.parse(fs.readFileSync(path.join(__dirname, "../docs/运动配置模板.md"), "utf8"));
  assert.equal(sample.presets.健身.fields.length, 4);
  assert.deepEqual(config.parse("## 常用运动\n- 新运动\n## 新运动\n- 内容：\n- 字段：").presets.新运动.fields, []);
  const blank = config.parse("## 常用运动\n- 健身\n- 普拉提\n## 健身\n- 内容：肩部");
  assert.deepEqual(blank.presets.健身.fields, []);
  assert.deepEqual(blank.presets.普拉提, { tags: [], fields: [] });
});

test("按文件生成计数器，选择内容才出现下一层，数据往返且修改删除同步", () => {
  const preset = config.parse(input).presets.击剑;
  const day = { draft: { project: "击剑", minutes: 30 } };
  const render = () => { const root = new Element("div"); fields.render(root, day, preset, () => {}); return root; };
  let root = render();
  assert.equal(root.find((el) => el.props.attr?.["aria-label"] === "步法 · 回合"), undefined);
  root.find((el) => el.props.text === "步法").events.click();
  root = render();
  assert.ok(root.find((el) => el.props.attr?.["aria-label"] === "步法 · 回合"));
  assert.equal(root.find((el) => el.props.attr?.["aria-label"] === "对抗 · 回合"), undefined);
  root.find((el) => el.props.text === "+").events.click();
  const distance = root.find((el) => el.props.attr?.["aria-label"] === "距离");
  distance.value = "1.25"; distance.events.input();
  const record = { id: "new-one", ...day.draft, content: "", details: "", ...options.extras(day.draft) };
  const markdown = model.writeRecords("原有日记\n", [record]);
  assert.deepEqual(model.readRecords(markdown), [record]);
  assert.doesNotThrow(() => model.changeRecord(markdown, record, record));
  const changed = markdown.replace("回合：1 回合", "回合：3 回合");
  assert.equal(model.readRecords(changed)[0].measurements.find((item) => item.name === "步法 · 回合").value, 3);
  assert.throws(() => model.changeRecord(changed, record, record), /外部修改/);
  const removed = markdown.replace(/^>   - 指标 距离：.*\n/m, "");
  assert.equal(model.readRecords(removed)[0].measurements.some((item) => item.name === "距离"), false);
  root.find((el) => el.props.text === "步法").events.click();
  assert.equal(day.draft.measurements.some((item) => item.name === "步法 · 回合"), false);
});

test("第五列显示方式可选，任意字段可独立控制；旧配置不变且错误值明确报错", () => {
  const withDisplay=input.replace("回合 | 按内容","回合 | 按内容 | 仅数值").replace("km | 本次","km | 本次 | 名称+数值");
  const preset=config.parse(withDisplay).presets.击剑;
  assert.equal(preset.fields[0].display,"仅数值");
  assert.equal(preset.fields[1].display,"名称+数值");
  assert.equal(config.parse(input).presets.击剑.fields[0].display,undefined);
  assert.throws(()=>config.parse(withDisplay.replace("仅数值","别的")) ,/字段格式/);
  const rec={id:"f",project:"击剑",minutes:30,content:"",details:"",tags:["步法"],measurements:[
    {name:"步法 · 回合",unit:"回合",value:5},{name:"距离",unit:"km",value:1.5},
  ]};
  assert.deepEqual(model.detailLines(rec,preset),["步法 · 5 回合","距离 1.5 km"]);
  assert.deepEqual(model.readRecords(model.writeRecords("",[rec])),[rec]);
  const root=new Element("div"),day={draft:rec};
  fields.render(root,day,preset,()=>{});
  assert.ok(root.find(el=>el.props.attr?.["aria-label"]==="步法 · 回合"));
  assert.ok(root.find(el=>el.props.text==="回合"));
});

const dailyConfig = [
  "## 常用运动","- 日常","## 日常",
  "- 内容：走路、跑步、爬楼梯、爬坡、拉伸",
  "- 字段：距离 | 数值 | 米 | 按内容 | 名称+数值 | 走路、跑步、爬坡",
  "- 字段：楼层 | 计数 | 层 | 按内容 | 仅数值 | 爬楼梯",
  "- 字段：爬升 | 数值 | 米 | 按内容 | | 爬坡",
  "- 字段：心率 | 数值 | bpm | 本次 | | 跑步、爬坡",
  "- 字段：热量 | 数值 | kcal | 本次",
].join("\n");

test("第六列约束按内容和本次字段，未指定兼容原有用法，错误引用明确报错", () => {
  const preset = config.parse(dailyConfig).presets.日常;
  assert.deepEqual(preset.fields[0].applicableTags, ["走路","跑步","爬坡"]);
  assert.equal(preset.fields[2].display, undefined);
  assert.deepEqual(preset.fields[2].applicableTags, ["爬坡"]);
  assert.equal(preset.fields[4].applicableTags, undefined);
  assert.throws(() => config.parse(dailyConfig.replace("仅数值 | 爬楼梯","仅数值 | 楼梯")), /未定义的适用内容：楼梯/);
  assert.throws(() => config.parse(dailyConfig+" | 多余"), /字段格式/);
  assert.deepEqual(config.parse(dailyConfig.replace("走路、跑步、爬坡","走路,跑步，爬坡、走路")).presets.日常.fields[0].applicableTags, ["走路","跑步","爬坡"]);
  // The content declaration may occur after its field.
  assert.doesNotThrow(()=>config.parse(dailyConfig.replace("- 内容：走路、跑步、爬楼梯、爬坡、拉伸\n","")+"\n- 内容：走路、跑步、爬楼梯、爬坡、拉伸"));
});

test("多选日常训练只显示适用字段，取消内容清除专属值，保留共享和通用值", () => {
  const c = config.parse(dailyConfig), preset = c.presets.日常;
  const day = { draft: {project:"日常",minutes:30} };
  const render = () => {const root=new Element("div");fields.render(root,day,preset,()=>{});return root;};
  let root=render();
  const input = name=>root.find(el=>el.tag==="input"&&el.props.attr?.["aria-label"]===name);
  const select = name=>{root.find(el=>el.tag==="button"&&el.props.text===name).events.click();root=render();};
  const enter = (name,value)=>{const el=input(name);assert.ok(el,name);el.value=String(value);el.events.input();};
  assert.ok(input("热量"));assert.equal(input("心率"),undefined);
  select("爬楼梯");assert.ok(input("爬楼梯 · 楼层"));assert.equal(input("爬楼梯 · 距离"),undefined);
  enter("爬楼梯 · 楼层",29);
  select("走路");enter("走路 · 距离",1800);assert.equal(input("走路 · 楼层"),undefined);
  select("爬坡");enter("爬坡 · 距离",4000);enter("爬坡 · 爬升",65);enter("心率",120);enter("热量",100);
  select("跑步");enter("跑步 · 距离",2200);assert.equal(input("跑步 · 爬升"),undefined);
  select("拉伸");assert.equal(root.find(el=>el.props.cls==="time-list-exercise-measurement-heading"&&el.props.text==="拉伸"),undefined);
  select("爬坡");assert.equal(input("爬坡 · 距离"),undefined);assert.equal(input("心率").value,"120");
  select("跑步");assert.equal(input("心率"),undefined);assert.equal(day.draft.measurements.some(m=>m.name==="心率"),false);
  assert.deepEqual(options.extras(day.draft).measurements.map(m=>m.name).sort(),["热量","爬楼梯 · 楼层","走路 · 距离"].sort());
  const rec={id:"daily",project:"日常",minutes:30,content:"",details:"",...options.extras(day.draft)};
  assert.deepEqual(model.detailLines(rec,preset),["走路 · 距离 1800 米","爬楼梯 · 29 层","拉伸","热量 100 kcal"]);
  const roundtrip=model.readRecords(model.writeRecords("",[rec]))[0];
  assert.deepEqual({...roundtrip,...options.extras(roundtrip)},rec);
  // A stale draft from the old configuration must not save invisible fields.
  day.draft.measurements.push({name:"爬楼梯 · 距离",unit:"米",value:84},{name:"心率",unit:"bpm",value:130});
  fields.reconcileDraft(day,c);
  assert.equal(day.draft.measurements.some(m=>["爬楼梯 · 距离","心率"].includes(m.name)),false);
});

function fieldsAsTable(markdown) {
  const lines=[];
  let table=false;
  for (const line of markdown.split("\n")){
    if (!line.startsWith("- 字段：")) {table=false;lines.push(line);continue;}
    if (!table) lines.push("", "| 名称 | 类型 | 单位 | 范围 | 显示方式 | 适用内容 |", "| --- | --- | --- | --- | --- | --- |");
    table=true;
    const cells=line.slice("- 字段：".length).split("|").map(s=>s.trim());
    while(cells.length<6)cells.push("");
    lines.push("| "+cells.join(" | ")+" |");
  }
  return lines.join("\n");
}

test("运动字段表格与旧字段行等价，空白行可用于添加下一项，短表和混合配置也可使用",()=>{
 const table=fieldsAsTable(dailyConfig);
 assert.deepEqual(config.parse(table),config.parse(dailyConfig));
 assert.deepEqual(config.parse(table+"\n| | | | | | |"),config.parse(dailyConfig));
 const short=input.replace("- 字段：回合 | 计数 | 回合 | 按内容","| 名称 | 类型 | 单位 | 范围 |\n| --- | :--- | ---: | --- |\n| 回合 | 计数 | 回合 | 按内容 |");
 assert.deepEqual(config.parse(short),config.parse(input));
 const mixed=table+"\n\n"+input;
 assert.deepEqual(config.parse(mixed).presets.击剑,config.parse(input).presets.击剑);
 const fenced=table+"\n\n"+String.fromCharCode(96).repeat(3)+"md\n| 无效示例 |\n"+String.fromCharCode(96).repeat(3);
 assert.deepEqual(config.parse(fenced),config.parse(table));
 const empty="## 常用运动\n- 新运动\n## 新运动\n- 内容：\n\n| 名称 | 类型 | 单位 | 范围 | 显示方式 | 适用内容 |\n| --- | --- | --- | --- | --- | --- |\n| | | | | | |";
 assert.deepEqual(config.parse(empty).presets.新运动.fields,[]);
 assert.throws(()=>config.parse(table.replace("| 名称 | 类型 |","| 字段 | 类型 |")),/表头/);
 assert.throws(()=>config.parse(table.replace("| --- | --- | --- | --- | --- | --- |","")),/分隔行/);
 assert.throws(()=>config.parse(table.replace("仅数值 | 爬楼梯 |","仅数值 |")),/必须填写 6 列/);
 assert.throws(()=>config.parse(table.replace("仅数值 | 爬楼梯 |","仅数值 | 未知 |")),/未定义的适用内容/);
 assert.throws(()=>config.parse(table+"\n| 楼层 | 计数 | 层 | 按内容 | 仅数值 | 爬楼梯 |"),/字段重复/);
});

test("编辑新运动时直接准备空白表格，打开已有配置不改动原文",async()=>{
 let markdown="## 常用运动\r\n- 日常\r\n";
 const file={path:"Daily/daily exercise.md"};
 let location;
 const plugin={settings:{exerciseConfigFile:file.path},app:{vault:{
  getAbstractFileByPath:()=>file,
  read:async()=>markdown,
  process:async(_,update)=>{markdown=update(markdown);}
 },workspace:{getLeaf:()=>({openFile:async f=>assert.equal(f,file),view:{editor:{setCursor:p=>{location=p;},scrollIntoView(){}}}})}}};
 await config.openAt(plugin,"日常","内容");
 assert.match(markdown,/## 日常\r\n- 内容：\r\n\r\n\| 名称 \| 类型/);
 assert.deepEqual(config.parse(markdown).presets.日常.fields,[]);
 assert.equal(markdown.split("\r\n")[location.line],"- 内容：");
 const before=markdown;await config.openAt(plugin,"日常","内容");assert.equal(markdown,before);
});
