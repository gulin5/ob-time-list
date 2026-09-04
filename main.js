"use strict";

const {
  Plugin,
  ItemView,
  Modal,
  Notice,
  PluginSettingTab,
  Setting,
  normalizePath,
  setIcon,
} = require("obsidian");

const VIEW_TYPE_TIME_LIST = "time-list-view";

const DEFAULT_SETTINGS = {
  dailyFolder: "",
  habitFile: "",
  syncToDailyNote: true,
};
const TIME_LIST_BLOCK_START = "<!-- time-list:start -->";
const TIME_LIST_BLOCK_END = "<!-- time-list:end -->";
const LIFE_CALLOUT_TYPE = "time-list-life";
const TASK_CALLOUT_TYPE = LIFE_CALLOUT_TYPE;
const LIFE_MEALS = [["breakfast", "早餐"], ["lunch", "午餐"], ["dinner", "晚餐"]];
const LIFE_MEAL_SOURCES = [["", "未记录"], ["home", "自己做饭"], ["canteen", "食堂"], ["takeout", "点外卖"], ["out", "外出吃"], ["skip", "未吃"]];
const LIFE_MEAL_QUALITIES = [["", "饮食感受"], ["balanced", "均衡"], ["heavy", "偏油/重口"], ["quick", "随便应付"]];
const LIFE_MEAL_SUMMARY = [["home", "自己做饭"], ["canteen", "食堂"], ["takeout", "点外卖"], ["out", "外出吃"]];
const LIFE_LEVEL_SUMMARY = [["high", "高"], ["medium", "中"], ["low", "低"]];

const DEFAULT_STATE = {
  version: 1,
  tasks: [],
  activePomodoro: null,
  dismissedHabitTasks: {},
  lifeRecords: {},
};

const PIE_COLORS = ["#5b8def", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4", "#f97316", "#84cc16"];
const CALENDAR_CAPSULE_COLORS = ["#9fc5e8", "#f2c6a8", "#a9d6b5", "#c7b6e6", "#f0d48a", "#9fd8d3", "#e3b7c9", "#b7d7a8"];
const WEEKDAY_SHORT = ["一", "二", "三", "四", "五", "六", "日"];

class TimeListView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() {
    return VIEW_TYPE_TIME_LIST;
  }

  getDisplayText() {
    return "Daily Time List";
  }

  getIcon() {
    return "clock";
  }

  async onOpen() {
    this.contentEl.addClass("time-list-view");
    this.plugin.attachView(this);
  }

  async onClose() {
    this.plugin.detachView(this);
  }
}

class TimeListSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Daily Time List" });

    new Setting(containerEl)
      .setName("日记文件夹")
      .setDesc("填写日记的顶层文件夹（例如 daily note）。插件会在其所有子文件夹中查找日记，并按 年/月/日期.md 自动创建当天日记。")
      .addText((text) => {
        text
          .setPlaceholder("例如 Daily")
          .setValue(this.plugin.settings.dailyFolder || "")
          .onChange(async (value) => {
            this.plugin.settings.dailyFolder = normalizeFolderInput(value);
            await this.plugin.savePluginData();
          });
      });

    new Setting(containerEl)
      .setName("习惯文件")
      .setDesc("填写一个 Markdown 文件路径，刷新时会把每一行导入为今日习惯任务。")
      .addText((text) => {
        text
          .setPlaceholder("例如 Daily/habits.md")
          .setValue(this.plugin.settings.habitFile || "")
          .onChange(async (value) => {
            this.plugin.settings.habitFile = normalizeFileInput(value);
            await this.plugin.savePluginData();
          });
      });

    new Setting(containerEl)
      .setName("同步到今日日记")
      .setDesc("创建、完成、放弃、补记时长时写回到今日日记。")
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.syncToDailyNote !== false)
          .onChange(async (value) => {
            this.plugin.settings.syncToDailyNote = value;
            await this.plugin.savePluginData();
          });
      });
  }
}

class TaskTextModal extends Modal {
  constructor(app, title, placeholder, onSubmit) {
    super(app);
    this.titleText = title;
    this.placeholder = placeholder;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(this.titleText);

    const textarea = contentEl.createEl("textarea", {
      cls: "time-list-modal-textarea",
      attr: { placeholder: this.placeholder },
    });

    const footer = contentEl.createDiv({ cls: "time-list-modal-actions" });
    const cancelButton = footer.createEl("button", { text: "取消" });
    const submitButton = footer.createEl("button", {
      text: "确定",
      cls: "mod-cta",
    });

    cancelButton.addEventListener("click", () => this.close());
    submitButton.addEventListener("click", async () => {
      const value = String(textarea.value || "");
      await this.onSubmit(value);
      this.close();
    });

    window.setTimeout(() => textarea.focus(), 0);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class AppendTimeModal extends Modal {
  constructor(app, task, onSubmit) {
    super(app);
    this.task = task;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(`追加时长: ${this.task.title}`);

    const minutesInput = contentEl.createEl("input", {
      cls: "time-list-modal-input",
      attr: { type: "number", min: "1", placeholder: "分钟，例如 25" },
    });
    const noteInput = contentEl.createEl("input", {
      cls: "time-list-modal-input",
      attr: { type: "text", placeholder: "备注，可选" },
    });

    const footer = contentEl.createDiv({ cls: "time-list-modal-actions" });
    const cancelButton = footer.createEl("button", { text: "取消" });
    const submitButton = footer.createEl("button", {
      text: "追加",
      cls: "mod-cta",
    });

    cancelButton.addEventListener("click", () => this.close());
    submitButton.addEventListener("click", async () => {
      await this.onSubmit({
        minutes: minutesInput.value,
        note: noteInput.value,
      });
      this.close();
    });

    window.setTimeout(() => minutesInput.focus(), 0);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class FinishTaskModal extends Modal {
  constructor(app, task, onSubmit) {
    super(app);
    this.task = task;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(`结束任务: ${this.task.title}`);

    contentEl.createDiv({
      cls: "time-list-modal-hint",
      text: `当前累计 ${formatMinutes(getTaskRecordedMinutes(this.task))}`,
    });

    const summaryInput = contentEl.createEl("textarea", {
      cls: "time-list-modal-textarea time-list-modal-textarea--small",
      attr: { placeholder: "任务总结，可选" },
    });

    const footer = contentEl.createDiv({ cls: "time-list-modal-actions" });
    const cancelButton = footer.createEl("button", { text: "取消" });
    const submitButton = footer.createEl("button", {
      text: "结束任务",
      cls: "mod-cta",
    });

    cancelButton.addEventListener("click", () => this.close());
    submitButton.addEventListener("click", async () => {
      await this.onSubmit({ summary: summaryInput.value });
      this.close();
    });

    window.setTimeout(() => summaryInput.focus(), 0);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class DailyTimeListPlugin extends Plugin {
  async onload() {
    await this.loadPluginData();
    await this.syncLifeRecordsFromDailyNotes();

    this.currentTab = "tasks";
    this.summaryMonth = monthKey(todayKey());
    this.analysisMonth = monthKey(todayKey());
    this.lifeMonth = monthKey(todayKey());
    this.summaryFocusDate = todayKey();
    this.calendarPanelMode = "month";
    this.calendarNoteCache = new Map();
    this.calendarLoadedDates = new Set();
    this.calendarLoadingDates = new Set();
    this.timerHandle = null;
    this.view = null;
    this.lastDailyNoteSyncAt = 0;

    this.registerView(VIEW_TYPE_TIME_LIST, (leaf) => new TimeListView(leaf, this));
    this.addSettingTab(new TimeListSettingTab(this.app, this));

    this.addRibbonIcon("clock", "Daily Time List", () => this.activateView());

    this.addCommand({
      id: "open-time-list",
      name: "打开 Daily Time List 侧栏",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "insert-today-date",
      name: "插入今天日期",
      editorCallback: (editor) => editor.replaceSelection(todayKey()),
      callback: async () => {
        await navigator.clipboard.writeText(todayKey());
        notice(`已复制今天日期: ${todayKey()}`);
      },
    });

    this.registerEvent(this.app.vault.on("modify", (file) => this.handleVaultChange(file)));
    this.registerEvent(this.app.vault.on("create", (file) => this.handleVaultChange(file)));
    this.registerEvent(this.app.vault.on("rename", (file) => this.handleVaultChange(file)));

    this.app.workspace.onLayoutReady(() => {
      this.startTicker();
      this.render();
    });
  }

  async onunload() {
    this.stopTicker();
    await this.app.workspace.detachLeavesOfType(VIEW_TYPE_TIME_LIST);
  }

  async loadPluginData() {
    const stored = (await this.loadData()) || {};
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(stored.settings || {}),
    };
    this.state = {
      ...clone(DEFAULT_STATE),
      ...(stored.state || {}),
      tasks: Array.isArray(stored?.state?.tasks)
        ? stored.state.tasks.map(normalizeTask)
        : [],
    };
    this.state.activePomodoro = normalizeActivePomodoro(this.state.activePomodoro);
    this.state.dismissedHabitTasks = normalizeDismissedHabitTasks(this.state.dismissedHabitTasks);
    this.state.lifeRecords = normalizeLifeRecords(this.state.lifeRecords);
    this.state.tasks = dedupeTasks(this.state.tasks);
  }

  async savePluginData() {
    // Note updates can trigger another sync while a save is in flight; serialize writes to data.json.
    const previousSave = this.pluginDataSaveQueue || Promise.resolve();
    this.pluginDataSaveQueue = previousSave
      .catch(() => undefined)
      .then(() => this.saveData({
        settings: this.settings,
        state: this.state,
      }));
    await this.pluginDataSaveQueue;
  }

  attachView(view) {
    this.view = view;
    this.render();
  }

  detachView(view) {
    if (this.view === view) {
      this.view = null;
    }
  }

  async activateView() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIME_LIST)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) {
        leaf = this.app.workspace.getLeaf("tab");
      }
      await leaf.setViewState({
        type: VIEW_TYPE_TIME_LIST,
        active: true,
      });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  startTicker() {
    this.stopTicker();
    this.timerHandle = window.setInterval(() => {
      if (this.state.activePomodoro) {
        this.render();
      }
    }, 1000);
  }

  stopTicker() {
    if (this.timerHandle) {
      window.clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  handleVaultChange(file) {
    if (!file || typeof file.path !== "string") {
      return;
    }
    if (!this.isDailyNoteScopedFile(file)) {
      return;
    }
    const date = inferDateKeyFromFile(file);
    if (date) {
      this.calendarLoadedDates.delete(date);
      this.calendarNoteCache.delete(date);
    } else {
      this.calendarLoadedDates.clear();
      this.calendarNoteCache.clear();
    }
    void this.syncLifeRecordFromDailyNoteFile(file).then((changed) => {
      if (changed && this.currentTab === "life") {
        this.render();
      }
    });
    if (this.currentTab === "calendar" || this.currentTab === "analysis") {
      this.render();
    }
  }

  async syncLifeRecordsFromDailyNotes() {
    let changed = false;
    const files = this.listDailyFolderMarkdownFiles();
    for (const file of files) {
      changed = await this.syncLifeRecordFromDailyNoteFile(file, false) || changed;
    }
    if (changed) {
      await this.savePluginData();
    }
  }

  async syncLifeRecordFromDailyNoteFile(file, save = true) {
    const date = inferDateKeyFromFile(file);
    if (!date) {
      return false;
    }
    const record = parseLifeRecordBlock(await this.app.vault.cachedRead(file), date);
    if (!record) {
      return false;
    }
    const previous = normalizeLifeRecord(this.state.lifeRecords?.[date]);
    if (JSON.stringify(previous) === JSON.stringify(record)) {
      return false;
    }
    this.state.lifeRecords[date] = record;
    if (save) {
      await this.savePluginData();
    }
    return true;
  }

  render() {
    if (!this.view) {
      return;
    }

    const root = this.view.contentEl;
    root.empty();

    const wrapper = root.createDiv({ cls: "time-list-root" });

    const toolbar = wrapper.createDiv({ cls: "time-list-toolbar-card" });

    const header = toolbar.createDiv({ cls: "time-list-header" });
    header.createEl("div", {
      cls: "time-list-date",
      text: todayKey(),
    });

    const headerActions = header.createDiv({ cls: "time-list-header-actions" });
    if (this.settings.habitFile) {
      addIconButton(headerActions, "list-plus", "导入习惯任务", () => this.importHabitTasks({
        silent: false,
        includeDismissed: true,
      }));
    }
    addIconButton(headerActions, "heart-pulse", "生活打卡", () => {
      this.currentTab = "life";
      this.render();
    });
    addIconButton(headerActions, "refresh-cw", "刷新", () => this.refreshToday(false));
    addIconButton(headerActions, "settings", "设置", () => this.openSettings());

    const tabs = toolbar.createDiv({ cls: "time-list-tabs" });
    addIconButton(tabs, "list-todo", "任务", () => {
      this.currentTab = "tasks";
      this.render();
    }, this.currentTab === "tasks" ? "is-active" : "");
    addIconButton(tabs, "pie-chart", "总结", () => {
      this.currentTab = "summary";
      this.render();
    }, this.currentTab === "summary" ? "is-active" : "");
    addIconButton(tabs, "calendar", "日历", () => {
      this.currentTab = "calendar";
      this.render();
    }, this.currentTab === "calendar" ? "is-active" : "");
    addIconButton(tabs, "chart-no-axes-combined", "分析", () => {
      this.currentTab = "analysis";
      this.render();
    }, this.currentTab === "analysis" ? "is-active" : "");
    addIconButton(tabs, "heart-pulse", "生活", () => {
      this.currentTab = "life";
      this.render();
    }, this.currentTab === "life" ? "is-active" : "");

    if (this.currentTab === "tasks") {
      this.renderCreateRow(toolbar);
    }

    this.renderPomodoro(wrapper);

    if (this.currentTab === "summary") {
      this.renderSummary(wrapper);
    } else if (this.currentTab === "calendar") {
      this.renderCalendar(wrapper);
    } else if (this.currentTab === "analysis") {
      this.renderAnalysis(wrapper);
    } else if (this.currentTab === "life") {
      this.renderLife(wrapper);
    } else {
      this.renderTasks(wrapper);
    }
  }

  renderPomodoro(wrapper) {
    const active = this.state.activePomodoro;
    if (!active) {
      return;
    }

    const task = this.findTask(active.taskId);
    const card = wrapper.createDiv({ cls: "time-list-timer" });
    card.createEl("div", {
      cls: "time-list-timer-title",
      text: task ? task.title : "任务已不存在",
    });
    card.createEl("div", {
      cls: "time-list-timer-clock",
      text: formatClock(getActiveElapsedMs(active)),
    });

    const actions = card.createDiv({ cls: "time-list-inline-actions" });
    if (active.isPaused) {
      addIconButton(actions, "play", "继续", () => this.resumePomodoro(), "mod-cta");
    } else {
      addIconButton(actions, "pause", "暂停", () => this.pausePomodoro());
    }
    addIconButton(actions, "square", "停止并记录", () => this.stopPomodoro(true), "mod-cta");
    addIconButton(actions, "x", "取消", () => this.stopPomodoro(false));
  }

  renderCreateRow(parent) {
    const row = parent.createDiv({ cls: "time-list-create-row" });
    const button = row.createEl("button", {
      cls: "time-list-create-button mod-cta",
      attr: {
        type: "button",
        "aria-label": "新建任务",
        title: "新建任务",
      },
    });
    appendInlineIcon(button, "plus");
    button.createEl("strong", { text: "新建任务" });
    button.addEventListener("click", () => this.openCreateTaskModal());
  }

  renderTasks(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section" });

    const tasks = sortTasks(this.getTodayTasks());
    if (tasks.length === 0) {
      section.createDiv({
        cls: "time-list-empty",
        text: "今天还没有任务。",
      });
      return;
    }

    tasks.forEach((task) => {
      const status = task.status || "pending";
      const item = section.createDiv({
        cls: `time-list-task time-list-task--${status}`,
      });

      const top = item.createDiv({ cls: "time-list-task-top" });
      const titleWrap = top.createDiv({ cls: "time-list-task-title-wrap" });
      titleWrap.createEl("strong", { text: task.title });

      const timeWrap = top.createDiv({ cls: "time-list-task-time" });
      appendInlineIcon(timeWrap, "clock");
      timeWrap.createSpan({ text: formatCompactMinutes(getVisibleTaskMinutes(task)) });

      const actions = item.createDiv({ cls: "time-list-inline-actions time-list-task-actions" });
      if (status === "pending") {
        addIconButton(actions, "plus", "补时长", () => this.openAppendTimeModal(task.id));
        addIconButton(actions, "timer", "番茄", () => this.startPomodoro(task.id), this.state.activePomodoro ? "is-disabled" : "");
        addIconButton(actions, "check", "结束", () => this.openFinishTaskModal(task.id), "mod-cta");
        addIconButton(actions, "x", "放弃", () => this.abandonTask(task.id));
      } else {
        addIconButton(actions, "undo-2", "恢复", () => this.reopenTask(task.id));
        addIconButton(actions, "trash-2", "删除", () => this.deleteTask(task.id));
      }
    });
  }

  renderSummary(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-summary-section" });
    const tasks = this.getTodayTasks();
    const completed = tasks.filter((task) => task.status === "completed");
    const totalCompleted = completed.reduce((sum, task) => sum + (task.actualMinutes || 0), 0);

    const metrics = section.createDiv({ cls: "time-list-metrics" });
    this.renderMetricCard(metrics, "完成用时", formatCompactMinutes(totalCompleted), "clock");
    this.renderMetricCard(metrics, "完成任务数", `${completed.length} / ${tasks.length}`, "check");

    const summaryLayout = section.createDiv({ cls: "time-list-summary-layout" });
    this.renderSummaryChart(summaryLayout, completed, totalCompleted);
  }

  renderCalendar(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-calendar-section" });
    this.ensureCalendarDataForCurrentView();
    this.renderSummaryCalendar(section);
  }

  renderAnalysis(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-analysis-section" });
    const monthDates = getDatesInMonth(this.analysisMonth);
    const currentDates = this.analysisMonth === monthKey(todayKey())
      ? monthDates.filter((date) => date <= todayKey())
      : monthDates;
    const previousMonth = shiftMonthKey(this.analysisMonth, -1);
    const previousDates = getDatesInMonth(previousMonth).slice(0, currentDates.length);
    void this.ensureCalendarDatesLoaded([...currentDates, ...previousDates]);

    const toolbar = section.createDiv({ cls: "time-list-summary-card time-list-analysis-toolbar" });
    const controls = toolbar.createDiv({ cls: "time-list-calendar-toolbar" });
    const left = controls.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(left, "chevron-left", "上个月", () => {
      this.analysisMonth = shiftMonthKey(this.analysisMonth, -1);
      this.render();
    });
    const title = controls.createDiv({ cls: "time-list-calendar-title" });
    appendInlineIcon(title, "chart-no-axes-combined");
    title.createEl("strong", { text: `${formatMonthTitle(this.analysisMonth)} 分析` });
    const right = controls.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(right, "rotate-ccw", "回到本月", () => {
      this.analysisMonth = monthKey(todayKey());
      this.render();
    });
    addIconButton(right, "chevron-right", "下个月", () => {
      this.analysisMonth = shiftMonthKey(this.analysisMonth, 1);
      this.render();
    });

    const currentTasks = this.getCalendarTasksForDates(currentDates);
    const previousTasks = this.getCalendarTasksForDates(previousDates);
    const analysis = buildMonthlyAnalysis(currentTasks, previousTasks, currentDates);
    const metrics = section.createDiv({ cls: "time-list-metrics" });
    this.renderMetricCard(metrics, "投入时长", formatCompactMinutes(analysis.trackedMinutes), "clock");
    this.renderMetricCard(metrics, "完成率", formatPercent(analysis.completedCount, analysis.totalTasks), "check");
    this.renderMetricCard(metrics, "完成任务", `${analysis.completedCount} 项`, "circle-check");
    this.renderMetricCard(metrics, "活跃天数", `${analysis.activeDays} 天`, "calendar-days");
    this.renderMetricCard(metrics, "活跃日均", formatCompactMinutes(analysis.averageActiveDayMinutes), "gauge");
    this.renderMetricCard(metrics, "投入环比", formatSignedPercent(analysis.trackedMinutes, analysis.previousTrackedMinutes), "trending-up");

    this.renderAnalysisTrend(section, analysis);
    this.renderAnalysisRanking(section, analysis);
    this.renderAnalysisRhythm(section, analysis);

    const card = section.createDiv({ cls: "time-list-summary-card time-list-insights-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "sparkles");
    head.createEl("strong", { text: "自我洞察" });
    head.createSpan({ cls: "time-list-analysis-subtitle", text: "仅展示有足够记录支撑的变化" });
    const list = card.createDiv({ cls: "time-list-insights" });
    analysis.insights.forEach((insight) => {
      const item = list.createDiv({ cls: "time-list-insight" });
      appendInlineIcon(item, insight.icon);
      item.createSpan({ text: insight.text });
    });
  }

  renderLife(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-life-section" });
    const today = todayKey();
    const record = this.getLifeRecord(today);
    const checkin = section.createDiv({ cls: "time-list-summary-card time-list-life-checkin" });
    const head = checkin.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "heart-pulse");
    head.createEl("strong", { text: "今天的生活打卡" });
    head.createSpan({ cls: "time-list-analysis-subtitle", text: today });

    const sleepGrid = checkin.createDiv({ cls: "time-list-life-fields" });
    const wakeInput = this.renderLifeTimeField(sleepGrid, "起床时间", record.wakeTime);
    const sleepInput = this.renderLifeTimeField(sleepGrid, "昨晚入睡（24 小时制）", record.sleepTime);
    const energyInput = this.renderLifeSelectField(sleepGrid, "今天精力", record.energy, [
      ["", "未记录"], ["low", "低"], ["medium", "中"], ["high", "高"],
    ]);
    const moodInput = this.renderLifeSelectField(sleepGrid, "今天心情", record.mood, [
      ["", "未记录"], ["low", "差"], ["medium", "普通"], ["high", "好"],
    ]);
    checkin.createDiv({
      cls: "time-list-life-hint",
      text: "例如晚上 10:33 请填写 22:33；生活打卡按今天保存，月度睡眠统计会归到实际入睡那一晚。",
    });

    const meals = checkin.createDiv({ cls: "time-list-life-meals" });
    meals.createEl("strong", { text: "三餐记录" });
    const mealInputs = {};
    LIFE_MEALS.forEach(([key, label]) => {
      const meal = record.meals[key] || {};
      const row = meals.createDiv({ cls: "time-list-life-meal-row" });
      row.createSpan({ text: label });
      const source = createSelect(row, meal.source, LIFE_MEAL_SOURCES);
      const quality = createSelect(row, meal.quality, LIFE_MEAL_QUALITIES);
      mealInputs[key] = { source, quality };
    });

    const actions = checkin.createDiv({ cls: "time-list-modal-actions" });
    const save = actions.createEl("button", { text: "保存生活打卡", cls: "mod-cta" });
    save.addEventListener("click", async () => {
      const nextRecord = normalizeLifeRecord({
        wakeTime: wakeInput.value,
        sleepTime: sleepInput.value,
        energy: energyInput.value,
        mood: moodInput.value,
        meals: Object.fromEntries(LIFE_MEALS.map(([key]) => [key, {
          source: mealInputs[key].source.value,
          quality: mealInputs[key].quality.value,
        }])),
      });
      const sleepMinutes = getSleepMinutes(nextRecord.sleepTime, nextRecord.wakeTime);
      if (sleepMinutes > 0 && (sleepMinutes < 2 * 60 || sleepMinutes > 16 * 60)) {
        notice("睡眠时长异常，请确认入睡时间使用 24 小时制，例如晚上 10:33 应填写 22:33。");
        return;
      }
      this.state.lifeRecords[today] = nextRecord;
      await this.savePluginData();
      const synced = await this.syncLifeRecordToDailyNote(today, nextRecord);
      notice(synced ? "生活打卡已保存到今日日记" : "生活打卡已保存到插件数据");
      this.render();
    });

    const monthCard = section.createDiv({ cls: "time-list-summary-card time-list-life-month" });
    const monthToolbar = monthCard.createDiv({ cls: "time-list-card-head time-list-calendar-toolbar" });
    const left = monthToolbar.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(left, "chevron-left", "上个月", () => {
      this.lifeMonth = shiftMonthKey(this.lifeMonth, -1);
      this.render();
    });
    const monthTitle = monthToolbar.createDiv({ cls: "time-list-calendar-title" });
    appendInlineIcon(monthTitle, "calendar-days");
    monthTitle.createEl("strong", { text: `${formatMonthTitle(this.lifeMonth)} 生活概览` });
    const right = monthToolbar.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(right, "rotate-ccw", "回到本月", () => {
      this.lifeMonth = monthKey(todayKey());
      this.render();
    });
    addIconButton(right, "chevron-right", "下个月", () => {
      this.lifeMonth = shiftMonthKey(this.lifeMonth, 1);
      this.render();
    });

    const summary = buildLifeSummary(this.getLifeRecordsForMonth(this.lifeMonth, true), this.lifeMonth);
    const metrics = monthCard.createDiv({ cls: "time-list-metrics time-list-metrics--life" });
    this.renderMetricCard(metrics, "打卡天数", `${summary.recordDays} 天`, "calendar-check");
    this.renderMetricCard(metrics, "平均睡眠", summary.averageSleepMinutes ? formatCompactMinutes(summary.averageSleepMinutes) : "--", "bed-double");
    this.renderMetricCard(metrics, "熬夜天数", `${summary.lateSleepDays} 天`, "moon");
    this.renderMetricCard(metrics, "早起天数", `${summary.earlyWakeDays} 天`, "sunrise");
    this.renderMetricCard(metrics, "睡眠不足", `${summary.shortSleepDays} 天`, "triangle-alert");
    this.renderMetricCard(metrics, "三餐记全", `${summary.fullMealRecordDays} 天`, "utensils-crossed");

    const breakdown = monthCard.createDiv({ cls: "time-list-life-summary-grid" });
    this.renderLifeBreakdownCard(
      breakdown,
      "状态分布",
      "activity",
      [
        ...LIFE_LEVEL_SUMMARY.map(([key, label]) => ({
          label: `精力${label}`,
          count: summary.energyCounts[key],
          total: summary.energyDays,
          unit: "天",
        })),
        ...[["high", "好"], ["medium", "普通"], ["low", "差"]].map(([key, label]) => ({
          label: `心情${label}`,
          count: summary.moodCounts[key],
          total: summary.moodDays,
          unit: "天",
        })),
      ],
      "还没有精力或心情记录。",
      summary.energyDays || summary.moodDays ? `平均精力 ${formatLifeScore(summary.averageEnergyScore)} · 平均心情 ${formatLifeScore(summary.averageMoodScore)}` : "",
    );
    this.renderLifeBreakdownCard(
      breakdown,
      "就餐方式",
      "utensils-crossed",
      [
        ...LIFE_MEAL_SUMMARY.map(([key, label]) => ({
          label,
          count: summary.mealCounts[key],
          total: summary.trackedMeals,
          unit: "餐",
        })),
        {
          label: "未吃",
          count: summary.mealCounts.skip,
          total: summary.trackedMeals,
          unit: "餐",
        },
      ],
      "这个月还没有三餐记录。",
      summary.trackedMeals ? `共记录 ${summary.trackedMeals} 餐` : "",
    );
    this.renderLifeBreakdownCard(
      breakdown,
      "饮食感受",
      "chef-hat",
      [
        { label: "均衡", count: summary.mealQualityCounts.balanced, total: summary.trackedMealQualities, unit: "餐" },
        { label: "重口", count: summary.mealQualityCounts.heavy, total: summary.trackedMealQualities, unit: "餐" },
        { label: "应付", count: summary.mealQualityCounts.quick, total: summary.trackedMealQualities, unit: "餐" },
      ],
      "这个月还没有饮食感受记录。",
      summary.trackedMealQualities ? `共记录 ${summary.trackedMealQualities} 次感受` : "",
    );
    this.renderLifeBreakdownCard(
      breakdown,
      "餐次记录",
      "list-checks",
      LIFE_MEALS.map(([key, label]) => ({
        label,
        count: summary.mealSlotCounts[key],
        total: summary.recordDays,
        unit: "天",
      })),
      "这个月还没有生活打卡。",
      summary.recordDays ? `按 ${summary.recordDays} 个打卡日统计` : "",
    );
  }

  renderLifeTimeField(parent, label, value) {
    const field = parent.createDiv({ cls: "time-list-life-field" });
    field.createSpan({ text: label });
    return field.createEl("input", { attr: { type: "time", value: value || "" } });
  }

  renderLifeSelectField(parent, label, value, options) {
    const field = parent.createDiv({ cls: "time-list-life-field" });
    field.createSpan({ text: label });
    return createSelect(field, value, options);
  }

  getLifeRecord(date) {
    return normalizeLifeRecord(this.state.lifeRecords?.[date]);
  }

  getLifeRecordsForMonth(month, includeBoundaryDay = false) {
    const dates = getDatesInMonth(month);
    if (includeBoundaryDay && dates.length > 0) {
      dates.push(shiftDateKey(dates[dates.length - 1], 1));
    }
    return dates
      .map((date) => ({ ...this.getLifeRecord(date), date }))
      .filter((record) => hasLifeRecord(record));
  }

  async syncLifeRecordToDailyNote(date, record) {
    const file = await this.ensureDailyNoteFile(date);
    if (!file) {
      return false;
    }
    const current = await this.app.vault.cachedRead(file);
    const block = buildLifeRecordBlock(record, date);
    const legacyPattern = /<!--\s*time-list:life:start\s*-->[\s\S]*?<!--\s*time-list:life:end\s*-->\s*/g;
    const calloutPattern = new RegExp(`> \\[!${escapeRegExp(LIFE_CALLOUT_TYPE)}\\] 生活打卡 · ${escapeRegExp(date)}(?:\\r?\\n>[^\\r\\n]*)*\\s*`, "g");
    const withoutLegacy = current.replace(legacyPattern, "").replace(/\s*$/, "");
    const next = calloutPattern.test(withoutLegacy)
      ? withoutLegacy.replace(calloutPattern, `${block}\n`)
      : `${withoutLegacy}\n\n${block}\n`;
    if (next !== current) {
      await this.app.vault.modify(file, next);
    }
    return true;
  }

  renderAnalysisTrend(parent, analysis) {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-analysis-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "chart-column");
    head.createEl("strong", { text: "每日投入趋势" });
    const stats = card.createDiv({ cls: "time-list-analysis-subtitle" });
    stats.setText(analysis.peakDay ? `峰值：${analysis.peakDay.date.slice(8)} 日，${formatCompactMinutes(analysis.peakDay.minutes)}` : "本月暂无投入记录");
    const trend = card.createDiv({ cls: "time-list-analysis-trend" });
    analysis.daily.forEach((day) => {
      const item = trend.createDiv({
        cls: `time-list-analysis-day${day.minutes > 0 ? " is-active" : ""}`,
        attr: { title: `${day.date}：${formatCompactMinutes(day.minutes)}，完成 ${day.completedCount}/${day.totalTasks} 项` },
      });
      item.createDiv({
        cls: "time-list-analysis-day-bar",
        attr: { style: day.minutes > 0 && analysis.maxDailyMinutes > 0 ? `height:${Math.max(8, Math.round((day.minutes / analysis.maxDailyMinutes) * 100))}%` : "" },
      });
      item.createSpan({ text: String(Number(day.date.slice(8))) });
    });
  }

  renderAnalysisRanking(parent, analysis) {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-analysis-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "list-ordered");
    head.createEl("strong", { text: "任务投入排行" });
    const list = card.createDiv({ cls: "time-list-analysis-ranking" });
    if (analysis.taskRanking.length === 0) {
      list.createDiv({ cls: "time-list-empty time-list-empty--compact", text: "还没有可排序的投入记录。" });
      return;
    }
    analysis.taskRanking.forEach((task, index) => {
      const row = list.createDiv({ cls: "time-list-analysis-ranking-row" });
      row.createSpan({ cls: "time-list-analysis-rank", text: String(index + 1) });
      const label = row.createDiv({ cls: "time-list-analysis-ranking-label" });
      label.createEl("strong", { text: task.title });
      label.createSpan({ text: `完成 ${task.completedCount}/${task.count} 项 · ${formatPercent(task.minutes, analysis.trackedMinutes)}` });
      row.createEl("strong", { text: formatCompactMinutes(task.minutes) });
    });
  }

  renderAnalysisRhythm(parent, analysis) {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-analysis-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "clock-3");
    head.createEl("strong", { text: "完成节奏" });
    const list = card.createDiv({ cls: "time-list-analysis-rhythm" });
    const maxCount = Math.max(0, ...analysis.rhythmGroups.map((item) => item.count));
    analysis.rhythmGroups.forEach((item) => {
      const row = list.createDiv({ cls: "time-list-analysis-rhythm-row" });
      row.createSpan({ text: item.label });
      const track = row.createDiv({ cls: "time-list-analysis-rhythm-track" });
      track.createDiv({
        cls: "time-list-analysis-rhythm-fill",
        attr: { style: item.count > 0 && maxCount > 0 ? `width:${Math.max(8, Math.round((item.count / maxCount) * 100))}%` : "" },
      });
      row.createEl("strong", { text: `${item.count} 项` });
    });
  }

  renderMetricCard(parent, label, value, iconName) {
    const card = parent.createDiv({ cls: "time-list-metric" });
    const head = card.createDiv({ cls: "time-list-metric-head" });
    appendInlineIcon(head, iconName);
    head.createSpan({ text: label });
    card.createEl("strong", { text: value });
  }

  renderLifeBreakdownCard(parent, title, iconName, rows, emptyText, subtitle = "") {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-life-breakdown-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, iconName);
    head.createEl("strong", { text: title });
    if (subtitle) {
      card.createDiv({ cls: "time-list-analysis-subtitle", text: subtitle });
    }
    const visibleRows = (Array.isArray(rows) ? rows : []).filter((row) => (Number(row?.count) || 0) > 0 || (Number(row?.total) || 0) > 0);
    if (visibleRows.length === 0) {
      card.createDiv({ cls: "time-list-empty time-list-empty--compact", text: emptyText });
      return;
    }
    const list = card.createDiv({ cls: "time-list-life-meal-summary" });
    visibleRows.forEach((row) => {
      const count = Number(row.count) || 0;
      const total = Number(row.total) || 0;
      const percent = total > 0 ? Math.round((count / total) * 100) : 0;
      const item = list.createDiv({ cls: "time-list-life-summary-row" });
      item.createSpan({ text: row.label });
      item.createDiv({ cls: "time-list-life-summary-bar" }).createDiv({
        cls: "time-list-life-summary-fill",
        attr: { style: percent > 0 ? `width:${Math.max(8, percent)}%` : "" },
      });
      item.createEl("strong", {
        text: total > 0 ? `${count} ${row.unit || ""} · ${percent}%` : `${count} ${row.unit || ""}`.trim(),
      });
    });
  }

  renderSummaryChart(parent, completed, totalCompleted) {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-chart-card" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "pie-chart");
    head.createEl("strong", { text: "今日时间分布" });

    const chartTasks = completed
      .map((task) => ({ ...task, chartMinutes: Number(task.actualMinutes) || getVisibleTaskMinutes(task) }))
      .filter((task) => task.chartMinutes > 0)
      .sort((a, b) => b.chartMinutes - a.chartMinutes);

    const shell = card.createDiv({ cls: "time-list-chart-shell" });
    const chart = shell.createDiv({ cls: "time-list-chart" });
    chart.innerHTML = renderPieSvg(chartTasks, totalCompleted);

    const bars = shell.createDiv({ cls: "time-list-bars" });
    if (chartTasks.length === 0) {
      bars.createDiv({
        cls: "time-list-empty time-list-empty--compact",
        text: "还没有可统计的完成时长。",
      });
      return;
    }

    chartTasks.forEach((task, index) => {
      const row = bars.createDiv({ cls: "time-list-bar" });
      const label = row.createDiv({ cls: "time-list-bar-label" });
      const title = label.createDiv({ cls: "time-list-bar-title" });
      title.createEl("i", {
        attr: { style: `background:${PIE_COLORS[index % PIE_COLORS.length]}` },
      });
      title.createSpan({ text: task.title });
      label.createSpan({
        text: `${formatMinutes(task.chartMinutes)} · ${formatPercent(task.chartMinutes, totalCompleted)}`,
      });

      const track = row.createDiv({ cls: "time-list-bar-track" });
      track.createDiv({
        cls: "time-list-bar-fill",
        attr: {
          style: `width:${Math.max(4, Math.round((task.chartMinutes / totalCompleted) * 100))}%;background:${PIE_COLORS[index % PIE_COLORS.length]}`,
        },
      });
    });
  }

  renderSummaryCalendar(parent) {
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-calendar-card" });
    const isTimelineView = this.calendarPanelMode === "timeline";
    const toolbar = card.createDiv({ cls: "time-list-card-head time-list-calendar-toolbar" });
    const left = toolbar.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(left, "chevron-left", isTimelineView ? "前一天" : "上个月", () => {
      if (isTimelineView) {
        this.summaryFocusDate = shiftDateKey(this.summaryFocusDate, -1);
        this.summaryMonth = monthKey(this.summaryFocusDate);
      } else {
        this.summaryMonth = shiftMonthKey(this.summaryMonth, -1);
        this.summaryFocusDate = clampFocusDateToMonth(this.summaryFocusDate, this.summaryMonth);
      }
      this.render();
    });
    const title = toolbar.createDiv({ cls: "time-list-calendar-title" });
    appendInlineIcon(title, isTimelineView ? "history" : "calendar");
    title.createEl("strong", {
      text: isTimelineView ? formatCalendarDetailTitle(this.summaryFocusDate) : formatMonthTitle(this.summaryMonth),
    });
    const right = toolbar.createDiv({ cls: "time-list-inline-actions" });
    addIconButton(
      right,
      isTimelineView ? "calendar" : "history",
      isTimelineView ? "切换到日历" : "切换到时间线",
      () => {
        this.calendarPanelMode = isTimelineView ? "month" : "timeline";
        this.render();
      }
    );
    addIconButton(right, "rotate-ccw", isTimelineView ? "回到今天" : "回到本月", () => {
      this.summaryMonth = monthKey(todayKey());
      this.summaryFocusDate = todayKey();
      this.render();
    });
    addIconButton(right, "chevron-right", isTimelineView ? "后一天" : "下个月", () => {
      if (isTimelineView) {
        this.summaryFocusDate = shiftDateKey(this.summaryFocusDate, 1);
        this.summaryMonth = monthKey(this.summaryFocusDate);
      } else {
        this.summaryMonth = shiftMonthKey(this.summaryMonth, 1);
        this.summaryFocusDate = clampFocusDateToMonth(this.summaryFocusDate, this.summaryMonth);
      }
      this.render();
    });

    if (isTimelineView) {
      this.renderSummaryTimeline(card, this.summaryFocusDate, { embedded: true });
      return;
    }

    const weekHead = card.createDiv({ cls: "time-list-calendar-weekhead" });
    WEEKDAY_SHORT.forEach((day) => {
      weekHead.createDiv({ cls: "time-list-calendar-weekday", text: day });
    });

    const grid = card.createDiv({ cls: "time-list-calendar-grid" });
    const dates = getMonthGridDates(this.summaryMonth);
    const summaries = summarizeTasksByDate(this.getCalendarTasksForDates(dates));
    const maxMinutes = Math.max(0, ...dates.map((date) => summaries.get(date)?.trackedMinutes || 0));

    dates.forEach((date) => {
      const summary = summaries.get(date) || buildEmptyDateSummary();
      const cell = grid.createDiv({
        cls: [
          "time-list-calendar-cell",
          date.slice(0, 7) !== this.summaryMonth ? "is-outside" : "",
          date === todayKey() ? "is-today" : "",
          date === this.summaryFocusDate ? "is-selected" : "",
          summary.trackedMinutes > 0 ? `is-level-${calendarIntensity(summary.trackedMinutes, maxMinutes)}` : "",
        ].filter(Boolean).join(" "),
      });
      cell.setAttribute("role", "button");
      cell.setAttribute("tabindex", "0");
      cell.setAttribute("aria-label", `${date} ${summary.totalTasks ? `${summary.completedCount}/${summary.totalTasks}` : "无任务"}`);
      cell.addEventListener("click", () => {
        this.summaryFocusDate = date;
        this.render();
      });
      cell.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.summaryFocusDate = date;
          this.render();
        }
      });

      const top = cell.createDiv({ cls: "time-list-calendar-cell-top" });
      top.createDiv({
        cls: "time-list-calendar-date",
        text: String(Number(date.slice(8))),
      });
      top.createDiv({
        cls: "time-list-calendar-total",
        text: summary.trackedMinutes > 0 ? formatCompactMinutes(summary.trackedMinutes) : "0m",
      });

      const bottle = cell.createDiv({ cls: "time-list-calendar-bottle" });
      const neck = bottle.createDiv({ cls: "time-list-calendar-bottle-neck" });
      if (summary.trackedItems.length > 0) {
        neck.setAttribute(
          "aria-label",
          summary.trackedItems
            .map((item) => `${item.title} ${formatCompactMinutes(item.minutes)}`)
            .join("，")
        );
      }
      const body = bottle.createDiv({ cls: "time-list-calendar-bottle-body" });
      const fillRatio = summary.trackedMinutes > 0 && maxMinutes > 0
        ? summary.trackedMinutes / maxMinutes
        : 0;
      const fill = body.createDiv({
        cls: "time-list-calendar-bottle-fill",
        attr: {
          style: fillRatio > 0 ? `height:${Math.round(fillRatio * 100)}%;` : "",
        },
      });
      if (summary.trackedItems.length > 0) {
        const sortedItems = [...summary.trackedItems].sort((a, b) => b.minutes - a.minutes);
        sortedItems.forEach((item, index) => {
          fill.createDiv({
            cls: "time-list-calendar-bottle-segment",
            attr: {
              style: `flex:${Math.max(1, item.minutes)};background:${CALENDAR_CAPSULE_COLORS[index % CALENDAR_CAPSULE_COLORS.length]};`,
              title: `${item.title} · ${formatCompactMinutes(item.minutes)}`,
            },
          });
        });
      } else {
        fill.addClass("is-empty");
      }

      cell.createDiv({
        cls: "time-list-calendar-count",
        text: summary.completedCount > 0 ? `${summary.completedCount} 项` : (summary.totalTasks > 0 ? "待完成" : ""),
      });
    });
  }

  renderSummaryTimeline(parent, focusDate, options = {}) {
    const card = options.embedded
      ? parent.createDiv({ cls: "time-list-calendar-detail time-list-calendar-detail--embedded" })
      : parent.createDiv({ cls: "time-list-summary-card time-list-calendar-detail" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "history");
    head.createEl("strong", { text: options.embedded ? "时间线" : formatCalendarDetailTitle(focusDate) });

    const dayTasks = sortTasks(this.getCalendarTasksForDate(focusDate));
    const entries = this.buildCalendarTimelineEntries(dayTasks, focusDate);
    const timeline = card.createDiv({ cls: "time-list-calendar-footprint" });
    if (entries.length === 0) {
      timeline.createDiv({
        cls: "time-list-empty",
        text: dayTasks.length ? "这一天还没有可追踪的 time line 记录。" : "这一天还没有任务。",
      });
      return;
    }

    const totalTimelineMinutes = Math.max(1, entries.reduce((sum, entry) => sum + Math.max(1, Number(entry.minutes) || 0), 0));
    const pixelsPerMinute = Math.min(1.2, Math.max(0.55, 320 / totalTimelineMinutes));
    entries.forEach((entry) => {
      const minutes = Math.max(1, Number(entry.minutes) || 0);
      const rowHeight = Math.max(34, Math.round(minutes * pixelsPerMinute));
      const row = timeline.createDiv({
        cls: "time-list-calendar-footprint-item",
        attr: {
          style: `--timeline-row-height:${rowHeight}px`,
        },
      });
      row.createDiv({
        cls: "time-list-calendar-footprint-time",
        text: entry.hasTime
          ? entry.kind === "pomodoro"
            ? formatTimeRange(entry.startedAt, entry.endedAt)
            : formatTimeOfDay(entry.recordedAt)
          : "未记录时间",
      });
      row.createDiv({ cls: "time-list-calendar-footprint-axis" });
      const body = row.createDiv({ cls: "time-list-calendar-footprint-body" });
      body.createEl("strong", { text: entry.taskTitle });
      body.createEl("span", { text: formatCompactMinutes(entry.minutes) });
    });
  }

  renderMiniMetric(parent, label, value) {
    const item = parent.createDiv({ cls: "time-list-calendar-mini-metric" });
    item.createSpan({ text: label });
    item.createEl("strong", { text: value });
  }

  ensureCalendarDataForCurrentView() {
    const dates = this.calendarPanelMode === "timeline"
      ? [this.summaryFocusDate]
      : getMonthGridDates(this.summaryMonth);
    void this.ensureCalendarDatesLoaded(dates);
  }

  async ensureCalendarDatesLoaded(dates) {
    const uniqueDates = [...new Set(
      (Array.isArray(dates) ? dates : [])
        .map((value) => String(value || "").trim())
        .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    )];
    const pending = uniqueDates.filter((date) => !this.calendarLoadedDates.has(date) && !this.calendarLoadingDates.has(date));
    if (pending.length === 0) {
      return false;
    }

    let changed = false;
    for (const date of pending) {
      this.calendarLoadingDates.add(date);
      try {
        changed = await this.loadCalendarNoteForDate(date) || changed;
      } finally {
        this.calendarLoadingDates.delete(date);
      }
    }

    if (changed && (this.currentTab === "calendar" || this.currentTab === "analysis")) {
      this.render();
    }
    return changed;
  }

  async loadCalendarNoteForDate(date) {
    const file = this.findDailyNoteFile(date);
    const nextTasks = file
      ? dedupeTasks(parseDailyNoteTasks(await this.app.vault.cachedRead(file), date).map((task) => normalizeTask(task)))
      : [];
    const previous = JSON.stringify(this.calendarNoteCache.get(date) || []);
    const next = JSON.stringify(nextTasks);
    this.calendarLoadedDates.add(date);
    this.calendarNoteCache.set(date, nextTasks);
    return previous !== next;
  }

  getCalendarTasksForDate(date) {
    const fromNotes = this.calendarNoteCache.get(date) || [];
    const fromState = this.state.tasks.filter((task) => task.date === date);
    return dedupeTasks([...fromState, ...fromNotes]);
  }

  getCalendarTasksForDates(dates) {
    return [...new Set(Array.isArray(dates) ? dates : [])]
      .flatMap((date) => this.getCalendarTasksForDate(date));
  }

  buildCalendarTimelineEntries(tasks, focusDate) {
    const entries = [];
    tasks.forEach((task) => {
      normalizeManualEntries(task.manualEntries).forEach((item) => {
        const recordedAt = normalizeTimestamp(item.recordedAt);
        if (recordedAt && !isTimestampOnDate(recordedAt, focusDate)) {
          return;
        }
        entries.push({
          id: `${task.id}-manual-${item.id}`,
          kind: "manual",
          taskTitle: task.title,
          minutes: item.minutes,
          note: item.note || "",
          recordedAt,
          hasTime: Boolean(recordedAt),
          sortAt: recordedAt || null,
        });
      });

      normalizePomodoros(task.pomodoros).forEach((item) => {
        const startedAt = normalizeTimestamp(item.startedAt);
        const endedAt = normalizeTimestamp(item.endedAt);
        if ((startedAt || endedAt)
          && !isTimestampOnDate(startedAt, focusDate)
          && !isTimestampOnDate(endedAt, focusDate)) {
          return;
        }
        entries.push({
          id: `${task.id}-pomodoro-${item.id}`,
          kind: "pomodoro",
          taskTitle: task.title,
          minutes: item.minutes,
          startedAt,
          endedAt,
          note: "",
          hasTime: Boolean(startedAt || endedAt),
          sortAt: endedAt || startedAt || null,
        });
      });
    });

    return entries.sort((left, right) => {
      const leftTime = Number.isFinite(left.sortAt) ? left.sortAt : Number.MAX_SAFE_INTEGER;
      const rightTime = Number.isFinite(right.sortAt) ? right.sortAt : Number.MAX_SAFE_INTEGER;
      return leftTime - rightTime || left.taskTitle.localeCompare(right.taskTitle, "zh-Hans-CN");
    });
  }

  openSettings() {
    this.app.setting.open();
    this.app.setting.openTabById(this.manifest.id);
  }

  openCreateTaskModal() {
    new TaskTextModal(
      this.app,
      "新建任务",
      "一行一个任务名",
      async (value) => this.addTasks(value)
    ).open();
  }

  openAppendTimeModal(taskId) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }
    new AppendTimeModal(this.app, task, async (payload) => {
      await this.appendManualTime(taskId, payload);
    }).open();
  }

  openFinishTaskModal(taskId) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }
    new FinishTaskModal(this.app, task, async (payload) => {
      await this.finishTask(taskId, payload);
    }).open();
  }

  getTodayTasks() {
    return this.state.tasks.filter((task) => task.date === todayKey());
  }

  findTask(taskId) {
    return this.state.tasks.find((task) => task.id === taskId);
  }

  async addTasks(rawText) {
    const titles = parseTaskTitles(rawText);
    if (titles.length === 0) {
      notice("先写任务名称，一行一个。");
      return;
    }

    const existing = new Set(this.getTodayTasks().map((task) => normalizeTitleKey(task.title)));
    const nextTitles = titles.filter((title) => !existing.has(normalizeTitleKey(title)));
    if (nextTitles.length === 0) {
      notice("今天已经有同名任务了。");
      return;
    }

    const now = new Date().toISOString();
    const tasks = nextTitles.map((title) => normalizeTask({
      id: createId(),
      uid: createId(),
      title,
      date: todayKey(),
      status: "pending",
      createdAt: now,
      completedAt: "",
      abandonedAt: "",
      actualMinutes: 0,
      summary: "",
      pomodoros: [],
      manualEntries: [],
    }));

    nextTitles.forEach((title) => this.undismissHabitTask(todayKey(), title));
    this.state.tasks.unshift(...tasks);
    await this.savePluginData();

    try {
      await this.syncTasksToDailyNote(tasks);
    } catch (error) {
      notice(`任务已保存，但写入日记失败: ${error.message}`);
    }

    this.render();
    notice(`已创建 ${tasks.length} 个任务`);
  }

  async appendManualTime(taskId, payload = {}) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }

    const minutes = clampMinutes(payload.minutes);
    if (minutes <= 0) {
      notice("追加时长需要大于 0 分钟。");
      return;
    }

    task.manualEntries = normalizeManualEntries([
      ...(task.manualEntries || []),
      {
        id: createId(),
        minutes,
        recordedAt: new Date().toISOString(),
        note: String(payload.note || "").trim(),
      },
    ]);

    if (task.status === "completed") {
      task.actualMinutes = getTaskRecordedMinutes(task);
    }

    await this.savePluginData();

    try {
      await this.writeTaskToDailyNote(task);
    } catch (error) {
      notice(`时长已保存，但同步日记失败: ${error.message}`);
    }

    this.render();
    notice(`已追加 ${formatMinutes(minutes)}`);
  }

  async finishTask(taskId, payload = {}) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }

    if (this.state.activePomodoro?.taskId === task.id) {
      await this.stopPomodoro(true);
    }

    const minutes = getTaskRecordedMinutes(task);
    if (minutes <= 0) {
      notice("先追加一些时长，再结束任务。");
      return;
    }

    task.status = "completed";
    task.actualMinutes = minutes;
    task.completedAt = new Date().toISOString();
    task.abandonedAt = "";
    task.summary = String(payload.summary || "").trim();

    await this.savePluginData();

    try {
      await this.writeTaskToDailyNote(task);
    } catch (error) {
      notice(`任务已结束，但同步日记失败: ${error.message}`);
    }

    this.render();
    notice("任务已结束。");
  }

  async reopenTask(taskId) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }

    task.status = "pending";
    task.actualMinutes = 0;
    task.completedAt = "";
    task.abandonedAt = "";
    task.summary = "";

    await this.savePluginData();

    try {
      await this.writeTaskToDailyNote(task);
    } catch (error) {
      notice(`任务已恢复，但同步日记失败: ${error.message}`);
    }

    this.render();
  }

  async abandonTask(taskId) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }

    if (this.state.activePomodoro?.taskId === task.id) {
      await this.stopPomodoro(false);
    }

    task.status = "abandoned";
    task.actualMinutes = 0;
    task.completedAt = "";
    task.abandonedAt = new Date().toISOString();

    await this.savePluginData();

    try {
      await this.writeTaskToDailyNote(task);
    } catch (error) {
      notice(`任务已放弃，但同步日记失败: ${error.message}`);
    }

    this.render();
  }

  async deleteTask(taskId) {
    const task = this.findTask(taskId);
    if (!task) {
      return;
    }

    if (this.state.activePomodoro?.taskId === task.id) {
      await this.stopPomodoro(false);
    }

    if (task.source === "habit") {
      this.dismissHabitTask(task);
    }
    this.state.tasks = this.state.tasks.filter((item) => item.id !== taskId);
    await this.savePluginData();

    try {
      await this.deleteTaskFromDailyNote(task);
    } catch (error) {
      notice(`已删除本地任务，但同步日记失败: ${error.message}`);
    }

    this.render();
  }

  async startPomodoro(taskId) {
    if (this.state.activePomodoro) {
      notice("已经有一个进行中的番茄。");
      return;
    }

    const task = this.findTask(taskId);
    if (!task || task.status !== "pending") {
      return;
    }

    this.state.activePomodoro = {
      id: createId(),
      taskId: task.id,
      startedAt: Date.now(),
      pausedAt: null,
      pausedMs: 0,
      isPaused: false,
    };

    await this.savePluginData();
    this.render();
  }

  async pausePomodoro() {
    const active = this.state.activePomodoro;
    if (!active || active.isPaused) {
      return;
    }
    active.isPaused = true;
    active.pausedAt = Date.now();
    await this.savePluginData();
    this.render();
  }

  async resumePomodoro() {
    const active = this.state.activePomodoro;
    if (!active || !active.isPaused) {
      return;
    }
    active.pausedMs += Date.now() - (active.pausedAt || Date.now());
    active.pausedAt = null;
    active.isPaused = false;
    await this.savePluginData();
    this.render();
  }

  async stopPomodoro(shouldSave) {
    const active = this.state.activePomodoro;
    if (!active) {
      return;
    }

    const task = this.findTask(active.taskId);
    if (shouldSave && task) {
      const minutes = Math.max(1, Math.round(getActiveElapsedMs(active) / 60000));
      task.pomodoros = normalizePomodoros([
        ...(task.pomodoros || []),
        {
          id: active.id,
          startedAt: new Date(active.startedAt).toISOString(),
          endedAt: new Date().toISOString(),
          minutes,
        },
      ]);
      notice(`已记录一个番茄: ${formatMinutes(minutes)}`);
      try {
        await this.writeTaskToDailyNote(task);
      } catch (error) {
        notice(`番茄已保存，但同步日记失败: ${error.message}`);
      }
    }

    this.state.activePomodoro = null;
    await this.savePluginData();
    this.render();
  }

  async refreshToday(silent = false) {
    await this.reloadTodayTasksFromDailyNote(todayKey());
    await this.importHabitTasks({
      silent: true,
      includeDismissed: false,
    });
    this.render();
    if (!silent) {
      notice("已刷新今日任务。");
    }
  }

  async reloadTodayTasksFromDailyNote(date) {
    const file = this.findDailyNoteFile(date);
    const content = file ? await this.app.vault.cachedRead(file) : "";
    const records = file ? parseDailyNoteTasks(content, date) : [];

    if (file) {
      const cleanedContent = cleanDailyNoteTaskMarkers(content);
      if (cleanedContent !== content) {
        await this.app.vault.modify(file, cleanedContent);
      }
    }

    const nextTodayTasks = dedupeTasks(records.map((record) => normalizeTask(record)));
    const otherTasks = this.state.tasks.filter((task) => task.date !== date);
    const nextTasks = dedupeTasks([...otherTasks, ...nextTodayTasks]);

    if (JSON.stringify(nextTasks) !== JSON.stringify(this.state.tasks)) {
      this.state.tasks = nextTasks;
      await this.savePluginData();
    }

    return nextTodayTasks.length;
  }

  async importHabitTasks(options = {}) {
    const silent = typeof options === "boolean" ? options : Boolean(options.silent);
    const includeDismissed = typeof options === "boolean" ? false : Boolean(options.includeDismissed);
    const habitPath = normalizeFileInput(this.settings.habitFile);
    if (!habitPath) {
      return 0;
    }

    const file = this.app.vault.getAbstractFileByPath(habitPath);
    if (!file || typeof file.path !== "string") {
      if (!silent) {
        notice("没有找到习惯文件。");
      }
      return 0;
    }

    const markdown = await this.app.vault.cachedRead(file);
    const titles = parseHabitTitles(markdown);
    if (titles.length === 0) {
      if (!silent) {
        notice("习惯文件里没有可导入的行。");
      }
      return 0;
    }

    const existing = new Set(this.getTodayTasks().map((task) => normalizeTitleKey(task.title)));
    const dismissed = this.getDismissedHabitTaskKeys(todayKey());
    const nextTitles = titles.filter((title) => {
      const key = normalizeTitleKey(title);
      return !existing.has(key) && (includeDismissed || !dismissed.has(key));
    });
    if (nextTitles.length === 0) {
      return 0;
    }

    const now = new Date().toISOString();
    const tasks = nextTitles.map((title) => normalizeTask({
      id: createId(),
      uid: createId(),
      title,
      date: todayKey(),
      status: "pending",
      source: "habit",
      sourceFile: habitPath,
      createdAt: now,
      completedAt: "",
      abandonedAt: "",
      actualMinutes: 0,
      summary: "",
      pomodoros: [],
      manualEntries: [],
    }));

    nextTitles.forEach((title) => this.undismissHabitTask(todayKey(), title));
    this.state.tasks.unshift(...tasks);
    await this.savePluginData();

    try {
      await this.syncTasksToDailyNote(tasks);
    } catch (error) {
      if (!silent) {
        notice(`习惯任务已导入，但同步日记失败: ${error.message}`);
      }
    }

    if (!silent) {
      notice(`已导入 ${tasks.length} 个习惯任务`);
    }
    return tasks.length;
  }

  async syncTasksToDailyNote(tasks) {
    const dates = [...new Set((Array.isArray(tasks) ? tasks : []).map((task) => task.date).filter(Boolean))];
    for (const date of dates) {
      await this.syncTasksForDateToDailyNote(date);
    }
  }

  async writeTaskToDailyNote(task) {
    await this.syncTasksForDateToDailyNote(task.date);
  }

  async syncTasksForDateToDailyNote(date, removedTasks = []) {
    if (!this.settings.syncToDailyNote) {
      return;
    }

    const file = await this.ensureDailyNoteFile(date);
    if (!file) {
      throw new Error("没有找到当天日记文件");
    }
    const tasks = sortTasks(this.state.tasks.filter((item) => item.date === date));

    await this.app.vault.process(file, (content) => {
      return replaceDailyNoteTaskBlock(content, tasks, removedTasks, date);
    });

    this.lastDailyNoteSyncAt = Date.now();
  }

  async deleteTaskFromDailyNote(task) {
    await this.syncTasksForDateToDailyNote(task.date, [task]);
  }

  async syncFromDailyNote(date) {
    const file = this.findDailyNoteFile(date);
    if (!file) {
      return 0;
    }

    const content = await this.app.vault.cachedRead(file);
    const records = parseDailyNoteTasks(content, date);
    if (records.length === 0) {
      return 0;
    }

    const existingByUid = new Map(this.state.tasks.map((task) => [task.uid, task]));
    const existingByIdentity = new Map(this.state.tasks.map((task) => [taskIdentityKey(task.date, task.title), task]));
    let changed = false;

    records.forEach((record) => {
      const existing = existingByUid.get(record.uid) || existingByIdentity.get(taskIdentityKey(record.date, record.title));
      if (!existing) {
        this.state.tasks.unshift(normalizeTask(record));
        changed = true;
        return;
      }

      const next = normalizeTask({
        ...existing,
        id: existing.id || record.id,
        uid: record.uid || existing.uid,
        title: record.title || existing.title,
        date: record.date || existing.date,
        status: record.status || existing.status,
        actualMinutes: record.actualMinutes > 0 ? record.actualMinutes : existing.actualMinutes,
        summary: record.summary || existing.summary,
        source: record.source || existing.source,
        sourceFile: record.sourceFile || existing.sourceFile,
        createdAt: record.createdAt || existing.createdAt,
        completedAt: record.completedAt || existing.completedAt,
        abandonedAt: record.abandonedAt || existing.abandonedAt,
        pomodoros: pickBetterPomodoroHistory(record.pomodoros, existing.pomodoros),
        manualEntries: pickBetterManualHistory(record.manualEntries, existing.manualEntries),
      });

      if (taskSignature(existing) !== taskSignature(next)) {
        Object.assign(existing, next);
        changed = true;
      }
    });

    const deduped = dedupeTasks(this.state.tasks);
    if (deduped.length !== this.state.tasks.length) {
      this.state.tasks = deduped;
      changed = true;
    }

    if (changed) {
      await this.savePluginData();
    }

    return records.length;
  }

  getDismissedHabitTaskKeys(date) {
    return new Set(this.state.dismissedHabitTasks?.[date] || []);
  }

  dismissHabitTask(task) {
    const date = String(task?.date || todayKey());
    const key = normalizeTitleKey(task?.title || "");
    if (!key) {
      return;
    }
    const current = this.getDismissedHabitTaskKeys(date);
    current.add(key);
    this.state.dismissedHabitTasks[date] = Array.from(current).sort();
  }

  undismissHabitTask(date, title) {
    const key = normalizeTitleKey(title);
    if (!key) {
      return;
    }
    const current = this.getDismissedHabitTaskKeys(date);
    if (!current.has(key)) {
      return;
    }
    current.delete(key);
    if (current.size === 0) {
      delete this.state.dismissedHabitTasks[date];
      return;
    }
    this.state.dismissedHabitTasks[date] = Array.from(current).sort();
  }

  findDailyNoteFile(date) {
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    if (!folder) {
      return null;
    }

    const files = this.listDailyFolderMarkdownFiles(folder);
    const exact = files.find((file) => inferDateKeyFromFile(file) === date);
    if (exact) {
      return exact;
    }

    const candidates = new Set(buildDateNameCandidates(date).map((item) => String(item || "").trim()).filter(Boolean));
    return files.find((file) => candidates.has(String(file.basename || "").trim())) || null;
  }

  listDailyFolderMarkdownFiles(folder = normalizeFolderInput(this.settings.dailyFolder)) {
    return this.app.vault.getMarkdownFiles().filter((file) => {
      const path = normalizePath(file.path);
      if (!folder || folder === "/") {
        return true;
      }
      return path.startsWith(`${folder}/`);
    });
  }

  isDailyNoteScopedFile(file) {
    const path = normalizePath(file?.path || "");
    if (!path) {
      return false;
    }
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    if (!folder || folder === "/") {
      return path.endsWith(".md");
    }
    return path.startsWith(`${folder}/`) && path.endsWith(".md");
  }

  async ensureDailyNoteFile(date) {
    const existing = this.findDailyNoteFile(date);
    if (existing) {
      return existing;
    }

    const folder = normalizeFolderInput(this.settings.dailyFolder);
    if (!folder) {
      return null;
    }

    const safePath = buildDailyNotePath(folder, date);
    const targetFolder = safePath.split("/").slice(0, -1).join("/");
    await this.ensureFolderExists(targetFolder);

    const duplicate = this.findDailyNoteFile(date);
    if (duplicate) {
      return duplicate;
    }

    const current = this.app.vault.getAbstractFileByPath(safePath);
    if (current && typeof current.path === "string") {
      return current;
    }

    const created = await this.app.vault.create(safePath, buildDailyNoteInitialContent(date));
    return created || this.app.vault.getAbstractFileByPath(safePath) || null;
  }

  async ensureFolderExists(folder) {
    const normalized = normalizeFolderInput(folder);
    if (!normalized || normalized === "/") {
      return;
    }

    const parts = normalized.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (!existing) {
        await this.app.vault.createFolder(current);
      }
    }
  }
}

function parseTaskTitles(rawText) {
  return [...new Set(
    String(rawText || "")
      .split(/\n+/)
      .map((line) => cleanTaskText(line))
      .filter(Boolean)
  )];
}

function parseHabitTitles(markdown) {
  return [...new Set(
    normalizeLineBreaks(markdown)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && !line.startsWith(">") && !line.startsWith("```"))
      .map((line) => cleanTaskText(line))
      .filter(Boolean)
  )];
}

function parseDailyNoteTasks(markdown, date) {
  const lines = unwrapTaskCalloutLines(markdown);
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    const record = parseDailyNoteTaskLine(lines[index], date);
    if (!record) {
      continue;
    }
    const detailPomodoros = [];
    const detailManualEntries = [];
    let nextIndex = index + 1;
    while (nextIndex < lines.length && isTaskRecordDetailLine(lines[nextIndex])) {
      const detail = parseTaskRecordDetailLine(lines[nextIndex], record.date);
      if (detail) {
        if (detail.type === "pomodoro") {
          detailPomodoros.push(detail.value);
        } else if (detail.type === "manual") {
          detailManualEntries.push(detail.value);
        }
      }
      nextIndex += 1;
    }
    if (detailPomodoros.length > 0) {
      record.pomodoros = normalizePomodoros(detailPomodoros);
    }
    if (detailManualEntries.length > 0) {
      record.manualEntries = normalizeManualEntries(detailManualEntries);
    }
    if ((record.actualMinutes || 0) <= 0 && record.status === "completed") {
      record.actualMinutes = getTaskRecordedMinutes(record);
    }
    records.push(record);
    index = nextIndex - 1;
  }
  return records;
}

function parseDailyNoteTaskLine(line, date) {
  if (isTaskRecordDetailLine(line)) {
    return null;
  }
  const metadata = parseTaskMetadata(line);
  if (!isTimeListTaskLine(line)) {
    return null;
  }
  const title = cleanTaskText(stripTaskMetadata(line));
  if (!title) {
    return null;
  }

  const normalizedDate = metadata?.date || date || todayKey();
  const stableUid = buildStableTaskUid(normalizedDate, title);
  const visiblePomodoroMinutes = parseVisiblePomodoroMinutes(line);
  const visibleManualMinutes = parseVisibleManualMinutes(line);
  const visiblePomodoros = normalizePomodoros(metadata?.pomodoros);
  const visibleManualEntries = normalizeManualEntries(metadata?.manualEntries);
  const fallbackTimestamp = new Date(`${normalizedDate}T12:00:00`).toISOString();

  return normalizeTask({
    id: stableUid,
    uid: stableUid,
    title,
    date: normalizedDate,
    status: metadata?.status || inferStatusFromLine(line),
    source: metadata?.source || "",
    sourceFile: metadata?.sourceFile || "",
    createdAt: metadata?.createdAt || new Date().toISOString(),
    completedAt: metadata?.completedAt || "",
    abandonedAt: metadata?.abandonedAt || "",
    actualMinutes: Number(metadata?.actualMinutes) || parseVisibleActualMinutes(line),
    summary: String(metadata?.summary || parseVisibleSummary(line) || "").trim(),
    pomodoros: visiblePomodoros.length > 0
      ? visiblePomodoros
      : visiblePomodoroMinutes > 0
        ? [{
          id: `${stableUid}:pomodoro`,
          startedAt: fallbackTimestamp,
          endedAt: fallbackTimestamp,
          minutes: visiblePomodoroMinutes,
        }]
        : [],
    manualEntries: visibleManualEntries.length > 0
      ? visibleManualEntries
      : visibleManualMinutes > 0
        ? [{
          id: `${stableUid}:manual`,
          recordedAt: fallbackTimestamp,
          minutes: visibleManualMinutes,
          note: "从日记恢复",
        }]
        : [],
  });
}

function renderDailyNoteLine(task) {
  const parts = ["-", task.title];
  if (task.status === "completed") {
    parts.push("✅");
  } else if (task.status === "abandoned") {
    parts.push("🚫");
  }
  if (task.status === "completed" && task.actualMinutes > 0) {
    parts.push(`⏱${formatCompactMinutes(task.actualMinutes)}`);
  }

  if (task.summary) {
    parts.push(`📝${task.summary.replace(/\s+/g, " ").trim()}`);
  }

  return parts.join(" ").trim();
}

function renderTaskDetailLines(task) {
  const lines = [];
  normalizePomodoros(task?.pomodoros).forEach((item) => {
    const parts = [formatCompactMinutes(item.minutes)];
    const endedAt = formatRecordTime(item.endedAt);
    if (endedAt !== "--:--") {
      parts.push(endedAt);
    }
    lines.push(`  - 🍅 ${parts.join(" · ")}`);
  });
  normalizeManualEntries(task?.manualEntries).forEach((item) => {
    const parts = [formatCompactMinutes(item.minutes)];
    const recordedAt = formatRecordTime(item.recordedAt);
    if (recordedAt !== "--:--") {
      parts.push(recordedAt);
    }
    if (item.note && item.note !== "从日记恢复") {
      parts.push(item.note);
    }
    lines.push(`  - ✍ ${parts.join(" · ")}`);
  });
  return lines;
}

function parseTaskMetadata(line) {
  const match = /<!--\s*time-list:([\s\S]*?)\s*-->/.exec(String(line || ""));
  if (!match) {
    return null;
  }
  const raw = String(match[1] || "").trim();
  if (!raw) {
    return null;
  }
  if (!raw.startsWith("{")) {
    return { uid: raw };
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    console.error("[daily-time-list] 元数据解析失败", error);
    return null;
  }
}

function stripTaskMetadata(line) {
  return String(line || "")
    .replace(/<!--\s*time-list:[\s\S]*?-->/g, "")
    .trim();
}

function findTaskLineIndex(lines, taskOrUid) {
  const uid = typeof taskOrUid === "string" ? taskOrUid : String(taskOrUid?.uid || "").trim();
  const titleKey = typeof taskOrUid === "object" && taskOrUid
    ? normalizeTitleKey(taskOrUid.title)
    : "";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const metadata = parseTaskMetadata(line);
    if (uid && metadata?.uid === uid) {
      return index;
    }
    if (!isTimeListTaskLine(line)) {
      continue;
    }
    if (titleKey && normalizeTitleKey(cleanTaskText(stripTaskMetadata(line))) === titleKey) {
      return index;
    }
  }
  return -1;
}

function findTaskDetailEnd(lines, startIndex) {
  let end = Number(startIndex) + 1;
  while (end < lines.length && isTaskRecordDetailLine(lines[end])) {
    end += 1;
  }
  return end;
}

function isTaskRecordDetailLine(line) {
  return /^\s{2,}[-*+]\s+[🍅✍]/.test(String(line || "").trimEnd());
}

function removeManagedTaskRegionMarkers(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const value = String(lines[index] || "").trim();
    if (value === TIME_LIST_BLOCK_START || value === TIME_LIST_BLOCK_END) {
      lines.splice(index, 1);
    }
  }
}

function replaceDailyNoteTaskBlock(content, tasks, removedTasks = [], date = "") {
  const lines = normalizeLineBreaks(content).split("\n");
  removeManagedTaskBlock(lines);
  removeExistingTaskRecords(lines, [...tasks, ...removedTasks]);

  const taskLines = sortTasks(tasks).flatMap((task) => [renderDailyNoteLine(task), ...renderTaskDetailLines(task)]);
  if (taskLines.length === 0) {
    return trimTrailingBlankLines(lines).join("\n");
  }

  while (lines.length > 0 && String(lines[lines.length - 1] || "").trim() === "") {
    lines.pop();
  }
  if (lines.length > 0) {
    lines.push("");
  }
  lines.push(`> [!${TASK_CALLOUT_TYPE}] 任务清单${date ? ` · ${date}` : ""}`);
  taskLines.forEach((line) => lines.push(`> ${line}`));
  return lines.join("\n");
}

function removeManagedTaskBlock(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!isTaskCalloutHeader(lines[index])) {
      continue;
    }
    let calloutEnd = index + 1;
    while (calloutEnd < lines.length && /^>/.test(String(lines[calloutEnd] || ""))) {
      calloutEnd += 1;
    }
    lines.splice(index, calloutEnd - index);
  }
  const start = lines.findIndex((line) => String(line || "").trim() === TIME_LIST_BLOCK_START);
  if (start < 0) {
    return;
  }
  const end = lines.findIndex((line, index) => index > start && String(line || "").trim() === TIME_LIST_BLOCK_END);
  lines.splice(start, end >= 0 ? end - start + 1 : 1);
}

function isTaskCalloutHeader(line) {
  const types = [TASK_CALLOUT_TYPE, "time-list-tasks"].map(escapeRegExp).join("|");
  return new RegExp(`^> \\[!(?:${types})\\] 任务清单(?: · \\d{4}-\\d{2}-\\d{2})?\\s*$`).test(String(line || ""));
}

function unwrapTaskCalloutLines(markdown) {
  const lines = normalizeLineBreaks(markdown).split("\n");
  const unwrapped = [];
  let insideTaskCallout = false;
  lines.forEach((line) => {
    if (isTaskCalloutHeader(line)) {
      insideTaskCallout = true;
      return;
    }
    if (insideTaskCallout) {
      const match = /^>\s?(.*)$/.exec(line);
      if (match) {
        unwrapped.push(match[1]);
        return;
      }
      insideTaskCallout = false;
    }
    unwrapped.push(line);
  });
  return unwrapped;
}

function removeExistingTaskRecords(lines, tasks) {
  const titles = new Set((Array.isArray(tasks) ? tasks : []).map((task) => normalizeTitleKey(task?.title)).filter(Boolean));
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!isTimeListTaskLine(lines[index])) {
      continue;
    }
    const title = normalizeTitleKey(cleanTaskText(stripTaskMetadata(lines[index])));
    if (!titles.has(title)) {
      continue;
    }
    const end = findTaskDetailEnd(lines, index);
    lines.splice(index, end - index);
  }
}

function removeTaskMetadataMarkers(lines) {
  for (let index = 0; index < lines.length; index += 1) {
    if (isTimeListTaskLine(lines[index]) && parseTaskMetadata(lines[index])) {
      lines[index] = stripTaskMetadata(lines[index]);
    }
  }
}

function cleanDailyNoteTaskMarkers(content) {
  const lines = normalizeLineBreaks(content).split("\n");
  removeTaskMetadataMarkers(lines);
  return lines.join("\n");
}

function appendTaskRecord(lines, nextLines) {
  while (lines.length > 0 && String(lines[lines.length - 1] || "").trim() === "") {
    lines.pop();
  }
  const previousLine = String(lines[lines.length - 1] || "");
  if (lines.length > 0 && !isTimeListTaskLine(previousLine) && !isTaskRecordDetailLine(previousLine)) {
    lines.push("");
  }
  lines.push(...nextLines);
}

function parseTaskRecordDetailLine(line, date) {
  const text = String(line || "").trim();
  const pomodoroMatch = /^[-*+]\s+🍅\s*(.+)$/.exec(text.replace(/^\s+/, ""));
  if (pomodoroMatch) {
    const detail = parseRecordDetailPayload(pomodoroMatch[1], "pomodoro", date);
    return detail ? { type: "pomodoro", value: detail } : null;
  }
  const manualMatch = /^[-*+]\s+✍\s*(.+)$/.exec(text.replace(/^\s+/, ""));
  if (manualMatch) {
    const detail = parseRecordDetailPayload(manualMatch[1], "manual", date);
    return detail ? { type: "manual", value: detail } : null;
  }
  return null;
}

function parseRecordDetailPayload(text, type, date) {
  const parts = String(text || "").split(/\s*·\s*/).map((item) => item.trim()).filter(Boolean);
  if (parts.length === 0) {
    return null;
  }
  const minutes = parseDurationText(parts[0]);
  if (minutes <= 0) {
    return null;
  }
  let timeValue = "";
  let note = "";
  for (let index = 1; index < parts.length; index += 1) {
    if (!timeValue && /^\d{2}:\d{2}$/.test(parts[index])) {
      timeValue = `${date || todayKey()}T${parts[index]}:00`;
    } else if (!note) {
      note = parts[index];
    } else {
      note += ` · ${parts[index]}`;
    }
  }
  if (type === "pomodoro") {
    if (!timeValue) {
      return {
        id: createId(),
        startedAt: "",
        endedAt: "",
        minutes,
      };
    }
    const end = timeValue;
    return {
      id: createId(),
      startedAt: new Date(Date.parse(end) - minutes * 60000).toISOString(),
      endedAt: new Date(end).toISOString(),
      minutes,
    };
  }
  return {
    id: createId(),
    minutes,
    recordedAt: timeValue ? new Date(timeValue).toISOString() : "",
    note,
  };
}

function inferStatusFromLine(line) {
  const text = String(line || "");
  if (/🚫|❌/.test(text)) {
    return "abandoned";
  }
  if (/✅/.test(text)) {
    return "completed";
  }
  if (/^-\s+\[(?:x|X)\]\s+/.test(text)) {
    return "completed";
  }
  if (/^-\s+\[-\]\s+/.test(text)) {
    return "abandoned";
  }
  if (/^-\s+\[\s\]\s+/.test(text)) {
    return "pending";
  }
  return "pending";
}

function parseVisibleActualMinutes(line) {
  const match = /⏱\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(String(line || ""));
  if (!match) {
    return 0;
  }
  return (Number(match[1]) || 0) * 60 + (Number(match[2]) || 0);
}

function parseVisiblePomodoroMinutes(line) {
  const match = /🍅\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(String(line || ""));
  if (!match) {
    return 0;
  }
  return (Number(match[1]) || 0) * 60 + (Number(match[2]) || 0);
}

function parseVisibleManualMinutes(line) {
  const match = /✍\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(String(line || ""));
  if (!match) {
    return 0;
  }
  return (Number(match[1]) || 0) * 60 + (Number(match[2]) || 0);
}

function parseVisibleSummary(line) {
  const match = /📝\s*(.+?)(?:\s*<!--|$)/.exec(String(line || ""));
  return match ? String(match[1] || "").trim() : "";
}

function isTimeListTaskLine(line) {
  const rawLine = String(line || "");
  const trimmedLine = rawLine.trim();
  if (trimmedLine === TIME_LIST_BLOCK_START || trimmedLine === TIME_LIST_BLOCK_END) {
    return false;
  }
  if (/^\s/.test(rawLine)) {
    return false;
  }
  const text = stripTaskMetadata(line);
  if (isTaskRecordDetailLine(text)) {
    return false;
  }
  if (!text) {
    return false;
  }
  return /^[-*+]\s+(?:\[(?: |x|X|-)\]\s+)?\S/.test(text);
}

function cleanTaskText(line) {
  return String(line || "")
    .replace(/<!--\s*time-list:[\s\S]*?-->/g, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\[(?: |x|X|-)\]\s+/, "")
    .replace(/^\[[ xX]\]\s+/, "")
    .replace(/\s*✅.*$/g, "")
    .replace(/\s*🚫.*$/g, "")
    .replace(/\s*❌.*$/g, "")
    .replace(/\s*⏱\S+/g, "")
    .replace(/\s*🍅\S+/g, "")
    .replace(/\s*✍\S+/g, "")
    .replace(/\s*📝.*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTask(task = {}) {
  return {
    id: String(task.id || createId()),
    uid: String(task.uid || task.id || createId()),
    title: String(task.title || "").trim(),
    date: String(task.date || todayKey()),
    status: ["pending", "completed", "abandoned"].includes(task.status) ? task.status : "pending",
    source: String(task.source || ""),
    sourceFile: String(task.sourceFile || ""),
    createdAt: String(task.createdAt || new Date().toISOString()),
    completedAt: String(task.completedAt || ""),
    abandonedAt: String(task.abandonedAt || ""),
    actualMinutes: Number(task.actualMinutes) || 0,
    summary: String(task.summary || ""),
    pomodoros: normalizePomodoros(task.pomodoros),
    manualEntries: normalizeManualEntries(task.manualEntries),
  };
}

function normalizePomodoros(items) {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map((item) => {
      const minutes = Number(item?.minutes) || 0;
      if (minutes <= 0) {
        return null;
      }
      return {
        id: String(item.id || createId()),
        startedAt: String(item.startedAt || ""),
        endedAt: String(item.endedAt || ""),
        minutes,
      };
    })
    .filter(Boolean);
}

function normalizeManualEntries(items) {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map((item) => {
      const minutes = Number(item?.minutes) || 0;
      if (minutes <= 0) {
        return null;
      }
      return {
        id: String(item.id || createId()),
        minutes,
        recordedAt: String(item.recordedAt || ""),
        note: String(item.note || ""),
      };
    })
    .filter(Boolean);
}

function normalizeActivePomodoro(active) {
  if (!active) {
    return null;
  }
  const startedAt = Number(active.startedAt) || 0;
  if (!startedAt) {
    return null;
  }
  return {
    id: String(active.id || createId()),
    taskId: String(active.taskId || ""),
    startedAt,
    pausedAt: active.pausedAt ? Number(active.pausedAt) : null,
    pausedMs: Number(active.pausedMs) || 0,
    isPaused: Boolean(active.isPaused),
  };
}

function normalizeDismissedHabitTasks(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const result = {};
  Object.entries(value).forEach(([date, titles]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) || !Array.isArray(titles)) {
      return;
    }
    const normalized = [...new Set(titles.map((item) => normalizeTitleKey(item)).filter(Boolean))].sort();
    if (normalized.length > 0) {
      result[date] = normalized;
    }
  });
  return result;
}

function dedupeTasks(tasks) {
  const byIdentity = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    const key = taskIdentityKey(task.date, task.title);
    const current = byIdentity.get(key);
    if (!current || compareTaskRichness(task, current) > 0) {
      byIdentity.set(key, task);
    }
  });
  return Array.from(byIdentity.values()).sort((a, b) => {
    const timeDiff = (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.title.localeCompare(b.title, "zh-Hans-CN");
  });
}

function normalizeTaskList(tasks) {
  return Array.isArray(tasks) ? tasks.map((task) => normalizeTask(task)).filter((task) => task.title) : [];
}

function hasExplicitPomodoroHistory(items) {
  return normalizePomodoros(items).some((item) => {
    const startedAt = normalizeTimestamp(item.startedAt);
    const endedAt = normalizeTimestamp(item.endedAt);
    return startedAt > 0 && endedAt > startedAt;
  });
}

function hasExplicitManualHistory(items) {
  return normalizeManualEntries(items).some((item) => {
    const recordedAt = normalizeTimestamp(item.recordedAt);
    return recordedAt > 0 && String(item.note || "") !== "从日记恢复";
  });
}

function pickBetterPomodoroHistory(nextItems, currentItems) {
  const next = normalizePomodoros(nextItems);
  const current = normalizePomodoros(currentItems);
  if (next.length === 0) {
    return current;
  }
  if (current.length === 0) {
    return next;
  }
  const nextHasExplicit = hasExplicitPomodoroHistory(next);
  const currentHasExplicit = hasExplicitPomodoroHistory(current);
  if (!nextHasExplicit && currentHasExplicit) {
    return current;
  }
  return next;
}

function pickBetterManualHistory(nextItems, currentItems) {
  const next = normalizeManualEntries(nextItems);
  const current = normalizeManualEntries(currentItems);
  if (next.length === 0) {
    return current;
  }
  if (current.length === 0) {
    return next;
  }
  const nextHasExplicit = hasExplicitManualHistory(next);
  const currentHasExplicit = hasExplicitManualHistory(current);
  if (!nextHasExplicit && currentHasExplicit) {
    return current;
  }
  return next;
}

function compareTaskRichness(left, right) {
  return taskRichnessScore(left) - taskRichnessScore(right);
}

function taskRichnessScore(task) {
  let score = 0;
  if (task.status === "completed") {
    score += 50;
  } else if (task.status === "abandoned") {
    score += 30;
  }
  score += (Number(task.actualMinutes) || 0) * 2;
  score += totalPomodoroMinutes(task) * 2;
  score += totalManualMinutes(task) * 2;
  score += task.summary ? 20 : 0;
  score += task.source ? 5 : 0;
  score += task.sourceFile ? 5 : 0;
  score += Date.parse(task.createdAt || "") || 0;
  return score;
}

function buildStableTaskUid(date, title) {
  return `task:${taskIdentityKey(date, title)}`;
}

function taskIdentityKey(date, title) {
  return `${String(date || todayKey())}::${normalizeTitleKey(title)}`;
}

function totalPomodoroMinutes(task) {
  return normalizePomodoros(task?.pomodoros).reduce((sum, item) => sum + item.minutes, 0);
}

function totalManualMinutes(task) {
  return normalizeManualEntries(task?.manualEntries).reduce((sum, item) => sum + item.minutes, 0);
}

function activePomodoroMinutes(active) {
  if (!active) {
    return 0;
  }
  return Math.max(0, Math.round(getActiveElapsedMs(active) / 60000));
}

function getTaskRecordedMinutes(task) {
  return totalPomodoroMinutes(task) + totalManualMinutes(task) + activePomodoroMinutes(task.activePomodoro);
}

function getVisibleTaskMinutes(task) {
  if (task.status === "completed") {
    return Number(task.actualMinutes) || getTaskRecordedMinutes(task);
  }
  return getTaskRecordedMinutes(task);
}

function getActiveElapsedMs(active) {
  const end = active.isPaused ? (active.pausedAt || Date.now()) : Date.now();
  return Math.max(0, end - active.startedAt - (active.pausedMs || 0));
}

function taskStatusText(status) {
  if (status === "completed") {
    return "已完成";
  }
  if (status === "abandoned") {
    return "已放弃";
  }
  return "待完成";
}

function sortTasks(tasks) {
  const rank = { pending: 0, abandoned: 1, completed: 2 };
  return tasks.slice().sort((a, b) => {
    const diff = (rank[a.status] || 0) - (rank[b.status] || 0);
    if (diff !== 0) {
      return diff;
    }
    return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
  });
}

function taskSignature(task) {
  return JSON.stringify({
    uid: task.uid,
    title: task.title,
    date: task.date,
    status: task.status,
    actualMinutes: task.actualMinutes,
    summary: task.summary,
    pomodoros: normalizePomodoros(task.pomodoros),
    manualEntries: normalizeManualEntries(task.manualEntries),
  });
}

function buildDateNameCandidates(date) {
  const [year, month, day] = String(date || "").split("-");
  return [
    `${year}-${month}-${day}`,
    `${year}${month}${day}`,
    `${year}.${month}.${day}`,
    `${year}/${month}/${day}`,
    `${year}_${month}_${day}`,
    `${year}年${month}月${day}日`,
    `${year}年${Number(month)}月${Number(day)}日`,
    `${month}-${day}`,
    `${month}.${day}`,
    `${month}/${day}`,
    `${Number(month)}月${Number(day)}日`,
  ];
}

function inferDateKeyFromFile(file) {
  const path = normalizePath(file?.path || "");
  if (!path) {
    return "";
  }

  const segments = path.split("/").filter(Boolean);
  const filename = segments[segments.length - 1] || "";
  const basename = filename.replace(/\.md$/i, "");

  let match = /^(\d{4})[-._](\d{1,2})[-._](\d{1,2})$/.exec(basename);
  if (match) {
    return `${match[1]}-${pad2(Number(match[2]))}-${pad2(Number(match[3]))}`;
  }

  match = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(basename);
  if (match) {
    return `${match[1]}-${pad2(Number(match[2]))}-${pad2(Number(match[3]))}`;
  }

  const monthSegment = segments[segments.length - 2] || "";
  const yearSegment = segments[segments.length - 3] || "";
  if (/^\d{4}$/.test(yearSegment) && /^\d{1,2}$/.test(monthSegment)) {
    match = /^(\d{1,2})$/.exec(basename);
    if (match) {
      return `${yearSegment}-${pad2(Number(monthSegment))}-${pad2(Number(match[1]))}`;
    }

    match = /^(\d{1,2})[-._](\d{1,2})$/.exec(basename);
    if (match) {
      return `${yearSegment}-${pad2(Number(match[1]))}-${pad2(Number(match[2]))}`;
    }
  }

  return "";
}

function buildDailyNoteInitialContent(date) {
  return `# ${date}\n`;
}

function buildDailyNotePath(folder, date) {
  const normalizedFolder = normalizeFolderInput(folder);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  const relativePath = match
    ? `${match[1]}/${match[2]}/${date}.md`
    : `${date}.md`;
  return normalizedFolder === "/" ? relativePath : normalizePath(`${normalizedFolder}/${relativePath}`);
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function createId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatClock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(rest)}`;
  }
  return `${pad2(minutes)}:${pad2(rest)}`;
}

function formatMinutes(minutes) {
  const value = Number(minutes) || 0;
  if (value < 60) {
    return `${value} 分钟`;
  }
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

function formatCompactMinutes(minutes) {
  const value = Number(minutes) || 0;
  if (value < 60) {
    return `${value}m`;
  }
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours}h${rest}m` : `${hours}h`;
}

function parseDurationText(text) {
  const match = /(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(String(text || "").trim());
  if (!match) {
    return 0;
  }
  return (Number(match[1]) || 0) * 60 + (Number(match[2]) || 0);
}

function formatRecordTime(value) {
  const time = Date.parse(String(value || ""));
  if (!time) {
    return "";
  }
  const date = new Date(time);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatPercent(minutes, total) {
  if (!total) {
    return "0%";
  }
  return `${Math.round((minutes / total) * 100)}%`;
}

function formatSignedPercent(value, baseline) {
  const current = Number(value) || 0;
  const previous = Number(baseline) || 0;
  if (previous <= 0) {
    return current > 0 ? "新增" : "0%";
  }
  const change = Math.round(((current - previous) / previous) * 100);
  return `${change > 0 ? "+" : ""}${change}%`;
}

function clampFocusDateToMonth(dateKey, month) {
  if (String(dateKey || "").slice(0, 7) === String(month || "")) {
    return dateKey;
  }
  const dates = getMonthGridDates(month).filter((date) => date.slice(0, 7) === month);
  return dates.includes(todayKey()) && todayKey().slice(0, 7) === month
    ? todayKey()
    : (dates[0] || `${month}-01`);
}

function monthKey(date) {
  return String(date || todayKey()).slice(0, 7);
}

function shiftMonthKey(value, offset) {
  const [year, month] = String(value || monthKey(todayKey())).split("-").map((item) => Number(item));
  const next = new Date(year, (month || 1) - 1 + Number(offset || 0), 1);
  return `${next.getFullYear()}-${pad2(next.getMonth() + 1)}`;
}

function formatMonthTitle(value) {
  const [year, month] = String(value || monthKey(todayKey())).split("-");
  return `${year} 年 ${Number(month)} 月`;
}

function parseDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) {
    return new Date();
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function normalizeTimestamp(value) {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : 0;
  }
  const time = Date.parse(String(value || ""));
  return Number.isFinite(time) ? time : 0;
}

function isTimestampOnDate(timestamp, dateKey) {
  if (!timestamp || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))) {
    return false;
  }
  return toDateKey(new Date(timestamp)) === dateKey;
}

function formatCalendarDetailTitle(dateKey) {
  const date = parseDateKey(dateKey);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatTimeOfDay(timestamp) {
  if (!timestamp) {
    return "--:--";
  }
  const date = new Date(timestamp);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatTimeRange(startedAt, endedAt) {
  if (startedAt && endedAt) {
    return `${formatTimeOfDay(startedAt)} - ${formatTimeOfDay(endedAt)}`;
  }
  if (startedAt) {
    return `${formatTimeOfDay(startedAt)} 开始`;
  }
  if (endedAt) {
    return `${formatTimeOfDay(endedAt)} 结束`;
  }
  return "时间未知";
}

function toDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function getMonthGridDates(value) {
  const [year, month] = String(value || monthKey(todayKey())).split("-").map((item) => Number(item));
  const firstDay = new Date(year, (month || 1) - 1, 1);
  const firstWeekday = (firstDay.getDay() + 6) % 7;
  const start = new Date(firstDay);
  start.setDate(firstDay.getDate() - firstWeekday);
  return Array.from({ length: 42 }, (_, index) => {
    const current = new Date(start);
    current.setDate(start.getDate() + index);
    return toDateKey(current);
  });
}

function getDatesInMonth(value) {
  const [year, month] = String(value || monthKey(todayKey())).split("-").map((item) => Number(item));
  const totalDays = new Date(year, month || 1, 0).getDate();
  return Array.from({ length: totalDays }, (_, index) => `${year}-${pad2(month)}-${pad2(index + 1)}`);
}

function buildMonthlyAnalysis(currentTasks, previousTasks, currentDates) {
  const current = normalizeTaskList(currentTasks);
  const previous = normalizeTaskList(previousTasks);
  const completed = current.filter((task) => task.status === "completed");
  const trackedMinutes = current.reduce((sum, task) => sum + getVisibleTaskMinutes(task), 0);
  const previousTrackedMinutes = previous.reduce((sum, task) => sum + getVisibleTaskMinutes(task), 0);
  const activeDays = new Set(current.filter((task) => getVisibleTaskMinutes(task) > 0).map((task) => task.date)).size;
  const dailySummary = summarizeTasksByDate(current);
  const daily = currentDates.map((date) => {
    const summary = dailySummary.get(date) || buildEmptyDateSummary();
    return {
      date,
      minutes: summary.trackedMinutes,
      completedCount: summary.completedCount,
      totalTasks: summary.totalTasks,
    };
  });
  const maxDailyMinutes = Math.max(0, ...daily.map((day) => day.minutes));
  const peakDay = daily.slice().sort((a, b) => b.minutes - a.minutes)[0];
  const taskRanking = buildTaskRanking(current);
  const rhythmGroups = buildCompletionRhythmStats(completed);
  const insights = buildSelfInsights(current, previous, currentDates, trackedMinutes);

  return {
    trackedMinutes,
    previousTrackedMinutes,
    totalTasks: current.length,
    completedCount: completed.length,
    activeDays,
    averageActiveDayMinutes: activeDays ? Math.round(trackedMinutes / activeDays) : 0,
    daily,
    maxDailyMinutes,
    peakDay: peakDay && peakDay.minutes > 0 ? peakDay : null,
    taskRanking,
    rhythmGroups,
    insights,
  };
}

function buildSelfInsights(currentTasks, previousTasks, currentDates, totalMinutes) {
  const currentProfiles = buildTaskProfiles(currentTasks);
  const previousProfiles = buildTaskProfiles(previousTasks);
  const titles = new Set([...currentProfiles.keys(), ...previousProfiles.keys()]);
  const periodDays = currentDates.length;
  const minimumSignalDays = periodDays >= 21 ? 4 : periodDays >= 10 ? 3 : 2;
  const candidates = [];

  titles.forEach((title) => {
    const current = currentProfiles.get(title) || createEmptyTaskProfile(title);
    const previous = previousProfiles.get(title) || createEmptyTaskProfile(title);
    const currentActiveDays = current.activeDates.size;
    const previousActiveDays = previous.activeDates.size;
    const currentCompletionRate = current.count ? current.completedCount / current.count : 0;
    const currentStreak = getLongestDateStreak(current.completedDates);

    if (periodDays >= 10 && currentActiveDays >= minimumSignalDays && previousActiveDays >= 2 && currentActiveDays >= previousActiveDays + 2 && current.minutes >= 60 && current.minutes > previous.minutes * 1.2) {
      const minutesChange = formatSignedPercent(current.minutes, previous.minutes);
      candidates.push({
        score: 80 + currentActiveDays - previousActiveDays,
        title,
        icon: "sprout",
        text: `「${title}」本期记录 ${currentActiveDays} 天，投入 ${formatCompactMinutes(current.minutes)}（较上期 ${minutesChange}），记录频率也增加了 ${currentActiveDays - previousActiveDays} 天。从行为上看，它正在成为更稳定的关注点。`,
      });
    }

    if (periodDays >= 10 && previousActiveDays >= 3 && currentActiveDays <= Math.floor(previousActiveDays * 0.55)) {
      const latest = current.lastDate ? `，最近一次记录是 ${current.lastDate.slice(5)}` : "，本期没有记录";
      candidates.push({
        score: 75 + previousActiveDays - currentActiveDays,
        title,
        icon: "trending-down",
        text: `「${title}」上期记录 ${previousActiveDays} 天，本期只有 ${currentActiveDays} 天${latest}。这项活动的节奏明显放慢了。`,
      });
    }

    if (periodDays >= 10 && currentActiveDays >= minimumSignalDays && currentCompletionRate >= 0.75 && currentStreak >= 2) {
      candidates.push({
        score: 65 + currentStreak + currentActiveDays / 10,
        title,
        icon: "shield-check",
        text: `「${title}」完成 ${current.completedCount}/${current.count} 项，记录 ${currentActiveDays} 天，最长连续 ${currentStreak} 天。它是本期保持最稳定的习惯之一。`,
      });
    }

    if (current.count >= 4 && current.minutes >= Math.max(60, totalMinutes * 0.15) && currentCompletionRate < 0.45) {
      candidates.push({
        score: 55 + current.minutes / 60,
        title,
        icon: "triangle-alert",
        text: `「${title}」占本期投入 ${formatPercent(current.minutes, totalMinutes)}，但只完成 ${current.completedCount}/${current.count} 项。投入已经不少，任务闭环相对偏弱。`,
      });
    }
  });

  const selectedTitles = new Set();
  const selected = candidates
    .sort((a, b) => b.score - a.score)
    .filter((item) => {
      if (selectedTitles.has(item.title)) {
        return false;
      }
      selectedTitles.add(item.title);
      return true;
    });

  if (selected.length > 0) {
    return selected;
  }
  return [{
    icon: "sparkles",
    text: "本期的任务记录还不足以判断明显的行为变化。继续按任务记录完成状态和时长，系统会在形成趋势后再给出结论。",
  }];
}

function buildTaskProfiles(tasks) {
  const profiles = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    const title = getAnalysisTaskTitle(task);
    const profile = profiles.get(title) || createEmptyTaskProfile(title);
    const minutes = getVisibleTaskMinutes(task);
    profile.count += 1;
    profile.minutes += minutes;
    if (task.status === "completed") {
      profile.completedCount += 1;
      profile.completedDates.add(task.date);
    }
    if (minutes > 0 || task.status === "completed") {
      profile.activeDates.add(task.date);
      if (!profile.lastDate || task.date > profile.lastDate) {
        profile.lastDate = task.date;
      }
    }
    profiles.set(title, profile);
  });
  return profiles;
}

function createEmptyTaskProfile(title) {
  return {
    title,
    count: 0,
    completedCount: 0,
    minutes: 0,
    activeDates: new Set(),
    completedDates: new Set(),
    lastDate: "",
  };
}

function getLongestDateStreak(dates) {
  const sorted = Array.from(dates || []).sort();
  let longest = 0;
  let current = 0;
  let previous = "";
  sorted.forEach((date) => {
    current = previous && shiftDateKey(previous, 1) === date ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = date;
  });
  return longest;
}

function buildTaskRanking(tasks) {
  const stats = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    const title = getAnalysisTaskTitle(task);
    const current = stats.get(title) || { title, minutes: 0, count: 0, completedCount: 0 };
    current.minutes += getVisibleTaskMinutes(task);
    current.count += 1;
    if (task.status === "completed") {
      current.completedCount += 1;
    }
    stats.set(title, current);
  });
  return Array.from(stats.values())
    .filter((task) => task.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || b.completedCount - a.completedCount)
    .slice(0, 6);
}

function summarizeTaskMinutesByTitle(tasks) {
  const result = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    const minutes = getVisibleTaskMinutes(task);
    if (minutes > 0) {
      const title = getAnalysisTaskTitle(task);
      result.set(title, (result.get(title) || 0) + minutes);
    }
  });
  return result;
}

function normalizeLifeRecords(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const result = {};
  Object.entries(value).forEach(([date, record]) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      result[date] = normalizeLifeRecord(record);
    }
  });
  return result;
}

function normalizeLifeRecord(record = {}) {
  const meals = record?.meals && typeof record.meals === "object" ? record.meals : {};
  const sources = new Set(LIFE_MEAL_SOURCES.map(([value]) => value));
  const qualities = new Set(LIFE_MEAL_QUALITIES.map(([value]) => value));
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(record?.date || "").trim()) ? String(record.date).trim() : "",
    wakeTime: normalizeLifeTime(record?.wakeTime),
    sleepTime: normalizeLifeTime(record?.sleepTime),
    energy: ["low", "medium", "high"].includes(record?.energy) ? record.energy : "",
    mood: ["low", "medium", "high"].includes(record?.mood) ? record.mood : "",
    meals: Object.fromEntries(LIFE_MEALS.map(([key]) => {
      const meal = meals[key] || {};
      return [key, {
        source: sources.has(meal.source) ? meal.source : "",
        quality: qualities.has(meal.quality) ? meal.quality : "",
      }];
    })),
  };
}

function normalizeLifeTime(value) {
  const text = String(value || "").trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : "";
}

function hasLifeRecord(record) {
  const normalized = normalizeLifeRecord(record);
  return Boolean(normalized.wakeTime || normalized.sleepTime || normalized.energy || normalized.mood || LIFE_MEALS.some(([key]) => {
    const meal = normalized.meals[key];
    return meal.source || meal.quality;
  }));
}

function buildLifeRecordBlock(record, date) {
  const normalized = normalizeLifeRecord(record);
  const lines = [
    `> [!${LIFE_CALLOUT_TYPE}] 生活打卡 · ${date}`,
  ];
  const details = [];
  if (normalized.wakeTime) {
    details.push(`起床：${normalized.wakeTime}`);
  }
  if (normalized.sleepTime) {
    details.push(`昨晚入睡：${normalized.sleepTime}`);
    details.push(`作息：${isLateSleepTime(normalized.sleepTime) ? "熬夜" : "早睡"}`);
  }
  const sleepMinutes = getSleepMinutes(normalized.sleepTime, normalized.wakeTime);
  if (sleepMinutes > 0) {
    details.push(`睡眠：${formatCompactMinutes(sleepMinutes)}`);
  }
  if (normalized.energy) {
    details.push(`精力：${lifeLevelText(normalized.energy)}`);
  }
  if (normalized.mood) {
    details.push(`心情：${lifeLevelText(normalized.mood)}`);
  }
  if (details.length > 0) {
    lines.push(`> ${details.join(" · ")}`);
  }
  LIFE_MEALS.forEach(([key, label]) => {
    const meal = normalized.meals[key];
    if (meal.source || meal.quality) {
      lines.push(`> ${label}：${lifeMealSourceText(meal.source)}${meal.quality ? `（${lifeMealQualityText(meal.quality)}）` : ""}`);
    }
  });
  return lines.join("\n");
}

function parseLifeRecordBlock(markdown, expectedDate = "") {
  const datePattern = expectedDate ? escapeRegExp(expectedDate) : "(\\d{4}-\\d{2}-\\d{2})";
  const match = new RegExp(`> \\[!${escapeRegExp(LIFE_CALLOUT_TYPE)}\\] 生活打卡 · ${datePattern}((?:\\r?\\n>[^\\r\\n]*)*)`).exec(String(markdown || ""));
  if (!match) {
    return null;
  }
  const content = match[1] || "";
  const valueOf = (label) => new RegExp(`${label}：([^·\\r\\n]+)`).exec(content)?.[1]?.trim() || "";
  const meals = {};
  LIFE_MEALS.forEach(([key, label]) => {
    const value = valueOf(label);
    meals[key] = {
      source: { "自己做饭": "home", "食堂": "canteen", "点外卖": "takeout", "外出吃": "out", "未吃": "skip" }[value.replace(/（.*$/, "")] || "",
      quality: value.includes("均衡") ? "balanced" : value.includes("偏油/重口") ? "heavy" : value.includes("随便应付") ? "quick" : "",
    };
  });
  return normalizeLifeRecord({
    wakeTime: valueOf("起床"),
    sleepTime: valueOf("昨晚入睡"),
    energy: { 低: "low", 中: "medium", 高: "high" }[valueOf("精力")] || "",
    mood: { 差: "low", 普通: "medium", 好: "high" }[valueOf("心情")] || "",
    meals,
  });
}

function buildLifeSummary(records, month = "") {
  const normalizedRecords = normalizeLifeRecordList(records);
  const visibleRecords = normalizedRecords.filter((record) => isDateInMonth(record.date, month));
  const mealCounts = { home: 0, canteen: 0, takeout: 0, out: 0, skip: 0 };
  const mealQualityCounts = { balanced: 0, heavy: 0, quick: 0 };
  const mealSlotCounts = { breakfast: 0, lunch: 0, dinner: 0 };
  const energyCounts = { low: 0, medium: 0, high: 0 };
  const moodCounts = { low: 0, medium: 0, high: 0 };
  const sleepMinutes = [];
  let sleepRecordDays = 0;
  let lateSleepDays = 0;
  let adequateSleepDays = 0;
  let shortSleepDays = 0;
  let earlyWakeDays = 0;
  let fullMealRecordDays = 0;
  let skippedMealDays = 0;
  let energyDays = 0;
  let moodDays = 0;
  let totalEnergyScore = 0;
  let totalMoodScore = 0;
  const lateSleepDates = new Set();

  visibleRecords.forEach((record) => {
    const wake = timeToMinutes(record.wakeTime);
    if (wake >= 0 && wake <= 7 * 60) {
      earlyWakeDays += 1;
    }
    if (record.energy && energyCounts[record.energy] !== undefined) {
      energyCounts[record.energy] += 1;
      energyDays += 1;
      totalEnergyScore += lifeLevelScore(record.energy);
    }
    if (record.mood && moodCounts[record.mood] !== undefined) {
      moodCounts[record.mood] += 1;
      moodDays += 1;
      totalMoodScore += lifeLevelScore(record.mood);
    }
    const mealSources = LIFE_MEALS.map(([key]) => record.meals[key]?.source || "");
    if (mealSources.every(Boolean)) {
      fullMealRecordDays += 1;
    }
    if (mealSources.some((source) => source === "skip")) {
      skippedMealDays += 1;
    }
    LIFE_MEALS.forEach(([key]) => {
      const meal = record.meals[key] || {};
      const source = meal.source;
      const quality = meal.quality;
      if (source) {
        mealSlotCounts[key] += 1;
      }
      if (source && mealCounts[source] !== undefined) {
        mealCounts[source] += 1;
      }
      if (quality && mealQualityCounts[quality] !== undefined) {
        mealQualityCounts[quality] += 1;
      }
    });
  });

  normalizedRecords.forEach((record) => {
    const sleepDate = getLifeSleepDate(record);
    if (!isDateInMonth(sleepDate, month)) {
      return;
    }
    if (timeToMinutes(record.sleepTime) >= 0) {
      sleepRecordDays += 1;
    }
    const minutes = getSleepMinutes(record.sleepTime, record.wakeTime);
    if (minutes > 0) {
      sleepMinutes.push(minutes);
      if (minutes >= 8 * 60 && minutes <= 9 * 60) {
        adequateSleepDays += 1;
      }
      if (minutes < 8 * 60) {
        shortSleepDays += 1;
      }
    }
    if (isLateSleepTime(record.sleepTime) && !lateSleepDates.has(sleepDate)) {
      lateSleepDates.add(sleepDate);
      lateSleepDays += 1;
    }
  });
  const trackedMeals = mealCounts.home + mealCounts.canteen + mealCounts.takeout + mealCounts.out + mealCounts.skip;
  const trackedMealQualities = mealQualityCounts.balanced + mealQualityCounts.heavy + mealQualityCounts.quick;
  return {
    recordDays: visibleRecords.length,
    sleepRecordDays,
    averageSleepMinutes: sleepMinutes.length ? Math.round(sleepMinutes.reduce((sum, value) => sum + value, 0) / sleepMinutes.length) : 0,
    shortestSleepMinutes: sleepMinutes.length ? Math.min(...sleepMinutes) : 0,
    longestSleepMinutes: sleepMinutes.length ? Math.max(...sleepMinutes) : 0,
    lateSleepDays,
    adequateSleepDays,
    shortSleepDays,
    earlyWakeDays,
    mealCounts,
    mealQualityCounts,
    mealSlotCounts,
    fullMealRecordDays,
    skippedMealDays,
    energyCounts,
    moodCounts,
    energyDays,
    moodDays,
    averageEnergyScore: energyDays ? totalEnergyScore / energyDays : 0,
    averageMoodScore: moodDays ? totalMoodScore / moodDays : 0,
    trackedMeals,
    trackedMealQualities,
  };
}

function normalizeLifeRecordList(records) {
  return (Array.isArray(records) ? records : []).map((record) => normalizeLifeRecord(record)).filter(hasLifeRecord);
}

function getSleepMinutes(sleepTime, wakeTime) {
  const sleep = timeToMinutes(sleepTime);
  const wake = timeToMinutes(wakeTime);
  if (sleep < 0 || wake < 0) {
    return 0;
  }
  const minutes = (wake - sleep + 24 * 60) % (24 * 60);
  return minutes > 0 ? minutes : 0;
}

function isLateSleepTime(sleepTime) {
  const minutes = timeToMinutes(sleepTime);
  if (minutes < 0) {
    return false;
  }
  return minutes >= (21 * 60 + 55) || minutes < 12 * 60;
}

function getLifeSleepDate(record) {
  const recordDate = String(record?.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) {
    return "";
  }
  const sleep = timeToMinutes(record?.sleepTime);
  if (sleep < 0) {
    return "";
  }
  const wake = timeToMinutes(record?.wakeTime);
  if (wake >= 0) {
    return sleep > wake ? shiftDateKey(recordDate, -1) : recordDate;
  }
  return sleep >= 12 * 60 ? shiftDateKey(recordDate, -1) : recordDate;
}

function timeToMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ""));
  if (!match) {
    return -1;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : -1;
}

function lifeLevelText(value) {
  return ({ low: "低", medium: "中", high: "高" })[value] || "";
}

function lifeLevelScore(value) {
  return ({ low: 1, medium: 2, high: 3 })[value] || 0;
}

function formatLifeScore(value) {
  const score = Number(value) || 0;
  return score > 0 ? `${score.toFixed(1)}/3` : "--";
}

function isDateInMonth(date, month) {
  const normalizedDate = String(date || "").trim();
  const normalizedMonth = String(month || "").trim();
  return Boolean(normalizedDate && normalizedMonth && normalizedDate.startsWith(`${normalizedMonth}-`));
}

function lifeMealSourceText(value) {
  return ({ home: "自己做饭", canteen: "食堂", takeout: "点外卖", out: "外出吃", skip: "未吃" })[value] || "未记录";
}

function lifeMealQualityText(value) {
  return ({ balanced: "均衡", heavy: "偏油/重口", quick: "随便应付" })[value] || "";
}

function createSelect(parent, value, options) {
  const select = parent.createEl("select");
  options.forEach(([optionValue, label]) => {
    select.createEl("option", { attr: { value: optionValue }, text: label });
  });
  select.value = String(value || "");
  return select;
}

function findCompletionRhythm(tasks) {
  const groups = buildCompletionRhythmStats(tasks);
  const total = groups.reduce((sum, item) => sum + item.count, 0);
  const top = groups.slice().sort((a, b) => b.count - a.count)[0];
  return top && top.count > 0 ? { ...top, total } : null;
}

function buildCompletionRhythmStats(tasks) {
  const groups = [
    { label: "上午", start: 5, end: 12, count: 0 },
    { label: "下午", start: 12, end: 18, count: 0 },
    { label: "晚上", start: 18, end: 24, count: 0 },
    { label: "深夜", start: 0, end: 5, count: 0 },
  ];
  normalizeTaskList(tasks).forEach((task) => {
    const timestamp = getTaskCompletionTimestamp(task);
    if (!timestamp) {
      return;
    }
    const hour = new Date(timestamp).getHours();
    const group = groups.find((item) => hour >= item.start && hour < item.end);
    if (group) {
      group.count += 1;
    }
  });
  return groups;
}

function getTaskCompletionTimestamp(task) {
  const direct = normalizeTimestamp(task?.completedAt);
  if (direct) {
    return direct;
  }
  const recorded = [
    ...normalizePomodoros(task?.pomodoros).map((item) => normalizeTimestamp(item.endedAt)),
    ...normalizeManualEntries(task?.manualEntries).map((item) => normalizeTimestamp(item.recordedAt)),
  ];
  return Math.max(0, ...recorded);
}

function findLongestCompletionStreak(tasks, currentDates) {
  const allowedDates = new Set(currentDates || []);
  const datesByTitle = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    if (task.status !== "completed" || !allowedDates.has(task.date)) {
      return;
    }
    const title = getAnalysisTaskTitle(task);
    const dates = datesByTitle.get(title) || new Set();
    dates.add(task.date);
    datesByTitle.set(title, dates);
  });

  let best = null;
  datesByTitle.forEach((dates, title) => {
    const sorted = Array.from(dates).sort();
    let run = 0;
    let previous = "";
    sorted.forEach((date) => {
      run = previous && shiftDateKey(previous, 1) === date ? run + 1 : 1;
      if (!best || run > best.days) {
        best = { title, days: run };
      }
      previous = date;
    });
  });
  return best && best.days >= 2 ? best : null;
}

function getAnalysisTaskTitle(task) {
  const title = String(task?.title || "").trim();
  const date = String(task?.date || "").trim();
  const suffix = ` ${date}`;
  return date && title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : title;
}

function buildEmptyDateSummary() {
  return {
    totalTasks: 0,
    completedCount: 0,
    trackedMinutes: 0,
    completedTitles: [],
    trackedItems: [],
  };
}

function summarizeTasksByDate(tasks) {
  const map = new Map();
  normalizeTaskList(tasks).forEach((task) => {
    const key = String(task.date || todayKey());
    const current = map.get(key) || buildEmptyDateSummary();
    current.totalTasks += 1;
    const taskMinutes = getVisibleTaskMinutes(task);
    if (taskMinutes > 0) {
      current.trackedMinutes += taskMinutes;
      if (task.title) {
        current.trackedItems.push({
          title: String(task.title),
          minutes: taskMinutes,
        });
      }
    }
    if (task.status === "completed") {
      current.completedCount += 1;
      if (task.title) {
        current.completedTitles.push(String(task.title));
      }
    }
    map.set(key, current);
  });
  return map;
}

function shiftDateKey(value, offset) {
  const next = parseDateKey(value || todayKey());
  next.setDate(next.getDate() + Number(offset || 0));
  return toDateKey(next);
}

function calendarIntensity(minutes, maxMinutes) {
  if (!minutes || !maxMinutes) {
    return 0;
  }
  const ratio = minutes / maxMinutes;
  if (ratio >= 0.85) {
    return 4;
  }
  if (ratio >= 0.6) {
    return 3;
  }
  if (ratio >= 0.35) {
    return 2;
  }
  return 1;
}

function renderPieSvg(tasks, total) {
  if (!tasks.length || total <= 0) {
    return `
      <div class="time-list-pie time-list-pie--empty">
        <div class="time-list-pie-empty">暂无分布</div>
      </div>
    `;
  }

  const center = 60;
  const outerRadius = 52;
  const innerRadius = 32;
  let startAngle = -90;
  const slices = tasks.length === 1
    ? `<circle cx="${center}" cy="${center}" r="${outerRadius}" fill="${PIE_COLORS[0]}" />`
    : tasks.map((task, index) => {
      const minutes = Number(task.chartMinutes) || 0;
      const angle = (minutes / total) * 360;
      const path = donutSlicePath(center, center, outerRadius, innerRadius, startAngle, startAngle + angle);
      startAngle += angle;
      return `<path d="${path}" fill="${PIE_COLORS[index % PIE_COLORS.length]}" />`;
    }).join("");

  return `
    <div class="time-list-pie">
      <svg viewBox="0 0 120 120" role="img" aria-label="今日任务时间分布饼图">
        <circle cx="${center}" cy="${center}" r="${outerRadius}" fill="var(--background-modifier-border-hover)" />
        ${slices}
        <circle cx="${center}" cy="${center}" r="${innerRadius}" fill="var(--background-primary)" />
      </svg>
      <div class="time-list-pie-center">
        <strong>${escapeHtml(formatMinutes(total))}</strong>
        <span>完成用时</span>
      </div>
    </div>
  `;
}

function donutSlicePath(cx, cy, outerRadius, innerRadius, startAngle, endAngle) {
  const normalizedEndAngle = Math.min(endAngle, startAngle + 359.999);
  const largeArcFlag = normalizedEndAngle - startAngle > 180 ? 1 : 0;
  const outerStart = polarPoint(cx, cy, outerRadius, startAngle);
  const outerEnd = polarPoint(cx, cy, outerRadius, normalizedEndAngle);
  const innerEnd = polarPoint(cx, cy, innerRadius, normalizedEndAngle);
  const innerStart = polarPoint(cx, cy, innerRadius, startAngle);
  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function polarPoint(cx, cy, radius, angle) {
  const radians = (angle * Math.PI) / 180;
  return {
    x: roundSvgNumber(cx + radius * Math.cos(radians)),
    y: roundSvgNumber(cy + radius * Math.sin(radians)),
  };
}

function roundSvgNumber(value) {
  return Number(value.toFixed(3));
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampMinutes(value) {
  const number = Math.round(Number(value) || 0);
  return Math.max(0, Math.min(number, 24 * 60));
}

function normalizeFolderInput(value) {
  const text = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return text || "";
}

function normalizeFileInput(value) {
  const text = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  return text ? normalizePath(text) : "";
}

function normalizeTitleKey(title) {
  return cleanTaskText(title).replace(/\s+/g, "").toLowerCase();
}

function normalizeLineBreaks(text) {
  return String(text || "").replace(/\r\n/g, "\n");
}

function trimTrailingBlankLines(lines) {
  const next = lines.slice();
  while (next.length > 0 && next[next.length - 1].trim() === "") {
    next.pop();
  }
  return next;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function clone(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function notice(message) {
  new Notice(String(message || ""));
}

function addButton(parent, text, onClick, extraClass = "") {
  const button = parent.createEl("button", { text });
  if (extraClass) {
    extraClass.split(/\s+/).filter(Boolean).forEach((name) => button.addClass(name));
  }
  if (extraClass.includes("is-disabled")) {
    button.disabled = true;
  } else {
    button.addEventListener("click", onClick);
  }
  return button;
}

function addIconButton(parent, iconName, label, onClick, extraClass = "") {
  const button = parent.createEl("button", {
    cls: "time-list-icon-button",
    attr: {
      "aria-label": label,
      title: label,
      type: "button",
    },
  });
  if (extraClass) {
    extraClass.split(/\s+/).filter(Boolean).forEach((name) => button.addClass(name));
  }
  appendInlineIcon(button, iconName);
  if (extraClass.includes("is-disabled")) {
    button.disabled = true;
  } else {
    button.addEventListener("click", onClick);
  }
  return button;
}

function addIconTextButton(parent, iconName, label, onClick, extraClass = "") {
  const button = addButton(parent, label, onClick, `time-list-icon-text-button ${extraClass}`.trim());
  button.empty();
  appendInlineIcon(button, iconName);
  button.createSpan({ text: label });
  button.setAttribute("aria-label", label);
  button.setAttribute("title", label);
  return button;
}

function appendInlineIcon(parent, iconName) {
  const icon = parent.createSpan({ cls: "time-list-inline-icon" });
  try {
    setIcon(icon, iconName);
  } catch (error) {
    icon.setText("•");
  }
  return icon;
}

module.exports = DailyTimeListPlugin;
module.exports.default = DailyTimeListPlugin;
