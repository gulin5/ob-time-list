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
