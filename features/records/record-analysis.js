"use strict";
const expense = require("./expense-model");
const food = require("./food-classification");
// Work only from the same file snapshots used by the calendar. No daily data is written.
const sum = (values)=>values.reduce((total,value)=>total+value,0);
const ranked = (map)=>[...map.values()].sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
function add(map,key,value,extra=0){
  const row=map.get(key)||{label:key,value:0,count:0};row.value+=value;row.count+=extra;map.set(key,row);
}
function exerciseDiet(dates,exerciseSnapshots,getLife){
  const projects=new Map(),sources=new Map(),qualities=new Map(),daily=[];
  let trainingDays=0,sessions=0,minutes=0,exerciseErrors=0,activityErrors=0,steps=0,stepDays=0;
  let meals=0,eaten=0,rated=0,balanced=0,calorieMeals=0,calories=0,fullDays=0,fullCalories=0;
  const waterDaily=[],foodEntries=[];
  for(const date of dates){
    const life=getLife(date)||{},snapshot=exerciseSnapshots?.get(date);
    if(snapshot?.error){exerciseErrors++;daily.push({date,minutes:null,error:true});}
    else{
      const legacy=life.exercise||{};
      const records=snapshot?.records?.length?snapshot.records:legacy.minutes>0?[{project:legacy.type||"运动",minutes:legacy.minutes}]:[];
      let elapsed=0;for(const record of records){elapsed+=record.minutes;add(projects,record.project,record.minutes,1);}
      if(records.length){trainingDays++;sessions+=records.length;minutes+=elapsed;}
      daily.push({date,minutes:records.length?elapsed:null});
    }
    if(snapshot?.activityError)activityErrors++;
    else if(Number.isFinite(snapshot?.activity?.steps)){steps+=snapshot.activity.steps;stepDays++;}
    let complete=true,dayCalories=0;
    for(const key of ["breakfast","lunch","dinner"]){
      const meal=life.meals?.[key];
      if(!meal?.source){complete=false;continue;}
      meals++;add(sources,meal.source,1);
      if(meal.source==="skip")continue;
      eaten++;foodEntries.push(meal.food);
      if(meal.quality){rated++;add(qualities,meal.quality,1);if(meal.quality==="balanced")balanced++;}
      if(Number.isFinite(meal.calories)&&meal.calories>=0){calorieMeals++;calories+=meal.calories;dayCalories+=meal.calories;}
      else complete=false;
    }
    if(complete){fullDays++;fullCalories+=dayCalories;}
    for(const snack of life.snacks||[])if(String(snack?.food??"").trim())foodEntries.push(snack.food);
    const waterAmount=life.waterEntries?.length?sum(life.waterEntries.map(item=>item.ml)):null;
    waterDaily.push({date,amount:waterAmount});
  }
  return {trainingDays,sessions,minutes,projects:ranked(projects),exerciseErrors,activityErrors,steps,stepDays,daily,
    meals,eaten,rated,balanced,sources:ranked(sources),qualities:ranked(qualities),food:food.aggregateFood(foodEntries),calorieMeals,calories,fullDays,fullCalories,waterDaily,possibleMeals:dates.length*3};
}
function expenses(dates,snapshots){
  const categories=new Map(),daily=[];let total=0,fixed=0,variable=0,days=0,transactions=0,errors=0,overflow=false;
  for(const date of dates){
    const snapshot=snapshots?.get(date);
    if(snapshot?.error){errors++;daily.push({date,error:true,amount:null});continue;}
    if(!snapshot?.exists){daily.push({date,amount:null});continue;}
    try{
      const amount=expense.total(snapshot.records);
      const fixedAmount=expense.total(snapshot.records.filter(r=>expense.isRecurring(r.id)));
      if(!Number.isSafeInteger(total+amount)||!Number.isSafeInteger(fixed+fixedAmount)){overflow=true;throw Error("金额过大");}
      total+=amount;fixed+=fixedAmount;variable+=amount-fixedAmount;days++;transactions+=snapshot.records.length;
      daily.push({date,amount,fixed:fixedAmount,variable:amount-fixedAmount});
      for(const record of snapshot.records)add(categories,record.category,record.cents,1);
    }catch(error){errors++;daily.push({date,amount:null,error:true});}
  }
  return {total,fixed,variable,days,transactions,errors,overflow,categories:ranked(categories),daily,peak:Math.max(0,...daily.map(d=>d.amount??0))};
}
// Compare identical day-of-month ranges; never equate missing records with
// confirmed zero spending. Totals and comparisons describe *recorded* spend.
function expenseComparison(currentDates,previousDates,snapshots){
  const days=Math.min(currentDates.length,previousDates.length);
  const current=expenses(currentDates.slice(0,days),snapshots),previous=expenses(previousDates.slice(0,days),snapshots);
  const comparable=days>0&&current.days>0&&previous.days>0&&!current.errors&&!previous.errors;
  const toSeries=data=>{
    let running=0;return data.daily.map((day,index)=>{
      if(day.amount===null)return {index,date:day.date,amount:null,error:!!day.error};
      running+=day.amount;return {index,date:day.date,amount:running};
    });
  };
  const now=new Map(current.categories.map(row=>[row.label,row.value])),before=new Map(previous.categories.map(row=>[row.label,row.value]));
  const changes=comparable?[...new Set([...now.keys(),...before.keys()])].map(label=>({label,delta:(now.get(label)||0)-(before.get(label)||0)})):[];
  return {days,current,previous,comparable,changes,currentSeries:toSeries(current),previousSeries:toSeries(previous),delta:comparable?current.total-previous.total:null};
}
function dailyBudget(cents,days){return Number.isSafeInteger(cents)&&cents>0&&Number.isInteger(days)&&days>0?Math.floor(cents/days):null;}
function budgetStatus(amount,cents,days){
  const limit=dailyBudget(cents,days);
  if(limit===null||!Number.isSafeInteger(amount)||amount<0)return null;
  return {limit,over:amount>limit,difference:amount-limit};
}
module.exports = { exerciseDiet, expenses, expenseComparison, dailyBudget, budgetStatus };
