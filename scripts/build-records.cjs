"use strict";

// Embed the independently maintained module in the file distributed to Obsidian.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const target = path.join(root, "main.js");
const start = "// BEGIN GENERATED RECORDS PANEL";
const end = "// END GENERATED RECORDS PANEL";
const modules = [
  ["record-date", "recordDate"],
  ["record-hour-picker", "recordHourPicker"],
  ["inline-editor", "inlineRecordEditor"],
  ["visible-callout", "visibleCallout"],
  ["friendly-metadata", "friendlyMetadata"],
  ["exercise-config", "exerciseConfig"],
  ["exercise-options", "exerciseOptions"],
  ["exercise-activity", "exerciseActivity"],
  ["exercise-model", "exerciseModel"],
  ["exercise-generated-fields", "exerciseGeneratedFields"],
  ["exercise-fields", "exerciseFields"],
  ["exercise-panel", "exercisePanel"],
  ["expense-model", "expenseModel"],
  ["expense-config", "expenseConfig"],
  ["expense-panel", "expensePanel"],
  ["food-classification", "foodClassification"],
  ["food-nutrition-data", "foodNutritionData"],
  ["food-nutrition", "foodNutrition"],
  ["record-analysis", "recordAnalysis"],
  ["panel", "recordsPanel"],
];
const bodies = modules.map(([file, name]) => {
  let source = fs.readFileSync(path.join(root, `features/records/${file}.js`), "utf8");
  for (const [dependency, variable] of modules) source = source.replaceAll(`require("./${dependency}")`, variable);
  if (!source.includes("module.exports = ")) throw new Error(`Missing export: ${file}`);
  source = source.replace("module.exports = ", "return ");
  return `const ${name} = (() => {\n${source}\n})();`;
});
const bundled = `${start}\n${bodies.join("\n\n")}\n${end}`;
let main = fs.readFileSync(target, "utf8");
const from = main.indexOf(start);
const to = main.indexOf(end);
if ((from < 0) !== (to < 0)) throw new Error("Incomplete generated panel markers");
if (from >= 0) {
  main = main.slice(0, from) + bundled + main.slice(to + end.length);
} else {
  main = main.trimEnd() + "\n\n" + bundled + "\n";
}
fs.writeFileSync(target, main);
console.log("Records panel bundled into main.js");
