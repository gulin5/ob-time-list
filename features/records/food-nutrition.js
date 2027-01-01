"use strict";
const seed = require("./food-nutrition-data");
const NUTRIENTS = [
  ["热量","kcal",1000],["蛋白质","g",100],["脂肪","g",100],
  ["碳水","g",100],["膳食纤维","g",100],["钙","mg",100000],
  ["铁","mg",100000],["钠","mg",100000],["维生素C","mg",100000],
  ["维生素A","μg RAE",100000000],["维生素D","μg",100000000],
];
const HEAD = ["食物","状态","别名",...NUTRIENTS.map(([name,unit])=>name+"("+unit+")"),"来源"];
const normalize = value => String(value??"").normalize("NFKC").trim().toLowerCase();
function defaults(){
  return seed.map(([name,state,aliases,id,description,...numbers])=>({
    name,state,aliases:[...aliases],numbers:[...numbers],
    source:"USDA SR Legacy · FDC "+id+" · "+description,
  }));
}
function splitRow(line){
  const text=line.trim();
  if(!text.startsWith("|")||!text.endsWith("|"))return null;
  return text.slice(1,-1).split("|").map(cell=>cell.trim());
}
function parse(markdown){
  const text=String(markdown??"");
  if(text.length>1000000)throw Error("营养库过大，请缩小至 1 MB 以内");
  const lines=text.split(/\r?\n/);
  const start=lines.findIndex(line=>JSON.stringify(splitRow(line))===JSON.stringify(HEAD));
  if(start<0)throw Error("找不到营养库表头，请保留模板列名");
  const divider=splitRow(lines[start+1]||"");
  if(!divider||divider.length!==HEAD.length||divider.some(cell=>!/^:?-{3,}:?$/.test(cell)))throw Error("营养库表格分隔行不正确");
  const result=[],seen=new Set();
  for(let i=start+2;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line)break;
    const cells=splitRow(line);
    if(!cells)break;
    if(cells.length!==HEAD.length)throw Error("营养库第 "+(i+1)+" 行列数不正确");
    const [name,state,alias,...fields]=cells,source=fields.pop();
    if(!name||!state||!source)throw Error("营养库第 "+(i+1)+" 行须注明食物、状态和数据来源");
    const key=normalize(name);
    if(seen.has(key))throw Error("营养库食物名称重复："+name);
    seen.add(key);
    const numbers=fields.map((value,j)=>{
      if(value===""||value==="—"||value==="-")return null;
      if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))throw Error(name+"的"+NUTRIENTS[j][0]+"应填写数值或留空");
      const n=Number(value);
      if(!Number.isFinite(n)||n<0||n>NUTRIENTS[j][2])throw Error(name+"的"+NUTRIENTS[j][0]+"超出每 100g 合理范围，请核对单位");
      return n;
    });
    result.push({name,state,aliases:[...new Set(alias.split(/[、，,]/).map(s=>s.trim()).filter(Boolean))],numbers,source});
    if(result.length>1000)throw Error("营养库最多支持 1000 条食物参考");
  }
  return result;
}
function template(rows=defaults()){
  const row=cells=>"| "+cells.join(" | ")+" |";
  const field=value=>String(value??"").replace(/[|\r\n]/g," ");
  const heading=[
    "# 食物营养库",
    "",
    "本表为每 100 g 可食部的营养参考值，不代表一次用餐实际摄入。生熟、加工状态、配方和用油不同会有差异。未知数据留空，0 表示来源明确记录为零。",
    "保留表头和列顺序；可添加、编辑或删除食物行，别名用顿号分隔，名称区分不同生熟状态。注明数据来源。文档存在时以此表为准；未创建时使用内置参考。",
    "内置来源：USDA FoodData Central SR Legacy (April 2018)，CC0。https://fdc.nal.usda.gov/download-datasets/",
    "总结页营养来源筛选门槛（每 100g，仅作参考）：" + SOURCE_THRESHOLDS.map(item=>item.name+" ≥ "+item.minimum+" "+item.unit).join("、") + "。不代表摄入量或是否达标。",
    "",
    row(HEAD), row(HEAD.map(()=>"---")),
  ];
  for(const item of rows)heading.push(row([item.name,item.state,item.aliases.join("、"),...item.numbers,item.source].map(field)));
  return heading.join("\n")+"\n";
}
function recordedMatches(rows,words){
  const exact=new Set((words||[]).map(normalize));
  return rows.filter(row=>exact.has(normalize(row.name))||row.aliases.some(alias=>exact.has(normalize(alias))));
}
function search(rows,query,recorded=[]){
  const text=normalize(query);
  const priority=new Set(recordedMatches(rows,recorded).map(row=>row.name));
  return rows.filter(row=>!text||[row.name,...row.aliases].some(word=>normalize(word).includes(text)))
    .sort((a,b)=>Number(priority.has(b.name))-Number(priority.has(a.name)));
}
// Transparent, conservative screening cutoffs for finding reference nutrient
// sources. These are NOT dietary targets, legal nutrient-content claims or
// a diagnosis. No portion size is assumed and no nutrients are summed.
const SOURCE_THRESHOLDS = [
  [1,5],[3,15],[2,5],[4,2.5],[5,80],[6,1.5],[8,10],[9,90],[10,1],
].map(([index,minimum])=>({index,minimum,name:NUTRIENTS[index][0],unit:NUTRIENTS[index][1]}));

function sourceSummary(rows,words,entries=[]){
  const names = new Map(), aliases = new Map();
  for (const row of rows) {
    names.set(normalize(row.name),row);
    for(const alias of row.aliases) {
      const key=normalize(alias);
      const matches=aliases.get(key)||[];
      matches.push(row);aliases.set(key,matches);
    }
  }
  const tokens=new Set((words||[]).map(normalize).filter(Boolean));
  // Exact recorded custom food names can supplement the builtin classifier.
  // Avoid scanning unknown prose for incidental substrings in the nutrition table.
  for(const raw of entries)for(const part of String(raw??"").normalize("NFKC").split(/[\s、,，。；;！!？?+＋/|]+/)){
    const term=normalize(part);
    if(names.has(term)||aliases.has(term))tokens.add(term);
  }
  const matched=[];
  for(const word of tokens){
    const exact=names.get(word);
    const options=exact?[exact]:(aliases.get(word)||[]);
    if(options.length)matched.push(options);
  }
  // If the food name could refer to more than one preparation, require every
  // available matching preparation to clear the cutoff; null never counts as 0.
  const sources=SOURCE_THRESHOLDS.filter(({index,minimum})=>matched.some(options=>
    options.every(row=>Number.isFinite(row.numbers[index])&&row.numbers[index]>=minimum)));
  return {sources,matched:matched.length,unmatched:tokens.size-matched.length};
}

module.exports = { NUTRIENTS, SOURCE_THRESHOLDS, defaults, parse, template, recordedMatches, search, sourceSummary };
