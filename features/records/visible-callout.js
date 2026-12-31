"use strict";
// Recover an isolated, explicitly named record callout after ordinary Markdown
// copying or removal of a hidden boundary. Never absorb unrelated prose.
function locateVisible(markdown, header, start, end, footer, {legacy=false,standaloneFooter=false}={}) {
  const lines = []; let offset = 0, fence = "", frontmatter = false;
  for (const raw of String(markdown).split(/(?<=\n)/)) {
    const text = raw.trim();
    if (!lines.length && text === "---") frontmatter = true;
    const marker = /^(\x60{3,}|~{3,})/.exec(text.replace(/^(?:>\s*)+/,""))?.[1];
    const masked = frontmatter || Boolean(fence) || Boolean(marker);
    lines.push({ text, start: offset, end: offset + raw.trimEnd().length, masked });
    if (frontmatter) { if (lines.length > 1 && /^(---|\.\.\.)$/.test(text)) frontmatter = false; }
    else if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = ""; }
    offset += raw.length;
  }
  const indices = (test) => lines.flatMap((line,i)=>!line.masked&&test(line.text)?[i]:[]);
  const headers=indices(t=>t===header),starts=indices(t=>t===start),ends=indices(t=>t===end);
  const kind=start.match(/daily-life-log:([^:]+):start/)?.[1];
  const prefix=kind==="exercise"?"<!-- daily-life-log:exercise:data":kind==="expenses"?"<!-- daily-life-log:expenses:skipped":"";
  const footers=prefix?indices(t=>t.startsWith(prefix)):[];
  const fail=()=>{throw new Error("记录区块重复或不完整，请核对日记");};
  if(headers.length>1||starts.length>1||ends.length>1||footers.length>1)fail();
  const result=(first,last,sawFooter)=>({start:lines[first].start,end:lines[last].end,missingStart:!starts.length,missingEnd:!ends.length,visibleOnly:!sawFooter});
  if(!headers.length){
    // Old bracketed v1 JSON and old tombstone-only blocks stay readable.
    if(legacy&&starts.length===1&&ends.length===1&&starts[0]<ends[0])return {start:lines[starts[0]].start,end:lines[ends[0]].end};
    if(standaloneFooter&&!starts.length&&!ends.length&&footers.length===1&&footer.test(lines[footers[0]].text))return {...result(footers[0],footers[0],true),orphanFooter:true};
    if(starts.length||ends.length||footers.length)fail();
    return null;
  }
  const i=headers[0];let first=i,last=i,sawFooter=false,blank=false;
  if(starts.length){if(starts[0]>=i||lines.slice(starts[0]+1,i).some(l=>l.text))fail();first=starts[0];}
  for(let j=i+1;j<lines.length;j++){
    const line=lines[j];if(line.masked)break;
    if(!line.text){blank=true;continue;}
    if(line.text===end){last=j;break;}
    // A normal Markdown blank line ends the callout. Only the record's own
    // validated hidden footer/end may follow, never unrelated quoted prose.
    if(!blank&&!sawFooter&&line.text.startsWith(">")&&!/^>\s*\[!/.test(line.text)){last=j;continue;}
    if(!sawFooter&&footer&&footer.test(line.text)){last=j;sawFooter=true;continue;}
    if(prefix&&line.text.startsWith(prefix))fail();
    break;
  }
  if(ends.length&&ends[0]!==last)fail();
  if(footers.length&&(!sawFooter||footers[0]<first||footers[0]>last))fail();
  return result(first,last,sawFooter);
}
// Preserve every byte of unrelated content; add only Markdown separators
// needed around a replacement now that hidden boundary lines are optional.
function replaceBlock(markdown,range,block){
  const nl=markdown.includes("\r\n")?"\r\n":"\n";
  if(!range)return block?markdown+(!markdown||/\r?\n\r?\n$/.test(markdown)?"":markdown.endsWith("\n")?nl:nl+nl)+block+nl:markdown;
  const before=markdown.slice(0,range.start),after=markdown.slice(range.end);
  if(!block)return before+after;
  return before+(before&&!/\r?\n\r?\n$/.test(before)?(before.endsWith("\n")?nl:nl+nl):"")+block+
    (after&&!/^\r?\n\r?\n/.test(after)?(after.startsWith("\n")||after.startsWith("\r\n")?nl:nl+nl):"")+after;
}
// Repair only the exact plugin boundary tokens if Enter/Backspace moved
// them onto a visible line. All visible text and IDs stay authoritative.
function normalizeBoundaries(markdown, kind) {
  const input=String(markdown), nl=input.includes("\r\n")?"\r\n":"\n";
  const lines=input.split(/\r?\n/), out=[]; let fence="", frontmatter=lines[0]?.trim()==="---";
  const token=new RegExp("<!-- daily-life-log:"+kind+":(?:start|end) -->"+(kind==="exercise"?"|<!-- daily-life-log:exercise:data [^\\r\\n]*? -->":kind==="expenses"?"|<!-- daily-life-log:expenses:skipped [^\\r\\n]*? -->":""),"g");
  for(let i=0;i<lines.length;i++){
    const line=lines[i], trimmed=line.trim();
    if(frontmatter){out.push(line);if(i>0&&/^(---|\.\.\.)$/.test(trimmed))frontmatter=false;continue;}
    const match=/^(\x60{3,}|~{3,})/.exec(trimmed.replace(/^(?:>\s*)+/,""))?.[1];
    if(fence||match){out.push(line);if(!fence)fence=match;else if(match?.[0]===fence[0]&&match.length>=fence.length)fence="";continue;}
    const found=[...line.matchAll(token)];
    if(!found.length){out.push(line);continue;}
    let cursor=0;
    for(const marker of found){
      const visible=line.slice(cursor,marker.index);
      if(visible.trim() && visible.trim()!==">") out.push(visible.trimEnd());
      out.push(marker[0]);cursor=marker.index+marker[0].length;
    }
    const tail=line.slice(cursor); if(tail.trim())out.push(tail);
  }
  if(kind==="expenses"){
    for(let i=1;i<out.length;i++){
      const id=/^\s*(?:>\s*)?(<!-- daily-life-log:expense:id [A-Za-z0-9_-]+ -->)\s*$/.exec(out[i]);
      if(id&&/^> - (?:\*\*)?¥\d/.test(out[i-1])&&!out[i-1].includes("daily-life-log:expense:id")){
        out[i-1]=out[i-1].trimEnd()+" "+id[1];out.splice(i,1);i--;
      }
    }
  }
  return out.join(nl);
}
module.exports = { locateVisible, normalizeBoundaries, replaceBlock };
