"use strict";

// Live-preview cards edit the Markdown document through CodeMirror transactions.
// Hidden metadata stays on its original row, never in the editable DOM.
function cardsFor(markdown, hidden, mask) {
  const lines=String(markdown).split("\n"), eligible=mask(lines);
  const offsets=[]; let pos=0;
  for(const line of lines){offsets.push(pos);pos+=line.length+1;}
  const cards=[], header=/^> \[!time-list-(life|exercise|expenses)\] ((?:日记|幸福时刻|生活打卡|任务清单|运动记录|当天活动数据|消费记录)(?: · \d{4}-\d{2}-\d{2})?)\s*$/;
  for(let i=0;i<lines.length;i++){
    const match=header.exec(eligible[i]);
    if(!match)continue;
    let end=i+1;
    while(end<lines.length && /^>/.test(lines[end]) && !/^>\s*\[!/.test(lines[end]))end++;
    const rows=[];
    for(let j=i+1;j<end;j++){
      const raw=lines[j], from=offsets[j], to=from+raw.length;
      const overlaps=hidden.filter(r=>r.from<to&&r.to>from).map(r=>({from:Math.max(from,r.from)-from,to:Math.min(to,r.to)-from}));
      let clean=raw;
      const comments=overlaps.map(r=>raw.slice(r.from,r.to));
      for(const r of overlaps.reverse())clean=clean.slice(0,r.from)+clean.slice(r.to);
      // A detached hidden-only line stays in the source, not the editable DOM.
      if(!clean.replace(/^>\s*/,"").trim()&&comments.length){rows.push({raw,from,to,hiddenOnly:true});continue;}
      const quote=/^> ?/.exec(clean)?.[0]||"> ";
      const rest=clean.slice(quote.length), list=/^(\s*)([-+*]|\d+[.)])(?: |$)/.exec(rest);
      const leading=list?list[0]:"";
      rows.push({raw,from,to,quote,leading,body:rest.slice(leading.length),comments,hiddenOnly:false});
    }
    const start=offsets[i], stop=end<lines.length?offsets[end]-1:markdown.length;
    const raw=markdown.slice(start,stop);
    cards.push({key:match[1]+":"+match[2],kind:match[1],title:match[2],header:lines[i],from:start,to:stop,raw,rows});
    i=end-1;
  }
  // A duplicate header is ambiguous. Keep the native source available rather
  // than risking a write into the wrong card.
  return cards.filter(card=>cards.filter(x=>x.key===card.key).length===1);
}
function updateRow(row, body){
  if(row.body===body)return row;
  const leading = row.leading || "";
  const comments=(row.comments||[]).join("").trim();
  const text=(row.quote||"> ")+leading+body+(comments?" "+comments:"");
  return {...row,body,raw:text};
}
function newRow(row, body=""){
  let leading=row?.leading||"";
  leading=leading.replace(/^(\s*)(\d+)([.)]) /,(_,indent,num,punct)=>indent+(Number(num)+1)+punct+" ");
  return {raw:"> "+leading+body,quote:"> ",leading,body,comments:[],hiddenOnly:false};
}
function serializeCard(card, rows){return [card.header,...rows.map(row=>row.raw)].join("\n");}

function inlineRuns(source) {
  const tokens=/(\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\x60([^\x60\n]+)\x60|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\n]+)\))/g;
  let pos=0;const runs=[];
  for(const m of String(source).matchAll(tokens)){
    if(m.index>pos)runs.push({text:source.slice(pos,m.index),before:"",after:""});
    const before=m[2]?"**":m[3]?"~~":m[4]?"\x60":m[5]?"*":"[";
    runs.push({text:m[2]||m[3]||m[4]||m[5]||m[6],before,after:m[6]?"]("+m[7]+")":before});pos=m.index+m[0].length;
  }
  if(pos<source.length)runs.push({text:source.slice(pos),before:"",after:""});
  return runs;
}
function plainInline(source){return inlineRuns(source).map(run=>run.text).join("");}
function applyPlainEdit(source,next){
  const runs=inlineRuns(source);const old=runs.map(r=>r.text).join("");
  if(old===next)return source;
  let from=0;while(from<old.length&&from<next.length&&old[from]===next[from])from++;
  let tail=0;while(tail<old.length-from&&tail<next.length-from&&old[old.length-1-tail]===next[next.length-1-tail])tail++;
  const end=old.length-tail,insert=next.slice(from,next.length-tail);
  let offset=0,placed=false;const output=[];
  const format=(run,text)=>text?run.before+text+run.after:"";
  for(const run of runs){const a=offset,b=offset+run.text.length;offset=b;
    if(!placed&&from>=a&&end<=b&&(from<b||b===old.length)){output.push(format(run,run.text.slice(0,from-a)+insert+run.text.slice(end-a)));placed=true;continue;}
    if(b<=from||a>=end){if(!placed&&a>=end){output.push(insert);placed=true;}output.push(format(run,run.text));continue;}
    if(a<from)output.push(format(run,run.text.slice(0,from-a)));
    if(!placed){output.push(insert);placed=true;}
    if(b>end)output.push(format(run,run.text.slice(end-a)));
  }
  if(!placed)output.push(insert);return output.join("");
}
// Calculate the source cursor position for a visible text offset.
function rowPosition(row,offset){
  const runs=inlineRuns(row.body||"");let pos=row.from+(row.quote||"").length+(row.leading||"").length;
  let remaining=Math.max(0,offset||0);
  for(const run of runs){if(remaining<=run.text.length)return pos+run.before.length+remaining;remaining-=run.text.length;pos+=run.before.length+run.text.length+run.after.length;}
  return Math.min(row.to,pos);
}
function compactCharacters(value){
  const text=String(value||"");const positions=[];let key="";
  for(let i=0;i<text.length;i++){if(/\s/.test(text[i]))continue;key+=text[i];positions.push(i);}
  return {key,positions};
}
// The DOM may concatenate paragraphs, nested lists and repeated titles.
// Align rows in document order rather than guessing from event.target.
function alignRenderedRows(rows, renderedText){
  const rendered=compactCharacters(renderedText);let cursor=0;const matches=[];
  for(const row of rows){
    const plain=plainInline(row.body||"");const visible=compactCharacters(plain);
    if(!visible.key)continue;
    const index=rendered.key.indexOf(visible.key,cursor);
    if(index<0)continue;
    matches.push({row,plain,plainPositions:visible.positions,start:index,end:index+visible.key.length});cursor=index+visible.key.length;
  }
  return {rendered,matches};
}
// Decide the row by its actual painted text, not a browser caret that can
// land on the preceding list item at nested-list or widget boundaries.
function nearestRenderedRow(bounds,y){
  const distance=item=>Math.max(item.rect.top-y,y-(item.lastRect||item.rect).bottom,0);
  const center=item=>(item.rect.top+(item.lastRect||item.rect).bottom)/2;
  return bounds.filter(item=>item.rect).sort((a,b)=>distance(a)-distance(b)||Math.abs(center(a)-y)-Math.abs(center(b)-y))[0];
}
function renderedOffset(hit,rectFor,x,y){
  if(!hit)return 0;
  const chars=[];
  for(let i=hit.start;i<hit.end;i++){
    const rect=rectFor(i);
    if(rect&&rect.height>0)chars.push({i,rect});
  }
  if(!chars.length)return 0;
  const distance=c=>Math.max(c.rect.top-y,y-c.rect.bottom,0);
  const nearest=chars.reduce((a,b)=>distance(b)<distance(a)?b:a);
  const line=chars.filter(c=>Math.abs((c.rect.top+c.rect.bottom)/2-(nearest.rect.top+nearest.rect.bottom)/2)<Math.max(2,nearest.rect.height/3));
  for(const c of line){
    const index=c.i-hit.start;
    if(x<(c.rect.left+c.rect.right)/2)return hit.plainPositions[index];
    if(x<c.rect.right)return Math.min(hit.plain.length,hit.plainPositions[index]+1);
  }
  return Math.min(hit.plain.length,hit.plainPositions[line[line.length-1].i-hit.start]+1);
}
module.exports = {cardsFor,updateRow,newRow,serializeCard,plainInline,applyPlainEdit,rowPosition,inlineRuns,compactCharacters,alignRenderedRows,nearestRenderedRow,renderedOffset};
