"use strict";

// Table and legacy field rows use one validator, so both formats have identical behavior.
const FIELD_HEADER = ["名称", "类型", "单位", "范围", "显示方式", "适用内容"];
const EMPTY_FIELD_TABLE = [
  "| " + FIELD_HEADER.join(" | ") + " |",
  "| --- | --- | --- | --- | --- | --- |",
  "| | | | | | |",
];
function splitTableCells(line) {
  if (!line.startsWith("|") || !line.endsWith("|")) throw new Error("运动字段请使用完整表格行");
  const cells = [];
  let cell = "";
  const text = line.slice(1, -1);
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\" && ["\\", "|"].includes(text[i + 1])) { cell += text[++i]; }
    else if (char === "|") { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}
function addField(preset, section, parts) {
  const [name, type, unit = "", scope = "本次", display = "", applicable = ""] = parts;
  if (!name || !["计数", "数值"].includes(type) || !["本次", "按内容"].includes(scope) || parts.length > 6 || !["", "仅数值", "名称+数值"].includes(display)) throw new Error(`${section}的字段格式应为：名称 | 计数或数值 | 单位 | 本次或按内容 | 显示方式（可选） | 适用内容（可选）`);
  const applicableTags = [...new Set(applicable.split(/[、，,]/).map(tag => tag.trim()).filter(Boolean))];
  if (applicable && !applicableTags.length) throw new Error(`${section}的字段适用内容不能为空：${name}`);
  if (preset.fields.some((item) => item.name === name && item.scope === scope)) throw new Error(`${section}的字段重复：${name}`);
  preset.fields.push({ name, type, unit, scope, ...(display ? { display } : {}), ...(applicableTags.length ? { applicableTags } : {}) });
}
function parse(markdown) {
  const config = { common: [], custom: [], presets: Object.create(null) };
  const explicitContent = new Set();
  let section = "", table = null, fence = "", comment = false;
  const finishTable = () => {
    if (table && !table.divider) throw new Error(`${section}的字段表格缺少分隔行`);
    table = null;
  };
  for (const raw of String(markdown).split(/\r?\n/)) {
    const line = raw.trim();
    const marker = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !comment) {
      if (!fence) { finishTable(); fence = marker; }
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = "";
      continue;
    }
    if (fence) continue;
    if (comment || line.startsWith("<!--")) {
      finishTable();
      comment = !line.includes("-->");
      continue;
    }
    if (section && !["常用运动", "其他运动"].includes(section) && line.startsWith("|")) {
      const cells = splitTableCells(line);
      if (!table) {
        if (cells.length < 4 || cells.length > 6 || cells.some((cell, index) => cell !== FIELD_HEADER[index]))
          throw new Error(`${section}的字段表头应为：${FIELD_HEADER.join(" | ")}（末两列可选）`);
        table = { columns: cells.length, divider: false };
      } else if (!table.divider) {
        if (cells.length !== table.columns || cells.some(cell => !/^:?-{3,}:?$/.test(cell))) throw new Error(`${section}的字段表格分隔行不完整`);
        table.divider = true;
      } else {
        if (cells.length !== table.columns) throw new Error(`${section}的字段表格行必须填写 ${table.columns} 列`);
        if (cells.some(Boolean)) addField(config.presets[section], section, cells);
      }
      continue;
    }
    finishTable();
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
      if (field[2].trim()) addField(preset, section, field[2].split("|").map(part => part.trim()));
      continue;
    }
    const list = field[2].split(/[、，,]/).map((part) => part.trim()).filter(Boolean);
    if (field[1] === "部位") preset.parts = list;
    if (field[1] === "内容") { preset.tags = list; explicitContent.add(section); }
    if (field[1] === "动作") preset.movements = list;
    if (field[1] === "步数") preset.steps = ["是", "true", "yes"].includes(field[2].toLowerCase());
    if (field[1] === "距离") preset.distance = ["是", "true", "yes"].includes(field[2].toLowerCase());
  }
  finishTable();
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
      if (start < 0) {
        const nl = markdown.includes("\r\n") ? "\r\n" : "\n";
        return markdown.trimEnd() + [ "", "", `## ${project}`, "- 内容：", "", ...EMPTY_FIELD_TABLE, "" ].join(nl);
      }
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
