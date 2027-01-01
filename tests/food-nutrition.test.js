const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const n=require("../features/records/food-nutrition");
test("小型 USDA 参考库保留明确生熟状态、数据来源和未知值",()=>{
 const rows=n.defaults();
 assert.equal(rows.length,99);
 assert.ok(fs.statSync(path.join(__dirname,"../features/records/food-nutrition-data.js")).size<20000);
 const broccoli=n.search(rows,"西兰花");
 assert.equal(broccoli.length,2);
 assert.match(broccoli[0].source,/FDC 170379 · Broccoli, raw/);
 assert.match(broccoli[1].state,/水煮/);
 assert.equal(broccoli[0].numbers[0],34);
 assert.equal(broccoli[0].numbers[1],2.82);
 assert.equal(broccoli[0].numbers[8],89.2);
 assert.equal(n.search(rows,"米饭")[0].numbers[0],130);
 assert.equal(n.search(rows,"米饭")[0].numbers[4],null);
 assert.equal(n.search(rows,"牛奶（脱脂）").length,1);
 assert.deepEqual(n.search(rows,"胡编菜名"),[]);
 assert.equal(n.search(rows,"",["西兰花"])[0].name,"西兰花（生）");
 assert.deepEqual(n.parse(n.template()),rows);
});
test("普通 Markdown 文件中可增加、修改、删除参考食物，允许未知与明确为零",()=>{
 const rows=[{name:"测试食物",state:"熟",aliases:["测试别名"],numbers:[10,2,0,1,null,null,null,null,null,null,null],source:"示例来源"}];
 const text=n.template(rows);
 assert.deepEqual(n.parse(text),rows);
 assert.equal(n.search(n.parse(text),"测试别名")[0].name,"测试食物");
 assert.deepEqual(n.parse(n.template([])),[]);
 assert.throws(()=>n.parse(text.replace("测试食物 | 熟","测试食物 | ")),/注明/);
 assert.throws(()=>n.parse(text.replace("| 10 | 2 |","| 错误 | 2 |")),/数值/);
 assert.throws(()=>n.parse(text.replace("| 10 | 2 |","| 10 | 200 |")),/范围/);
 assert.throws(()=>n.parse(n.template([...rows,...rows])),/重复/);
 assert.throws(()=>n.parse("a".repeat(1000001)),/过大/);
});

test("总结依据真实营养参考筛选来源，不把多个生熟候选或未知值当成实际营养摄入",()=>{
 const rows=n.defaults();
 const results=n.sourceSummary(rows,["鸡蛋","米饭","牛奶","西兰花","盒饭"]);
 const sources=results.sources.map(row=>row.name);
 for(const name of ["蛋白质","脂肪","碳水","膳食纤维","钙","维生素C"])assert.ok(sources.includes(name),name);
 assert.equal(results.matched,4);
 assert.equal(results.unmatched,1);
 assert.deepEqual(n.sourceSummary(rows,["盒饭"]).sources,[]);
 const custom=[
  {name:"食材A（生）",aliases:["食材A"],numbers:[0,8,0,0,0,0,2,0,20,null,null]},
  {name:"食材A（熟）",aliases:["食材A"],numbers:[0,6,0,0,0,0,null,0,8,null,null]},
 ];
 // Raw/cooked ambiguity doesn't allow choosing the more favorable reference.
 assert.deepEqual(n.sourceSummary(custom,[],["食材A"]).sources.map(row=>row.name),["蛋白质"]);
 assert.deepEqual(n.sourceSummary(custom,[],["食材A（生）"]).sources.map(row=>row.name),["蛋白质","铁","维生素C"]);
 assert.equal(n.sourceSummary(custom,[],["没有吃食材A"]).matched,0);
});
