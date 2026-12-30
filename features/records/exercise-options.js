"use strict";

// 运动项目配置：新增或调整项目直接编辑这个文件，重载插件后生效。
// common 会显示在“常用运动”区域；custom 会收进右侧的“+”菜单。
const COMMON_PROJECTS = ["普拉提", "泰拳", "健身", "步行"];
const CUSTOM_PROJECTS = ["跑步", "骑行", "游泳", "瑜伽"];
const PRESETS = {
  健身: { parts: ["胸部", "背部", "肩部", "臀腿", "核心", "手臂"], tags: ["热身", "力量训练", "有氧", "拉伸"] },
  步行: { tags: ["室外散步", "跑步机", "通勤", "爬坡"], steps: true, distance: true },
  跑步: { tags: ["室外跑", "跑步机", "慢跑", "间歇跑"], steps: true, distance: true },
  骑行: { tags: ["户外骑行", "动感单车", "通勤"], distance: true },
  普拉提: { tags: ["体态调整", "核心", "胸椎活动", "臀腿", "垫上", "器械"] },
  泰拳: { tags: ["热身", "步法", "拳法", "腿法", "打靶", "沙袋", "实战", "体能", "拉伸"] },
  瑜伽: { tags: ["基础体式", "流瑜伽", "阴瑜伽", "呼吸", "平衡", "拉伸", "放松"] },
  游泳: { tags: ["自由泳", "蛙泳", "仰泳", "蝶泳", "技术练习"], distance: true },
};
const MOVEMENTS = {
  胸部: ["卧推", "俯卧撑", "飞鸟"],
  背部: ["划船", "高位下拉", "引体向上"],
  肩部: ["推举", "侧平举", "面拉"],
  臀腿: ["深蹲", "硬拉", "臀推", "腿举"],
  核心: ["平板支撑", "卷腹", "死虫"],
  手臂: ["弯举", "臂屈伸", "绳索下压"],
};
function preset(project) {
  const aliases = { 力量: "健身", 力量训练: "健身", 走路: "步行", 散步: "步行", 徒步: "步行", 爬坡: "步行" };
  const key = Object.hasOwn(aliases, project) ? aliases[project] : project;
  return Object.hasOwn(PRESETS, key) ? PRESETS[key] : { tags: ["热身", "技术练习", "体能", "拉伸", "放松"] };
}
function configuredProjects() {
  return [...new Set([...COMMON_PROJECTS, ...CUSTOM_PROJECTS, ...Object.keys(PRESETS)])].filter((project) => Object.hasOwn(PRESETS, project));
}
function numeric(value, label, integer = false, minimum = 0) {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return undefined;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < minimum || (integer && !Number.isSafeInteger(number))) throw new Error(`${label}需为${integer ? "整数" : "数字"}，且不小于 ${minimum}`);
  return number;
}
function extras(draft) {
  const result = {};
  if (draft.measurements?.length) {
    const values = draft.measurements.map((item) => {
      if (!item || typeof item.name !== "string" || !item.name.trim() || /[\r\n]/.test(item.name) || typeof item.unit !== "string" || /[\r\n]/.test(item.unit)) throw new Error("自定义指标格式不正确");
      return { name: item.name, unit: item.unit, value: numeric(item.value, item.name, item.integer === true) };
    }).filter((item) => item.value !== undefined);
    if (new Set(values.map((item) => item.name)).size !== values.length) throw new Error("自定义指标重复");
    if (values.length) result.measurements = values.sort((a, b) => a.name.localeCompare(b.name));
  }
  if (draft.tags?.length) result.tags = [...new Set(draft.tags)];
  if (draft.segments?.length) result.segments = draft.segments.map((part) => {
    const next = { name: part.name };
    for (const [key, label, integer, min] of [["sets", "组数", true, 1], ["weight", "重量", false, 0], ["reps", "次数", true, 1]]) {
      const value = numeric(part[key], label, integer, min);
      if (value !== undefined) next[key] = value;
    }
    if (part.movement?.trim()) next.movement = part.movement.trim();
    return next;
  });
  const metrics = {};
  for (const [key, label, integer] of [["steps", "步数", true], ["distance", "距离", false], ["calories", "热量", false]]) {
    const value = numeric(draft.metrics?.[key], label, integer);
    if (value !== undefined) metrics[key] = value;
  }
  if (Object.keys(metrics).length) result.metrics = metrics;
  return result;
}
function validate(record) {
  if (record.measurements !== undefined && !Array.isArray(record.measurements)) throw new Error("自定义指标格式不正确");
  if (record.tags !== undefined && (!Array.isArray(record.tags) || record.tags.some((tag) => typeof tag !== "string" || !tag.trim() || /[\r\n/]/.test(tag)))) throw new Error("训练选项格式不正确");
  if (record.segments !== undefined && (!Array.isArray(record.segments) || record.segments.some((part) => !part || typeof part.name !== "string" || !part.name.trim() || /[\r\n]/.test(part.name) || (part.movement !== undefined && (typeof part.movement !== "string" || /[\r\n]/.test(part.movement)))))) throw new Error("训练部位格式不正确");
  if (record.metrics !== undefined && (!record.metrics || typeof record.metrics !== "object" || Array.isArray(record.metrics))) throw new Error("活动数据格式不正确");
  extras(record);
}
function template(record) {
  const result = { minutes: record.minutes };
  if (record.tags?.length) result.tags = [...record.tags];
  if (record.segments?.length) result.segments = record.segments.map((part) => ({ name: part.name, ...(part.sets !== undefined ? { sets: part.sets } : {}) }));
  return result;
}
module.exports = { COMMON_PROJECTS, CUSTOM_PROJECTS, PRESETS, preset, configuredProjects, numeric, extras, validate, template, MOVEMENTS };
