"use strict";
// One native, collapsed, readable appendix. Its structured bullet list is the
// only stored representation; old JSON is reconstructed only in memory.
const CALLOUT="time-list-metadata";
const HEADER=/^> \[!time-list-metadata\](?:[+-])?(?:\s+.*)?$/i;
const TYPES={exercise:{prefix:"daily-life-log:exercise:data ",label:"运动记录附加信息"},skipped:{prefix:"daily-life-log:expenses:skipped ",label:"已跳过固定消费"},runtime:{prefix:"time-list-runtime:",label:"计时与任务附加信息"}};
const LABELS={version:"数据版本",records:"记录列表",id:"记录编号",project:"运动项目",minutes:"时长（分钟）",content:"内容",details:"详情",sig:"记录校验值",hour:"运动时间（小时）",tags:"训练选项",measurements:"训练指标",segments:"训练部位",metrics:"运动数据",name:"名称",value:"数值",unit:"单位",sets:"组数",movement:"动作",weight:"重量",reps:"次数",steps:"步数",distance:"距离",calories:"活动热量",activePomodoro:"当前计时",dismissedHabitTasks:"已略过的习惯任务",taskId:"任务编号",startedAt:"开始时间（UTC）",pausedAt:"暂停时间（UTC）",pausedMs:"累计暂停（毫秒）",isPaused:"已暂停"};
const KEYS=Object.fromEntries(Object.entries(LABELS).map(([k,v])=>[v,k]));
function fail(){throw Error("日记补充信息格式损坏，请展开核对；未覆盖原记录");}
function valid(kind,value){
 if(kind==="exercise")return value?.version===2&&Array.isArray(value.records)&&value.records.every(r=>r&&typeof r.id==="string"&&typeof r.project==="string"&&Number.isFinite(r.minutes));
 if(kind==="skipped")return Array.isArray(value)&&value.every(id=>typeof id==="string"&&/^fixed-.+-\d{4}-\d{2}-\d{2}$/.test(id));
 return value&&typeof value==="object"&&!Array.isArray(value)&&(Object.hasOwn(value,"activePomodoro")||Object.hasOwn(value,"dismissedHabitTasks"));
}
function comment(line){
 const match=/^<!-- (daily-life-log:exercise:data |daily-life-log:expenses:skipped |time-list-runtime:)(.*?) -->$/.exec(line);if(!match)return null;
 const kind=Object.keys(TYPES).find(k=>TYPES[k].prefix===match[1]);
 try{const value=JSON.parse(match[2]);if(!valid(kind,value))return null;return {kind,value};}catch{return null;}
}
function describe(line){const item=comment(line);return item?TYPES[item.kind].label:null;}
function scan(markdown){
 const lines=String(markdown).match(/[^\n]*\n|[^\n]+$/g)||[];let offset=0,fence="",frontmatter=false;
 return lines.map((raw,i)=>{const text=raw.replace(/\r?\n$/,""),trimmed=text.trim(),from=offset;offset+=raw.length;
  if(i===0&&trimmed==="---")frontmatter=true;
  const marker=/^\s*(`{3,}|~{3,})/.exec(trimmed.replace(/^(?:>\s*)+/,""))?.[1],masked=frontmatter||Boolean(fence)||Boolean(marker);
  if(frontmatter){if(i>0&&/^(---|\.\.\.)$/.test(trimmed))frontmatter=false;}else if(marker){if(!fence)fence=marker;else if(marker[0]===fence[0]&&marker.length>=fence.length)fence="";}
  return {text,raw,from,to:from+text.length,end:offset,masked};});
}
const nlOf=s=>s.includes("\r\n")?"\r\n":"\n";
function textEncode(value){return String(value).replace(/[&<>\\`*_#\[\]{}|「」：\r\n\t]/g,c=>`&#${c.codePointAt(0)};`);}
function textDecode(value){return value.replace(/&#(\d+);/g,(_m,n)=>{const code=Number(n);if(!Number.isInteger(code)||code>0x10ffff)fail();return String.fromCodePoint(code);});}
function labelFor(key){return Object.hasOwn(LABELS,key)?LABELS[key]:`其他字段「${textEncode(key)}」`;}
function keyFor(label){if(Object.hasOwn(KEYS,label))return KEYS[label];const m=/^其他字段「(.*)」$/.exec(label);if(!m)fail();return textDecode(m[1]);}
function scalar(val,key){if(val===null)return "无";if(typeof val==="boolean")return val?"是":"否";if(typeof val==="number"&&Number.isFinite(val)){
  if(["startedAt","pausedAt"].includes(key)&&Number.isSafeInteger(val)&&Math.abs(val)<=8640000000000000)return new Date(val).toISOString().replace("T"," ").replace("Z"," UTC");return String(val);
 }if(typeof val==="string"){
   if(key==="skippedRule"){const m=/^fixed-(.+)-(\d{4}-\d{2}-\d{2})$/.exec(val);if(m)return `规则编号「${textEncode(m[1])}」 · 日期 ${m[2]}`;}
   return val?`「${textEncode(val)}」`:"（空）";
 }fail();}
function decodeScalar(token,key){if(token==="无")return null;if(token==="是")return true;if(token==="否")return false;if(token==="（空）")return "";
 const fixed=/^规则编号「(.*)」 · 日期 (\d{4}-\d{2}-\d{2})$/.exec(token);if(fixed)return `fixed-${textDecode(fixed[1])}-${fixed[2]}`;
 const str=/^「(.*)」$/.exec(token);if(str)return textDecode(str[1]);
 if(["startedAt","pausedAt"].includes(key)&&/^(?:\d{4}|[+-]\d{6})-\d\d-\d\d[ T]\d\d:\d\d:\d\d\.\d{3}(?:Z| UTC)$/.test(token)){const n=Date.parse(token.replace(" UTC","Z").replace(" ","T"));if(Number.isFinite(n))return n;fail();}
 if(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(token)&&Number.isFinite(Number(token)))return Number(token);fail();}
function encodeNode(output,label,value,depth,key){const indent="  ".repeat(depth),head=`> ${indent}- ${label}：`;
 if(Array.isArray(value)){output.push(head+"列表");value.forEach((v,i)=>encodeNode(output,`第 ${i+1} 项`,v,depth+1,label===TYPES.skipped.label?"skippedRule":""));}
 else if(value&&typeof value==="object"){output.push(head+"详情");for(const [k,v] of Object.entries(value))encodeNode(output,labelFor(k),v,depth+1,k);}
 else output.push(head+scalar(value,key));}
// The ordinary v2 exercise payload contains matching keys only. Keep its
// human-facing form to one index line per session, not a second workout list.
// Nonstandard/older payloads use the general tree so nothing is discarded.
const EXERCISE_INDEX="运动记录索引";
const COMPACT_KEYS=["id","project","minutes","content","details","sig"];
function compactExercise(data){return Object.keys(data).join(",")==="version,records"&&data.version===2&&data.records.every(r=>Object.keys(r).join(",")===COMPACT_KEYS.join(",")&&r.content===""&&r.details===""&&typeof r.sig==="string");}
function encodeExerciseIndex(lines,data){lines.push(`> - **${EXERCISE_INDEX}**`);for(const r of data.records)lines.push(`>   - 项目：${scalar(r.project)} · 时长：${scalar(r.minutes)} 分钟 · 编号：${scalar(r.id)} · 校验：${scalar(r.sig)}`);}
function parseTree(lines){let i=0;
 // Expand the compact index directly into the exact legacy v2 shape.
 const indexHeader=`- **${EXERCISE_INDEX}**`;
 const index=lines.indexOf(indexHeader);let compact=null;
 if(index>=0){let end=index+1;const records=[];while(end<lines.length&&lines[end].startsWith("  - ")){const m=/^  - 项目：(「.*?」) · 时长：(.*?) 分钟 · 编号：(「.*?」) · 校验：(「.*?」|（空）)$/.exec(lines[end++]);if(!m)fail();records.push({id:decodeScalar(m[3],"id"),project:decodeScalar(m[1],"project"),minutes:decodeScalar(m[2],"minutes"),content:"",details:"",sig:decodeScalar(m[4],"sig")});}compact={version:2,records};if(!valid("exercise",compact))fail();lines=[...lines.slice(0,index),...lines.slice(end)];}
 lines=lines.map(line=>{const m=/^- \*\*(.*?)\*\*$/.exec(line);if(!m)return line;const kind=Object.keys(TYPES).find(k=>TYPES[k].label===m[1]);if(!kind)fail();return `- ${m[1]}：${kind==="skipped"?"列表":"详情"}`;});
 function read(depth,key){const line=lines[i++];const m=/^( *)- (.*?)：(.*)$/.exec(line||"");if(!m||m[1].length!==depth*2)fail();const label=m[2],token=m[3];
  if(token==="列表"){const value=[];while(i<lines.length&&lines[i].startsWith("  ".repeat(depth+1)+"- ")){const node=read(depth+1,"");if(node.label!==`第 ${value.length+1} 项`)fail();value.push(node.value);}return {label,value};}
  if(token==="详情"){const value=Object.create(null);while(i<lines.length&&lines[i].startsWith("  ".repeat(depth+1)+"- ")){const next=/^\s*- (.*?)：/.exec(lines[i]);if(!next)fail();const k=keyFor(next[1]);if(Object.hasOwn(value,k))fail();value[k]=read(depth+1,k).value;}return {label,value};}
  return {label,value:decodeScalar(token,key)};
 }
 const entries=compact?{exercise:compact}:{};while(i<lines.length){const node=read(0,"");const kind=Object.keys(TYPES).find(k=>TYPES[k].label===node.label);if(!kind||Object.hasOwn(entries,kind)||!valid(kind,node.value))fail();entries[kind]=node.value;}
 if(!Object.keys(entries).length)fail();return entries;
}
function legacyWrappers(markdown){let text=String(markdown);const lines=scan(text),ranges=[];for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked||!HEADER.test(line.text)||!lines[i+1]?.text.startsWith("> <!--"))continue;const next=lines[++i],payload=next.text.slice(2);if(!comment(payload))fail();ranges.push({from:line.from,to:next.to,text:payload,block:true});}for(const r of [...ranges].reverse())text=text.slice(0,r.from)+r.text+text.slice(r.to);return {text,ranges};}
function appendix(markdown){const lines=scan(markdown);let found=null;for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked||!HEADER.test(line.text))continue;if(lines[i+1]?.text.startsWith("> <!--"))continue;if(found)fail();const content=[];let j=i+1;while(j<lines.length&&!lines[j].masked&&lines[j].text.startsWith("> ")&&!/^>\s*\[!/.test(lines[j].text)){content.push(lines[j].text.slice(2));j++;}
  const entries=parseTree(content);if(!content.length)fail();const last=lines[j-1];found={from:line.from,to:last.to,end:last.end,entries,block:true};i=j-1;}
 return found;}
// Generated footer separators exist only to isolate internal markers. Remove
// one such blank immediately before a marker, never surrounding real text.
function extract(markdown){const lines=scan(markdown),data={};const remove=new Set();for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked)continue;const item=comment(line.text);if(!item){if(/^<!-- (?:daily-life-log:exercise:data |daily-life-log:expenses:skipped |time-list-runtime:)/.test(line.text))fail();continue;}if(Object.hasOwn(data,item.kind))fail();data[item.kind]=item.value;remove.add(i);if(i>0&&!lines[i-1].text.trim()&&!remove.has(i-1))remove.add(i-1);}
 return {body:lines.filter((_l,i)=>!remove.has(i)).map(l=>l.raw).join(""),data};}
function commentText(kind,value){const json=JSON.stringify(value).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/-/g,"\\u002d");return `<!-- ${TYPES[kind].prefix}${json} -->`;}
function addAtEnd(body,marker){const nl=nlOf(body);return body+(body.endsWith("\n")?nl:nl+nl)+marker+nl;}
function insertFooter(body,kind,value){const marker=commentText(kind,value),nl=nlOf(body);
 if(kind==="runtime")return addAtEnd(body,marker);
 const header=kind==="exercise"?"> [!time-list-exercise] 运动记录":"> [!time-list-expenses] 消费记录",lines=scan(body),hits=lines.flatMap((l,i)=>!l.masked&&l.text.trim()===header?[i]:[]);
 if(hits.length>1)fail();if(!hits.length){
  const start=`<!-- daily-life-log:${kind==="skipped"?"expenses":"exercise"}:start -->`,end=`<!-- daily-life-log:${kind==="skipped"?"expenses":"exercise"}:end -->`;
  const starts=lines.filter(l=>!l.masked&&l.text.trim()===start),ends=lines.filter(l=>!l.masked&&l.text.trim()===end);
  if(starts.length||ends.length){if(starts.length!==1||ends.length!==1||starts[0].from>=ends[0].from)fail();const at=ends[0].from;return body.slice(0,at)+nl+marker+nl+body.slice(at);}
  return addAtEnd(body,marker);
 }
 let j=hits[0]+1;while(j<lines.length&&!lines[j].masked&&/^>/.test(lines[j].text)&&!/^>\s*\[!/.test(lines[j].text))j++;
 const at=lines[j-1].end,before=body.slice(0,at),after=body.slice(at);
 return before+(before.endsWith("\n")?nl:nl+nl)+marker+nl+after;
}
function unpack(markdown){const legacy=legacyWrappers(markdown);let text=legacy.text;const box=appendix(text);if(!box)return {text,folded:legacy.ranges.length>0};
 // The appendix can be moved by the user; restore metadata next to its owning
 // readable record, rather than relying on fragile line numbers.
 const lines=scan(text),headerIndex=lines.findIndex(l=>l.from===box.from);let from=box.from;if(headerIndex>0&&!lines[headerIndex-1].text.trim())from=lines[headerIndex-1].from;
 let body=text.slice(0,from)+text.slice(box.end);const existing=extract(body).data;
 for(const kind of Object.keys(box.entries)){if(Object.hasOwn(existing,kind))fail();body=insertFooter(body,kind,box.entries[kind]);}
 return {text:body,folded:true};}
function fold(markdown){const original=unpack(markdown).text,{body,data}=extract(original);if(!Object.keys(data).length)return original;
 const lines=[`> [!${CALLOUT}]- 补充信息`];for(const kind of Object.keys(TYPES)){if(Object.hasOwn(data,kind)){if(kind==="exercise"&&compactExercise(data[kind])){encodeExerciseIndex(lines,data[kind]);continue;}const at=lines.length;encodeNode(lines,TYPES[kind].label,data[kind],0,"");lines[at]=`> - **${TYPES[kind].label}**`;}}
 return addAtEnd(body,lines.join(nlOf(original)));
}
function snapshot(markdown){const {body,data}=extract(unpack(markdown).text);return {body:body.replace(/(?:\r?\n)+$/,""),data};}
function equivalent(a,b){const x=snapshot(a),y=snapshot(b);return x.body===y.body&&Object.keys(TYPES).every(k=>JSON.stringify(x.data[k])===JSON.stringify(y.data[k]));}
function update(markdown,updater,enabled=false){const decoded=unpack(markdown),next=updater(decoded.text);if(next===decoded.text)return markdown;return enabled||decoded.folded?fold(next):next;}
function ranges(markdown){try{const box=appendix(String(markdown));const prior=legacyWrappers(markdown).ranges.map(({from,to,block})=>({from,to,block}));return box?[...prior,{from:box.from,to:box.to,block:true}]:prior;}catch{return [];}}
module.exports = {describe,unpack,fold,update,ranges,equivalent};
