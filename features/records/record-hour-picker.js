"use strict";

const pad2 = value=>String(value).padStart(2,"0");
function normalizeHour(value){const text=String(value??"").trim();return /^(?:[01]\d|2[0-3])$/.test(text)?text:"";}
function create(section,addIcon=(button)=>button.createSpan({cls:"time-list-hour-chevron",text:"⌄"})){
    let openHourPicker=null;
    section.addEventListener("pointerdown",event=>{if(openHourPicker&&!openHourPicker.anchor.contains(event.target))openHourPicker.close();});
    const hourPicker = (parent,label,placeholder="时间",onChange=()=>{}) => {
      const anchor=parent.createDiv({cls:"time-list-meal-hour-anchor"});
      const button=anchor.createEl("button",{cls:"time-list-meal-hour",attr:{type:"button","aria-label":label,"aria-expanded":"false"}});
      const text=button.createSpan({text:placeholder});
      addIcon(button,"chevron-down");
      const panel=anchor.createDiv({cls:"time-list-meal-hour-menu",attr:{"aria-label":label+"小时选择",role:"group"}});
      panel.hidden=true;
      const options=[];
      const control={button,anchor,value:"",setValue(value){
        control.value=normalizeHour(value);
        text.setText(control.value?control.value+"时":placeholder);
        for(const [value,option] of options){const active=value===control.value;option.classList?.toggle("is-active",active);option.setAttribute?.("aria-pressed",String(active));}
      },close(){
        panel.hidden=true;anchor.classList?.remove("is-open","opens-up");button.setAttribute?.("aria-expanded","false");if(openHourPicker===control)openHourPicker=null;
      }};
      const choose=(value,event)=>{control.setValue(value);control.close();if(event?.detail===0)button.focus?.({preventScroll:true});return onChange(value);};
      for(const [value,title] of [["",placeholder],...Array.from({length:15},(_,i)=>[pad2(i+7),pad2(i+7)+"时"])]){
        const option=panel.createEl("button",{cls:"time-list-hour-menu-option",text:title,attr:{type:"button","aria-label":label+" "+(value?title:"不指定"),"aria-pressed":"false"}});
        option.addEventListener("click",event=>choose(value,event));options.push([value,option]);
      }
      const show=()=>{
        openHourPicker?.close();openHourPicker=control;panel.hidden=false;anchor.classList?.add("is-open");button.setAttribute?.("aria-expanded","true");
        const rect=button.getBoundingClientRect?.(),win=button.ownerDocument?.defaultView;
        if(rect&&win){const viewport=win.visualViewport,top=viewport?.offsetTop||0,bottom=top+(viewport?.height||win.innerHeight),below=bottom-rect.bottom-8,above=rect.top-top-8,up=below<220&&above>below;anchor.classList?.toggle("opens-up",up);panel.style?.setProperty("max-height",Math.max(70,Math.min(240,up?above:below))+"px");}
        const selected=options.find(([value])=>value===control.value)?.[1];if(selected&&Number.isFinite(selected.offsetTop))panel.scrollTop=Math.max(0,selected.offsetTop-55);
      };
      button.addEventListener("click",()=>{if(button.disabled)return;if(openHourPicker===control)control.close();else show();});
      anchor.addEventListener("keydown",event=>{
        if(event.key==="Escape"){control.close();button.focus?.({preventScroll:true});return;}
        if(!["ArrowDown","ArrowUp","Home","End"].includes(event.key))return;
        event.preventDefault();if(panel.hidden)show();const current=options.findIndex(([,item])=>item===button.ownerDocument?.activeElement);
        const index=event.key==="Home"?0:event.key==="End"?options.length-1:Math.max(0,Math.min(options.length-1,current<0?Math.max(0,options.findIndex(([v])=>v===control.value)):current+(event.key==="ArrowDown"?1:-1)));options[index]?.[1].focus?.({preventScroll:true});
      });
      anchor.addEventListener("focusout",event=>{if(event.relatedTarget&&!anchor.contains(event.relatedTarget))control.close();});
      return control;
    };
  return hourPicker;
}
module.exports = {create,normalizeHour};
