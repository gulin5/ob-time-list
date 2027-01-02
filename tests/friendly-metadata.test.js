const {test}=require('node:test');const assert=require('node:assert/strict');
const f=require('../features/records/friendly-metadata');
const exercise=require('../features/records/exercise-model');
const expense=require('../features/records/expense-model');
const record={id:'exercise-one',project:'健身',minutes:60,content:'跑步',details:'',tags:['有氧'],measurements:[{name:'重量',value:19,unit:'kg'}]};
const skipped='fixed-1-2027-01-02';
const spent={id:'expense-one',category:'餐饮',cents:1480,note:'午饭'};
const runtime='<!-- time-list-runtime:{"activePomodoro":null,"dismissedHabitTasks":["阅读"]} -->';
function fixture(){return expense.write(exercise.writeRecords('# 2027-01-02\n\n正文，不要改。\n',[record]),{records:[spent],skipped:[skipped]})+'\n'+runtime+'\n\n其他内容\n';}
test('原生文末补充信息整合各类 JSON，展开为明文，完整保留记录',()=>{
 const raw=fixture(),folded=f.fold(raw);
 assert.ok(f.equivalent(folded,raw));
 assert.equal(f.fold(folded),folded);
 assert.equal(f.ranges(folded).length,1);
 for(const name of ["运动记录索引","已跳过固定消费","计时与任务附加信息"])assert.ok(folded.includes(name));
 assert.match(folded,/> \[!time-list-metadata\]- 补充信息/);
 const appendix=folded.slice(f.ranges(folded)[0].from);assert.ok(!appendix.includes("<!--"));assert.ok(!appendix.includes("\"records\""));
 assert.equal(exercise.readRecords(folded)[0].id,record.id);
 assert.deepEqual(exercise.readRecords(folded),exercise.readRecords(raw));
 assert.deepEqual(expense.read(folded),expense.read(raw));
 assert.ok(folded.includes('\n\n其他内容\n'));
});
test('已有折叠日记继续编辑运动、支出，稳定ID、跳过状态和其他正文不丢失',()=>{
 const folded=f.fold(fixture());
 let changed=exercise.changeRecord(folded,{...record,minutes:65},exercise.readRecords(folded)[0]);
 assert.equal(exercise.readRecords(changed)[0].minutes,65);
 assert.equal(exercise.readRecords(changed)[0].id,record.id);
 assert.equal(f.ranges(changed).length,1);
 changed=expense.changeRecord(changed,{...spent,cents:1500},expense.read(changed).records[0]);
 assert.equal(expense.read(changed).records[0].cents,1500);
 const fixed={id:skipped,category:'生活',cents:500,note:'固定'};
 assert.equal(expense.ensureRecurring(changed,[fixed]),changed);
 assert.ok(f.equivalent(changed,f.unpack(changed).text));
 assert.ok(f.unpack(changed).text.includes("dismissedHabitTasks"));
 assert.ok(changed.includes('正文，不要改。'));
});
test('旧格式默认保留；启用后只包装实际变更的格式，混用时继续维护折叠格式',()=>{
 const raw=fixture();
 const update=x=>x.replace('其他内容','编辑后');
 assert.equal(f.update(raw,update,false),update(raw));
 assert.equal(f.update(raw,x=>x,true),raw);
 assert.ok(f.equivalent(f.update(raw,update,true),update(raw)));
 const folded=f.fold(raw);
 assert.ok(f.equivalent(f.update(folded,update,false),update(raw)));
});
test('代码示例、用户自定义注释、错误 JSON、CRLF 全部安全处理',()=>{
 const raw=fixture().replace(/\n/g,'\r\n');
 assert.ok(f.equivalent(f.fold(raw),raw));
 const example='```markdown\n'+fixture()+'\n```\n';assert.equal(f.fold(example),example);
 const quoted='> ```markdown\n> '+runtime+'\n> ```\n';assert.equal(f.fold(quoted),quoted);
 const invalid='<!-- daily-life-log:expenses:skipped BAD -->\n';assert.throws(()=>f.fold(invalid),/补充信息格式损坏/);
 const custom='<!-- 我的注释 -->\n';assert.equal(f.fold(custom),custom);
 const damaged=f.fold(fixture()).replace('项目：','错误项目：');
 assert.throws(()=>f.unpack(damaged),/补充信息格式损坏/);
 assert.throws(()=>exercise.changeRecord(damaged,record,null),/补充信息格式损坏/);
});

test('可读补充信息保留计时精确时间、任意文字和嵌套旧字段，不包含 JSON 原文',()=>{
 const raw='正文\n\n<!-- time-list-runtime:'+JSON.stringify({activePomodoro:{id:'timer-1',taskId:'task-1',startedAt:1798876800123,pausedAt:null,pausedMs:123,isPaused:false},dismissedHabitTasks:['阅读','特殊「符号」&\n次行'],other:{'自定义：字段':['1',true,null,0]}}).replace(/</g,'\\u003c')+' -->\n';
 const folded=f.fold(raw);assert.ok(f.equivalent(raw,folded));assert.equal(f.fold(folded),folded);
 assert.match(folded,/开始时间（UTC）：\d{4}-\d{2}-\d{2} /);assert.match(folded,/已暂停：否/);
 assert.ok(!folded.includes('<!--'));assert.ok(!folded.includes('"activePomodoro"'));
});
test('仅跳过固定消费没有消费明细，旧边界、混合格式也可恢复，不增加重复支出',()=>{
 const original='<!-- daily-life-log:expenses:start -->\n<!-- daily-life-log:expenses:skipped ["fixed-1-2027-01-02"] -->\n<!-- daily-life-log:expenses:end -->\n';
 const folded=f.fold(original);assert.ok(f.equivalent(original,folded));assert.deepEqual(expense.read(folded).skipped,[skipped]);
 const justSkip=expense.write('',{records:[],skipped:[skipped]});const modern=f.fold(justSkip);
 assert.ok(f.equivalent(modern,justSkip));assert.deepEqual(expense.read(modern).skipped,[skipped]);
 assert.ok(f.equivalent(f.fold(modern),modern));
 const oldWrapper='> [!time-list-metadata]- 已跳过固定消费（1 项）\n> <!-- daily-life-log:expenses:skipped ["fixed-1-2027-01-02"] -->\n';
 assert.deepEqual(expense.read(f.fold(oldWrapper)).skipped,[skipped]);
});

test('普通运动附加信息只保留单行匹配索引，不重复正文和空字段',()=>{
 const raw=fixture(),folded=f.fold(raw),box=folded.slice(f.ranges(folded)[0].from);
 assert.match(box,/运动记录索引/);assert.match(box,/项目：「健身」 · 时长：60 分钟 · 编号：「exercise-one」 · 校验：/);
 assert.doesNotMatch(box,/数据版本|记录列表|内容：（空）|详情：（空）|跑步|有氧/);
 assert.deepEqual(exercise.readRecords(raw),exercise.readRecords(folded));assert.ok(f.equivalent(raw,folded));
 const oldExercise={version:2,records:[{id:'exercise-one',project:'健身',minutes:60,content:'旧备注',details:'其他',sig:'old',hour:'08'}]};
 const oldRaw='# 旧数据\n\n<!-- daily-life-log:exercise:data '+JSON.stringify(oldExercise)+' -->\n';
 const oldFolded=f.fold(oldRaw);assert.match(oldFolded,/运动记录附加信息/);assert.ok(f.equivalent(oldRaw,oldFolded));
});
