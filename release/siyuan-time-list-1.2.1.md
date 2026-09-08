# Daily Time List 1.2.1（Obsidian）

- 修复实时预览中点击、编辑任务时露出行尾内部 JSON 注释的问题，已有任务同样生效。
- 保留任务 ID、精确计时和时长明细；源码模式仍展示完整记录，损坏的记录保持可见以便修复。
- 隐藏有效的内部计时状态注释，普通注释、日记内容及代码示例不受影响。

## 安装或升级

1. 解压 `siyuan-time-list-1.2.1.zip`。
2. 将其中的 `main.js`、`manifest.json`、`styles.css` 覆盖到笔记库的 `.obsidian/plugins/siyuan-time-list/`。
3. 重新启用插件，使用实时预览编辑任务。保留现有 `data.json`。

安装包不包含个人笔记、设置或开发依赖。

## 验证

通过 JavaScript 语法检查及 25 项自动化测试，覆盖编辑标题后保留计时、切换源码模式及任务增删。尚未在 Obsidian 实际界面和手机上验证。
