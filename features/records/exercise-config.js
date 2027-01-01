"use strict";

// 在设置中指定的 Markdown 文件示例：
// ## 常用运动
// - 普拉提
// ## 其他运动
// - 瑜伽
// ## 普拉提
// - 内容：体态调整、拉伸
// - 字段：组数 | 计数 | 组 | 按内容
function parse(markdown) {
  const config = { common: [], custom: [], presets: Object.create(null) };
  const explicitContent = new Set();
  let section = "";
  for (const raw of String(markdown).split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      section = heading[1].trim();
      if (!["常用运动", "其他运动"].includes(section)) config.presets[section] ||= { tags: [], fields: [] };
      continue;
    }
    const item = /^-\s+(.+)$/.exec(line);
    if (!item || !section) continue;
    const value = item[1].trim();
    if (section === "常用运动" || section === "其他运动") {
      const target = section === "常用运动" ? config.common : config.custom;
      if (value && !target.includes(value)) target.push(value);
      continue;
    }
    const field = /^(部位|内容|动作|步数|距离|字段)\s*[：:]\s*(.*)$/.exec(value);
    if (!field) continue;
    const preset = config.presets[section] ||= { tags: [], fields: [] };
    if (field[1] === "字段") {
      preset.fields ||= [];
      if (!field[2].trim()) continue;
      const parts = field[2].split("|").map((part) => part.trim());
      const [name, type, unit = "", scope = "本次", display = "", applicable = ""] = parts;
      if (!name || !["计数", "数值"].includes(type) || !["本次", "按内容"].includes(scope) || parts.length > 6 || !["", "仅数值", "名称+数值"].includes(display)) throw new Error(`${section}的字段格式应为：名称 | 计数或数值 | 单位 | 本次或按内容 | 显示方式（可选） | 适用内容（可选）`);
      const applicableTags = [...new Set(applicable.split(/[、，,]/).map(tag => tag.trim()).filter(Boolean))];
      if (applicable && !applicableTags.length) throw new Error(`${section}的字段适用内容不能为空：${name}`);
      if (preset.fields.some((item) => item.name === name && item.scope === scope)) throw new Error(`${section}的字段重复：${name}`);
      preset.fields.push({ name, type, unit, scope, ...(display ? { display } : {}), ...(applicableTags.length ? { applicableTags } : {}) });
      continue;
    }
    const list = field[2].split(/[、，,]/).map((part) => part.trim()).filter(Boolean);
    if (field[1] === "部位") preset.parts = list;
    if (field[1] === "内容") { preset.tags = list; explicitContent.add(section); }
    if (field[1] === "动作") preset.movements = list;
    if (field[1] === "步数") preset.steps = ["是", "true", "yes"].includes(field[2].toLowerCase());
    if (field[1] === "距离") preset.distance = ["是", "true", "yes"].includes(field[2].toLowerCase());
  }
  if (!config.common.length && !config.custom.length) throw new Error("运动配置文件需包含「## 常用运动」或「## 其他运动」及项目列表");
  config.custom = config.custom.filter((name) => !config.common.includes(name));
  for (const name of [...config.common, ...config.custom]) {
    config.presets[name] ||= { tags: [], fields: [] };
  }
  for (const [name, preset] of Object.entries(config.presets)) {
    // Older configuration files may use 部位 instead of 内容. Keep the explicit list.
    if (!explicitContent.has(name) && preset.parts?.length) preset.tags = [...preset.parts];
    for (const field of preset.fields) {
      const unknown = (field.applicableTags || []).filter(tag => !preset.tags.includes(tag));
      if (unknown.length) throw new Error(`${name}的字段「${field.name}」引用了未定义的适用内容：${unknown.join("、")}`);
    }
  }
  return config;
}

async function openAt(plugin, project, field = "") {
  const file = plugin.app.vault.getAbstractFileByPath(plugin.settings.exerciseConfigFile);
  if (!file) throw new Error("运动配置文件不存在，请在设置中检查路径");
  if (project && plugin.app.vault.process) {
    await plugin.app.vault.process(file, (markdown) => {
      const rows = markdown.split(/\r?\n/);
      const start = rows.findIndex((line) => line.trim() === `## ${project}`);
      if (start < 0) return markdown.trimEnd() + `\n\n## ${project}\n- 内容：\n- 字段：\n`;
      const next = rows.findIndex((line, index) => index > start && /^##\s+/.test(line));
      const end = next < 0 ? rows.length : next;
      if (!rows.slice(start + 1, end).some((line) => /^-\s*内容\s*[：:]/.test(line.trim()))) {
        rows.splice(start + 1, 0, "- 内容：");
        return rows.join(markdown.includes("\r\n") ? "\r\n" : "\n");
      }
      return markdown;
    });
  }
  const content = await plugin.app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const heading = project ? lines.findIndex((line) => line.trim() === `## ${project}`) : lines.findIndex((line) => line.trim() === "## 常用运动");
  let target = Math.max(0, heading);
  if (heading >= 0 && field) {
    for (let index = heading + 1; index < lines.length && !/^##\s+/.test(lines[index]); index += 1) {
      if (/^-\s*内容\s*[：:]/.test(lines[index].trim())) { target = index; break; }
    }
  }
  const leaf = plugin.app.workspace.getLeaf("tab");
  await leaf.openFile(file);
  const editor = leaf.view?.editor;
  if (editor?.setCursor) {
    editor.setCursor({ line: target, ch: lines[target]?.length || 0 });
    editor.scrollIntoView?.({ from: { line: target, ch: 0 }, to: { line: target, ch: 0 } }, true);
  }
}

module.exports = { parse, openAt };
