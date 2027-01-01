"use strict";

// Local, deliberately conservative text matching. It counts named foods, not
// servings or grams. Ambiguous meal names are not treated as ingredients.
const GROUPS = [
  ["谷薯类","#b49b6c","米饭 糙米 黑米 燕麦 麦片 小米粥 白粥 粥 面条 山药面 拉面 米粉 米线 河粉 粉条 馒头 花卷 面包 牛奶面包 黑麦面包 全麦面包 吐司 玉米 红薯 紫薯 土豆 马铃薯 山药 芋头 荞麦 全谷物 主食"],
  ["蔬菜","#6e9a81","蔬菜 青菜 绿叶菜 小白菜 白菜 大白菜 油麦菜 生菜 菠菜 西兰花 花菜 菜花 芥蓝 芹菜 黄瓜 西红柿 番茄 茄子 西葫芦 胡萝卜 白萝卜 萝卜 洋葱 青椒 彩椒 辣椒 豆角 四季豆 扁豆 荷兰豆 西芹 木耳 香菇 蘑菇 金针菇 平菇 海带 紫菜 莲藕 南瓜 冬瓜 苦瓜 丝瓜 韭菜 豆芽"],
  ["水果","#cf9886","水果 苹果 香蕉 梨子 雪梨 橙子 橘子 桔子 柚子 葡萄 草莓 蓝莓 树莓 猕猴桃 奇异果 芭乐 番石榴 桃子 樱桃 荔枝 龙眼 西瓜 哈密瓜 甜瓜 火龙果 芒果 菠萝 凤梨 石榴 牛油果 柿子"],
  ["肉禽类","#b88879","鸡肉 鸡胸肉 鸡腿 鸡翅 鸡排 鸭肉 鸭腿 鹅肉 猪肉 猪排 排骨 牛肉 牛排 羊肉 里脊 瘦肉 五花肉 肉片 肉丝 肉末 火腿 香肠 培根 烤鸡 炖鸡 烧鸡 肉类 肉禽"],
  ["鱼虾贝类","#7a9cae","鱼肉 鱼片 鱼排 鲤鱼 鲫鱼 鲈鱼 鲑鱼 三文鱼 带鱼 鳕鱼 金枪鱼 鲅鱼 烤鱼 清蒸鱼 红烧鱼 虾仁 大虾 小虾 鲜虾 海虾 虾肉 龙虾 螃蟹 蟹肉 扇贝 生蚝 牡蛎 蛤蜊 鱿鱼 章鱼 贝类 鱼虾 烤虾"],
  ["蛋类","#c5aa72","鸡蛋 鸭蛋 鹌鹑蛋 水煮蛋 煮蛋 煎蛋 荷包蛋 炒蛋 蒸蛋 茶叶蛋 蛋花 蛋清 鸡蛋白 蛋黄 蛋类"],
  ["奶类","#9c9dbb","牛奶 脱脂奶 全脂奶 鲜奶 纯奶 酸奶 奶酪 芝士 奶粉 羊奶 奶制品 奶类"],
  ["豆类","#88a69c","豆腐 北豆腐 嫩豆腐 冻豆腐 豆腐脑 豆皮 豆干 腐竹 豆浆 黄豆 黑豆 红豆 绿豆 鹰嘴豆 毛豆 豌豆 豆制品 豆类"],
  ["坚果种子","#a79583","坚果 核桃 杏仁 腰果 榛子 松子 开心果 巴旦木 夏威夷果 花生 瓜子 南瓜籽 芝麻 奇亚籽 亚麻籽"],
  ["零食与饮料","#c69ea0","蛋糕 鸡蛋糕 蛋黄酥 蛋挞 饼干 牛奶饼干 薯片 巧克力 糖果 牛奶糖 冰淇淋 雪糕 奶茶 奶盖茶 可乐 汽水 果汁 橙汁 甜饮 果冻 布丁 零食"],
];
// Prefer whole compound names over their misleading substrings.
const IGNORE = "鱼香 鸡精 牛奶味 草莓味 香蕉味 芒果味 苹果味 蛋白粉 蛋白质 椰奶 燕麦奶 杏仁奶 豆奶粉 蔬菜汁 苹果醋 花生油 芝麻油 亚麻籽油".split(" ");
const lookup = new Map();
for(const [label,color,words] of GROUPS) for(const word of words.split(" ")) lookup.set(word,{label,color,word});
for(const word of IGNORE) lookup.set(word,null);
const lexicon = [...lookup.keys()].sort((a,b)=>b.length-a.length);
const startsNegated = /^(?:没吃(?:到)?|没有吃|没喝|不吃|不喝|未吃|未喝|没有|无(?!糖|盐|油|脂|添加|乳糖|麸质))/;
function classifyFood(text){
  const hits=new Map();
  const parts=String(text??"").normalize("NFKC").split(/[\s、,，。；;！!？?+＋/|\n\r]+/).filter(Boolean);
  for(const part of parts){
    // Omit explicitly negated clauses rather than treating missing foods as eaten.
    if(startsNegated.test(part))continue;
    const indexOfNegation=part.search(/(?:没吃|没有吃|没喝|不吃|不喝|未吃|未喝)/);
    const literal=indexOfNegation>0?part.slice(0,indexOfNegation):part;
    // A single, unambiguous food name can be used on its own.
    const singles={奶:["奶类","#9c9dbb","奶"],蛋:["蛋类","#c5aa72","蛋"],鱼:["鱼虾贝类","#7a9cae","鱼"],虾:["鱼虾贝类","#7a9cae","虾"],肉:["肉禽类","#b88879","肉"],梨:["水果","#cf9886","梨"]};
    const exact=Object.hasOwn(singles,literal)?singles[literal]:null;
    if(exact){hits.set(exact[2],{label:exact[0],color:exact[1],word:exact[2]});continue;}
    for(let i=0;i<literal.length;){
      const word=lexicon.find(word=>literal.startsWith(word,i));
      if(!word){i++;continue;}
      const hit=lookup.get(word);
      if(hit)hits.set(word,hit);
      i+=word.length;
    }
  }
  return [...hits.values()];
}

function aggregateFood(entries){
  const groups=new Map();
  let described=0,recognized=0;
  for(const entry of entries){
    const text=String(entry??"").trim();
    if(!text)continue;
    described++;
    const hits=classifyFood(text);
    if(!hits.length)continue;
    recognized++;
    const labels=new Set();
    for(const hit of hits){
      const row=groups.get(hit.label)||{label:hit.label,color:hit.color,value:0,words:new Map()};
      if(!labels.has(hit.label)){row.value++;labels.add(hit.label);}
      row.words.set(hit.word,(row.words.get(hit.word)||0)+1);
      groups.set(hit.label,row);
    }
  }
  const words=[...new Set([...groups.values()].flatMap(row=>[...row.words.keys()]))];
  const categories=GROUPS.filter(([label])=>groups.has(label)).map(([label])=>{
    const row=groups.get(label);
    const examples=[...row.words].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,3).map(([word])=>word);
    return {label:row.label,color:row.color,value:row.value,examples};
  });
  return {entries:entries.length,described,recognized,unclassified:described-recognized,missing:entries.length-described,categories,words};
}
// Percentage share of category occurrences, not per-meal coverage. Use
// largest remainders so integer display values total exactly 100%.
function categoryShares(rows){
  const total=rows.reduce((sum,row)=>sum+row.value,0);
  if(!total)return [];
  const scaled=rows.map((row,index)=>{
    const exact=row.value/total*100,percent=Math.floor(exact);
    return {row,index,percent,remainder:exact-percent};
  });
  const left=100-scaled.reduce((sum,row)=>sum+row.percent,0);
  for(const row of [...scaled].sort((a,b)=>b.remainder-a.remainder||a.index-b.index).slice(0,left))row.percent++;
  return scaled.map(({row,percent})=>({...row,percent}));
}
module.exports = { classifyFood, aggregateFood, categoryShares };
