const {test}=require("node:test");
const assert=require("node:assert/strict");
const model=require("../features/records/record-analysis");
const dates=["2026-12-01","2026-12-02","2026-12-03","2026-12-04"];
test("运动饮食按真实记录与覆盖率统计，旧运动备用、全天与单次不相加、空值不计零",()=>{
 const ex=new Map([[dates[0],{records:[{project:"步行",minutes:15},{project:"步行",minutes:20}],activity:{steps:0}}],[dates[1],{records:[],activity:{steps:3000}}],[dates[2],{error:"bad",activityError:"bad"}]]);
 const life={
  [dates[0]]:{exercise:{type:"旧运动",minutes:99},meals:{breakfast:{source:"home",quality:"balanced",calories:0},lunch:{source:"canteen",quality:"lowVeg",calories:500},dinner:{source:"skip"}},waterEntries:[{ml:250}],bowelTimes:[""]},
  [dates[1]]:{exercise:{type:"泰拳",minutes:30},meals:{breakfast:{source:"out",quality:"",calories:undefined}},waterEntries:[{ml:500}]}
 };
 const d=model.exerciseDiet(dates,ex,date=>life[date]||{});
 assert.equal(d.minutes,65);assert.equal(d.sessions,3);assert.equal(d.trainingDays,2);
 assert.equal(d.stepDays,2);assert.equal(d.steps,3000);assert.equal(d.exerciseErrors,1);assert.equal(d.activityErrors,1);
 assert.equal(d.meals,4);assert.equal(d.rated,2);assert.equal(d.balanced,1);assert.equal(d.possibleMeals,12);
 assert.equal(d.calorieMeals,2);assert.equal(d.calories,500);assert.equal(d.fullDays,1);assert.equal(d.fullCalories,500);

 assert.deepEqual(d.waterDaily.map(day=>day.amount),[250,500,null,null]);

});
test("消费分类与每日累计基于同一金额快照，分开固定支出和普通消费",()=>{
 const row=(id,cents,category)=>({id,cents,category,note:""});
 const map=new Map([[dates[0],{exists:true,records:[row("fixed-r-2026-12-01",100,"交通"),row("m",235,"餐饮")]}],[dates[1],{exists:true,records:[],skipped:["fixed-r-2026-12-02"]}],[dates[2],{error:"fail"}]]);
 const d=model.expenses(dates,map);
 assert.equal(d.total,335);assert.equal(d.fixed,100);assert.equal(d.variable,235);assert.equal(d.days,2);assert.equal(d.errors,1);
 assert.deepEqual(d.daily.map(row=>row.amount),[335,0,null,null]);
 assert.deepEqual(d.categories.map(row=>row.label),["餐饮","交通"]);assert.equal(d.categories.reduce((sum,row)=>sum+row.value,0),d.total);
});

test("同期比较截取相同日数，不把无记录或读取失败当成零消费",()=>{
 const cur=["2026-12-01","2026-12-02","2026-12-03"],prev=["2026-11-01","2026-11-02"];
 const row=(id,cents,category)=>({id,cents,category,note:""}),snapshots=new Map([[cur[0],{exists:true,records:[row("a",400,"交通")]}],[cur[2],{exists:true,records:[row("excluded",999,"其他")]}],[prev[0],{exists:true,records:[row("b",700,"交通"),row("c",100,"餐饮")]}]]);
 const d=model.expenseComparison(cur,prev,snapshots);
 assert.equal(d.days,2);assert.equal(d.delta,-400);assert.deepEqual(d.changes,[{label:"交通",delta:-300},{label:"餐饮",delta:-100}]);
 assert.deepEqual(d.currentSeries.map(x=>x.amount),[400,null]);assert.deepEqual(d.previousSeries.map(x=>x.amount),[800,null]);
 assert.equal(model.expenseComparison(cur,prev,new Map([[cur[0],snapshots.get(cur[0])]])).delta,null);
 snapshots.set(prev[1],{error:"bad"});assert.equal(model.expenseComparison(cur,prev,snapshots).comparable,false);
});

test("每日预算按月份实际天数计算，超额比较整数分，缺失数据不判定",()=>{
 assert.equal(model.dailyBudget(310000,31),10000);assert.equal(model.dailyBudget(280000,28),10000);
 assert.equal(model.dailyBudget(10000,31),322);
 assert.deepEqual(model.budgetStatus(10001,310000,31),{limit:10000,over:true,difference:1});
 assert.deepEqual(model.budgetStatus(10000,310000,31),{limit:10000,over:false,difference:0});
 assert.equal(model.budgetStatus(null,310000,31),null);
 assert.equal(model.budgetStatus(10000,null,31),null);
});

test("按实际饮食文字归纳类别，含加餐；同一记录同类只计一次，未知和空内容不推断",()=>{
 const life={
  [dates[0]]:{meals:{breakfast:{source:"home",food:"牛奶、鸡蛋、黑麦面包、酸奶"},lunch:{source:"canteen",food:"盒饭"},dinner:{source:"home",food:"小白菜、豆腐、米饭"}},snacks:[{food:"猕猴桃、芭乐"}]},
  [dates[1]]:{meals:{breakfast:{source:"home",food:"牛奶和鸡蛋"},lunch:{source:"out",food:""},dinner:{source:"skip",food:"牛肉"}},snacks:[{food:"烤虾、虾仁"}]},
  [dates[2]]:{meals:{lunch:{source:"home",food:"鱼香茄子，鸡蛋糕、奶茶，没吃牛肉"}}}
 };
 const d=model.exerciseDiet(dates,new Map(),date=>life[date]||{});
 assert.equal(d.food.entries,8);
 assert.equal(d.food.described,7);
 assert.equal(d.food.recognized,6);
 assert.equal(d.food.unclassified,1);
 assert.equal(d.food.missing,1);
 const counts=Object.fromEntries(d.food.categories.map(row=>[row.label,row.value]));
 assert.deepEqual(counts,{"谷薯类":2,"蔬菜":2,"水果":1,"鱼虾贝类":1,"蛋类":2,"奶类":2,"豆类":1,"零食与饮料":1});
 assert.ok(d.food.categories.find(row=>row.label==="奶类").examples.includes("牛奶"));
 assert.equal(d.food.categories.some(row=>row.label==="肉禽类"),false);
});

test("不把菜名中的调味词、零食或否定描述当作食材，也不推断模糊食物",()=>{
 const {classifyFood,aggregateFood}=require("../features/records/food-classification");
 const groups=text=>[...new Set(classifyFood(text).map(row=>row.label))];
 assert.deepEqual(groups("盒饭；便当；外卖；食堂；constructor"),[]);
 assert.deepEqual(groups("鱼香茄子、奶茶、鸡蛋糕、没有吃鸡腿"),["蔬菜","零食与饮料"]);
 assert.deepEqual(groups("牛奶面包，燕麦奶，亚麻籽油"),["谷薯类"]);
 assert.deepEqual(groups("鸡蛋没吃牛肉"),["蛋类"]);
 assert.deepEqual(groups("无糖酸奶、无盐豌豆"),["奶类","豆类"]);
 assert.deepEqual(groups("鱼"),["鱼虾贝类"]);
 assert.equal(aggregateFood(["牛奶 牛奶 酸奶"]).categories[0].value,1);
 assert.equal(aggregateFood(["牛奶 牛奶 酸奶"]).categories[0].examples.length,2);
});

test("食物类别占比基于各类次数总和，整数显示合计 100%，无记录不绘制",()=>{
 const {categoryShares}=require("../features/records/food-classification");
 assert.deepEqual(categoryShares([{label:"肉禽类",value:1},{label:"奶类",value:1}]).map(row=>row.percent),[50,50]);
 assert.deepEqual(categoryShares([{label:"A",value:1},{label:"B",value:1},{label:"C",value:1}]).map(row=>row.percent),[34,33,33]);
 assert.deepEqual(categoryShares([]),[]);
});
