const { test } = require("node:test");
const assert = require("node:assert/strict");
const model = require("../features/records/expense-model");
const panel = require("../features/records/expense-panel");
const record = (id = "one", extra = {}) => ({ id, cents: 1250, category: "餐饮", note: "午餐", ...extra });

test("金额按整数分保存，拒绝零、负数和超过两位小数", () => {
  assert.equal(model.amountToCents("0.10"), 10);
  assert.equal(model.amountToCents("0.20"), 20);
  assert.equal(model.amountToCents(".5"), 50);
  assert.equal(model.formatCents(model.total([record("a", { cents: 10 }),record("b", { cents: 20 })])), "0.30");
  for (const raw of ["0", "-2", "1.001", "", "abc", "Infinity", "1e3"]) assert.throws(() => model.amountToCents(raw), /金额/);
});
test("消费日记可读文本往返，其他日记不变，外部编辑优先且冲突不覆盖", () => {
  const prefix = "# 日记\r\n\r\n- 既有学习记录\r\n";
  const original = record("one", { category: "餐饮 · 水果", note: "牛奶 · 面包 <3> & | []" });
  let markdown = model.changeRecord(prefix, original);
  assert.ok(markdown.startsWith(prefix));
  assert.deepEqual(model.read(markdown).records, [original]);
  const edited = markdown.replace("**¥12.50**", "**¥20.00**");
  assert.equal(model.read(edited).records[0].cents, 2000);
  assert.throws(() => model.changeRecord(edited, original, original), /外部修改/);
  assert.throws(() => model.write(markdown + markdown, { records: [] }), /重复/);
  assert.deepEqual(model.read(model.changeRecord(markdown, original, original, true)).records, []);
  assert.match(markdown, /消费记录/);
  assert.ok(model.metadataRanges(markdown).some((r) => !r.block));
  assert.deepEqual(model.metadataRanges("~~~md\n" + markdown + "\n~~~"), []);
});
test("固定支出周期从开始日推算，闰年月底不漂移，进度水位避免重复", () => {
  const base = { ...record("rule"), start: "2024-01-31", period: "monthly", enabled: true, through: "" };
  assert.deepEqual(model.dueDates(base, "2024-04-30"), ["2024-01-31","2024-02-29","2024-03-31","2024-04-30"]);
  assert.deepEqual(model.dueDates({ ...base, through: "2024-02-29" }, "2024-04-01"), ["2024-03-31"]);
  assert.deepEqual(model.dueDates({ ...base, period: "weekly" }, "2024-02-14"), ["2024-01-31","2024-02-07","2024-02-14"]);
  assert.deepEqual(model.dueDates({ ...base, period: "daily", through: "2024-02-01" }, "2024-02-03"), ["2024-02-02","2024-02-03"]);
  assert.deepEqual(model.dueDates({ ...base, enabled: false }, "2025-04-01"), []);
});
test("自动消费同周期不重复，编辑不被覆盖，取消该期保留墓碑", () => {
  const auto = record(model.recurringId("r1", "2024-01-31"));
  const original = model.ensureRecurring("# 日记\n", [auto]);
  assert.equal(model.ensureRecurring(original, [auto]), original);
  const edited = model.changeRecord(original, { ...auto, cents: 1300 }, auto);
  assert.equal(model.ensureRecurring(edited, [auto]), edited);
  assert.equal(model.read(edited).records[0].cents, 1300);
  const removed = model.changeRecord(edited, { ...auto, cents: 1300 }, { ...auto, cents: 1300 }, true);
  assert.deepEqual(model.read(removed).records, []);
  assert.deepEqual(model.read(removed).skipped, [auto.id]);
  assert.equal(model.ensureRecurring(removed, [auto]), removed);
});
class Element {
  constructor(tag = "div", options = {}) { this.tag = tag; this.options = options; this.children = []; this.events = {}; this.value = options?.attr?.value || ""; this.text = options?.text || ""; }
  createEl(tag, opts) { const el = new Element(tag, opts); this.children.push(el); return el; }
  createDiv(opts) { return this.createEl("div", opts); }
  createSpan(opts) { return this.createEl("span", opts); }
  createElOptions(opts) { this.options = opts; }
  addEventListener(event, callback) { this.events[event] = callback; }
  setText(text) { this.text = text; }
  setAttribute(key, value) { (this.options.attr ||= {})[key] = value; }
  empty() { this.children = []; }
  find(predicate) { return predicate(this) ? this : this.children.map((el) => el.find(predicate)).find(Boolean); }
}
test("消费表单真实保存、快速沿用、编辑和删除，不依赖重建界面", async () => {
  const date = model.localDate(), previous = model.shiftDate(date, -1);
  const old = record("previous", { cents: 1990, note: "午餐" });
  let markdown = "# 日记\n";
  const notices=[];
  const plugin = {
    settings: { dailyFolder: "Daily", expenseRules: [] },
    expenseSnapshots: new Map([[previous, { records: [old], exists: true }]]),
    render() { this.expenseView?.sync(); }, notifyRecord(message){notices.push(message);},
    async mutateDailyNote(day, change) { assert.equal(day, date); markdown = change(markdown); this.expenseSnapshots.set(day, model.read(markdown)); this.render(); },
    async savePluginData() {}, async generateRecurringExpenses() {}
  };
  const root = new Element();
  panel.renderExpensePanel(root, plugin);
  const label = (name) => root.find((el) => el.options?.attr?.["aria-label"] === name);
  const amount = label("消费金额"), note = label("消费备注");
  amount.value = "5.25"; amount.events.input();
  note.value = "测试早餐"; note.events.input();
  await root.find((el) => el.options.text === "保存消费").events.click();
  assert.equal(model.read(markdown).records[0].cents, 525);
  assert.equal(label("消费金额"), amount);
  await label("记一笔 午餐 ¥19.90").events.click();
  assert.equal(model.total(model.read(markdown).records), 2515);
  await label("编辑 测试早餐").events.click();
  assert.equal(amount.value, "5.25");
  amount.value = "6.00"; amount.events.input();
  await root.find((el) => el.options.text === "保存消费").events.click();
  assert.equal(model.total(model.read(markdown).records), 2590);
  await label("删除 午餐").events.click();
  await label("删除 午餐").events.click();
  assert.equal(model.total(model.read(markdown).records), 600);
  const status = root.find((el) => el.options.cls === "time-list-expense-status");
  assert.equal(status.text, "");
  assert.deepEqual(notices,["已记录","已记录","已记录","已删除"]);
  await label("不值得 测试早餐").events.click();
  assert.equal(model.read(markdown).records[0].review,"regret");
  assert.equal(label("不值得 测试早餐").options.attr["aria-pressed"],"true");
  await label("编辑 测试早餐").events.click();
  amount.value="7.00";amount.events.input();
  await label("值得 测试早餐").events.click();
  assert.equal(amount.value,"7.00");
  await root.find(el=>el.text==="保存修改").events.click();
  assert.equal(model.read(markdown).records[0].review,"worth");
  await label("记一笔 测试早餐 ¥7.00").events.click();
  assert.equal(model.read(markdown).records[1].review,undefined);
  await label("值得 测试早餐").events.click();
  assert.equal(model.read(markdown).records[0].review,undefined);
  plugin.expenseUI.days.get(date).saving = true;
  plugin.expenseView.sync();
  assert.equal(status.text, "");
  assert.equal(root.find(el=>el.text==="保存消费").disabled,true);
  plugin.expenseUI.days.get(date).saving = false;
  plugin.expenseUI.days.get(date).error = "保存失败";
  plugin.expenseView.sync();
  assert.equal(status.text, "保存失败");
});


test("固定支出面板只保留文档编辑入口，不提供规则表单", async () => {
  let opened = false;
  const plugin = { settings: { dailyFolder: "Daily" }, expenseSnapshots: new Map(), render() {}, openExpenseConfig: async () => { opened = true; } };
  const root = new Element();
  panel.renderExpensePanel(root, plugin);
  const label = (name) => root.find((el) => el.options?.attr?.["aria-label"] === name);
  assert.equal(label("固定金额"), undefined);
  assert.equal(label("固定周期"), undefined);
  await label("编辑固定支出文件").events.click();
  assert.equal(opened, true);
});

test("固定支出文档模板无活跃示例，表格解析、暂停、唯一编号和进度继承准确", () => {
  const config = require("../features/records/expense-config");
  const raw = { id: "breakfast", cents: 1250, category: "餐饮", note: "早餐|饮料", period: "daily", start: "2026-12-01", through: "2026-12-20", enabled: true };
  assert.deepEqual(config.parse(config.template()), []);
  const parsed = config.parse(config.template([raw]));
  assert.deepEqual(parsed, [{ ...raw, through: "" }]);
  assert.throws(() => config.parse(config.template([raw, raw])), /重复/);
  assert.throws(() => config.parse(config.template([raw]).replace("12.50", "oops")), /金额/);
  const same = config.reconcile(parsed, [raw], {}, "2026-12-31");
  assert.equal(same.rules[0].through, "2026-12-20");
  const changed = config.reconcile([{ ...parsed[0], cents: 1500 }], same.rules, {}, "2026-12-31");
  assert.equal(changed.rules[0].through, "2026-12-31");
  const removed = config.reconcile([], changed.rules, {}, "2027-01-02");
  assert.equal(removed.retired.breakfast, "2027-01-02");
  const restored = config.reconcile(parsed, [], removed.retired, "2027-01-04");
  assert.equal(restored.rules[0].through, "2027-01-04");
  assert.equal(config.parse(config.template([{ ...raw, enabled: false }]))[0].enabled, false);
});

test("日记外部改价、删除后常用消费同步，不保留过期按钮",()=>{
 const date=model.localDate(),old=record("old",{cents:600,note:"测试"});
 const plugin={settings:{dailyFolder:"Daily"},expenseSnapshots:new Map([[date,{records:[old],exists:true}]]),render(){}};
 const root=new Element();panel.renderExpensePanel(root,plugin);
 const label=name=>root.find(el=>el.options.attr?.["aria-label"]===name);
 assert.ok(label("记一笔 测试 ¥6.00"));
 plugin.expenseSnapshots.set(date,{records:[{...old,cents:800}],exists:true});plugin.expenseView.sync();
 assert.equal(label("记一笔 测试 ¥6.00"),undefined);assert.ok(label("记一笔 测试 ¥8.00"));
 plugin.expenseSnapshots.delete(date);plugin.expenseView.sync();
 assert.equal(label("记一笔 测试 ¥8.00"),undefined);
 assert.ok(root.find(el=>el.options.text==="记录几笔后，常用消费会出现在这里"));
});

test("新旧三种记录统一采用 Markdown 框边界，不吞掉后面的普通引用和正文",()=>{
 const ex=require("../features/records/exercise-model"),activity=require("../features/records/exercise-activity");
 const r={id:"x",project:"步行",minutes:20,content:"",details:""},bill=record("one"),following="\n\n> 普通引用\n> 正文\n\n后续文字";
 for(const [kind,raw,read,write,value] of [
  ["exercise",ex.writeRecords("",[r]),ex.readRecords,(m,v)=>ex.writeRecords(m,v),[r]],
  ["activity",activity.write("",{steps:3000},{}),activity.read,(m,v)=>activity.write(m,v,v),{steps:3000}],
  ["expenses",model.write("",{records:[bill]}),m=>model.read(m).records,(m,v)=>model.write(m,{records:v}),[bill]]
 ]){
   assert.ok(!raw.includes(":start -->"));assert.ok(!raw.includes(":end -->"));
   const legacy="<!-- daily-life-log:"+kind+":start -->\n"+raw.trimEnd()+"\n<!-- daily-life-log:"+kind+":end -->"+following;
   assert.deepEqual(read(legacy),value);
   const migrated=write(legacy,value);assert.ok(!migrated.includes(":start -->"));assert.ok(!migrated.includes(":end -->"));
   assert.ok(migrated.endsWith(following));
   assert.deepEqual(read(raw.trimEnd()+following),value);
   assert.ok(write(raw.trimEnd()+following,value).endsWith(following));
   assert.deepEqual(read("---\n"+raw+"---\n"),kind==="activity"?{}:[]);
 }
 const fixed=record(model.recurringId("rule","2026-12-31"));
 const created=model.ensureRecurring("",[fixed]),removed=model.changeRecord(created,fixed,fixed,true);
 assert.ok(!removed.includes("消费记录"));assert.ok(!removed.includes(":start -->"));assert.ok(!removed.includes(":end -->"));
 assert.deepEqual(model.read(removed).skipped,[fixed.id]);assert.equal(model.ensureRecurring(removed,[fixed]),removed);
 const oldTombstone="<!-- daily-life-log:expenses:start -->\n"+removed.trimEnd()+"\n<!-- daily-life-log:expenses:end -->";
 assert.deepEqual(model.read(oldTombstone).skipped,[fixed.id]);
});

test("月度预算存入原消费文档，不修改固定规则或其它月份；支持清空和拒绝损坏数据",()=>{
 const config=require("../features/records/expense-config");
 const rule={id:"r",note:"交通",cents:600,category:"交通",period:"daily",start:"2026-12-01",enabled:true};
 const original=config.template([rule])+"\n## 其他说明\n保留原文\n";
 assert.deepEqual(config.parseBudgets(original),{});
 const first=config.writeBudget(original,"2026-12",310000);
 assert.ok(first.startsWith(original));assert.deepEqual(config.parse(first),config.parse(original));assert.equal(config.parseBudgets(first)["2026-12"],310000);
 const second=config.writeBudget(first,"2027-02",280000);
 const changed=config.writeBudget(second,"2026-12",155000);
 assert.deepEqual(config.parseBudgets(changed),{"2026-12":155000,"2027-02":280000});
 assert.deepEqual(config.parseBudgets(config.writeBudget(changed,"2026-12",null)),{"2027-02":280000});
 assert.throws(()=>config.writeBudget(changed,"2026-13",100),/无效/);
 assert.throws(()=>config.writeBudget(changed.replace("1550.00","oops"),"2026-12",100),/金额/);
});

test("消费评价使用可读正文，未评价不加字段，备注中的同名文本不产生评价",()=>{
 const records=[record("a",{review:"worth",note:"[不值得]"}),record("b",{review:"regret",note:""}),record("c",{note:"[不值得]"}),record("d",{review:"regret",note:"购物"})];
 const md=model.write("# 日记", {records});
 assert.match(md,/ · \[不值得\] <!--/);
 assert.deepEqual(model.read(md).records,records);
 const edited=md.replace(" · [不值得] <!-- daily-life-log:expense:id b"," · [值得] <!-- daily-life-log:expense:id b");
 assert.equal(model.read(edited).records[1].review,"worth");
 assert.throws(()=>model.changeRecord(edited,{...records[1],review:"worth"},records[1]),/外部修改/);
});
