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
  editorLivePreviewField,
} = require("obsidian");

const VIEW_TYPE_TIME_LIST = "time-list-view";

const DEFAULT_SETTINGS = {
  dailyFolder: "",
  habitFile: "",
  dailyCheckins: [],
  lifeCheckinFile: "",
};
const TIME_LIST_BLOCK_START = "<!-- time-list:start -->";
const TIME_LIST_BLOCK_END = "<!-- time-list:end -->";
const LIFE_CALLOUT_TYPE = "time-list-life";
const TASK_CALLOUT_TYPE = LIFE_CALLOUT_TYPE;
const DIARY_CALLOUT_TYPE = LIFE_CALLOUT_TYPE;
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
            await this.plugin.refreshToday(true);
          });
      });

    new Setting(containerEl)
      .setName("习惯文件")
      .setDesc("填写一个 Markdown 文件路径，点击顶部导入按钮可添加今日习惯任务。")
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
      .setName("生活打卡文件")
      .setDesc("指定固定的 Markdown 文件，每行一个打卡项，支持列表或复选框。文件修改后自动更新；留空时使用界面添加的选项。")
      .addText((text) => {
        text.setPlaceholder("例如 Templates/生活打卡.md")
          .setValue(this.plugin.settings.lifeCheckinFile || "")
          .onChange(async (value) => {
            this.plugin.settings.lifeCheckinFile = normalizeFileInput(value);
            await this.plugin.savePluginData();
            await this.plugin.loadLifeCheckinOptions();
            this.plugin.render();
          });
      });

    new Setting(containerEl)
      .setName("数据保存")
      .setDesc("任务、生活打卡、日记与计时记录均保存在日记文件中，插件只保存设置。习惯任务通过顶部导入按钮添加。");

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

    this.cleanupInputLayout = setupInputModalLayout(contentEl, textarea);
  }

  onClose() {
    this.cleanupInputLayout?.();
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

    this.cleanupInputLayout = setupInputModalLayout(contentEl, minutesInput);
  }

  onClose() {
    this.cleanupInputLayout?.();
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

    this.cleanupInputLayout = setupInputModalLayout(contentEl, summaryInput);
  }

  onClose() {
    this.cleanupInputLayout?.();
    this.contentEl.empty();
  }
}

function setupInputModalLayout(contentEl, initialInput) {
  const modal = contentEl.closest(".modal");
  const doc = contentEl.ownerDocument;
  const win = doc.defaultView;
  const viewport = win.visualViewport;
  modal?.classList.add("time-list-input-modal");
  const fields = Array.from(contentEl.children).filter((child) => !child.classList.contains("time-list-modal-actions"));
  const body = contentEl.createDiv({ cls: "time-list-modal-body" });
  contentEl.insertBefore(body, contentEl.firstChild);
  fields.forEach((field) => body.appendChild(field));
  const update = () => {
    modal?.style.setProperty("--time-list-visible-height", `${viewport?.height || win.innerHeight}px`);
    modal?.style.setProperty("--time-list-visible-top", `${viewport?.offsetTop || 0}px`);
  };
  update();
  viewport?.addEventListener("resize", update);
  viewport?.addEventListener("scroll", update);
  win.addEventListener("resize", update);
  const focusHandle = win.setTimeout(() => initialInput.focus(), 0);
  return () => {
    win.clearTimeout(focusHandle);
    viewport?.removeEventListener("resize", update);
    viewport?.removeEventListener("scroll", update);
    win.removeEventListener("resize", update);
    if (contentEl.contains(doc.activeElement)) doc.activeElement.blur();
  };
}

class DailyTimeListPlugin extends Plugin {
  async onload() {
    await this.loadPluginData();

    this.currentTab = "tasks";
    this.summaryMonth = monthKey(todayKey());
    this.analysisMonth = monthKey(todayKey());
    this.lifeMonth = monthKey(todayKey());
    this.lifeDate = "";
    this.lifeChartTab = "checkins";
    this.diaryDate = todayKey();
    this.diaryDrafts = new Map();
    this.lifeDrafts = new Map();
    this.summaryFocusDate = todayKey();
    this.calendarPanelMode = "month";
    this.calendarNoteCache = new Map();
    this.calendarLoadedDates = new Set();
    this.calendarLoadingDates = new Set();
    this.timerHandle = null;
    this.view = null;
    this.lastDailyNoteSyncAt = 0;
    try { await this.reloadFileState(); } catch (error) { notice(`读取笔记失败：${error.message}`); }

    this.registerView(VIEW_TYPE_TIME_LIST, (leaf) => new TimeListView(leaf, this));
    this.registerEditorExtension(createTaskMetadataEditorExtension());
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
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.handleVaultChange(file, oldPath)));

    this.registerEvent(this.app.vault.on("delete", (file) => this.handleVaultChange(file)));

    this.app.workspace.onLayoutReady(() => {
      this.startTicker();
      this.render();
    });
  }

  async onunload() {
    this.stopTicker();
    if (this.fileRefreshHandle) window.clearTimeout(this.fileRefreshHandle);
    await Promise.allSettled([...this.lifeDrafts.values()].map((draft) => draft.pending));
    globalThis.clearTimeout?.(this.lifeSavedFeedbackTimer);
    await this.fileOperationQueue?.catch(() => undefined);
    await this.app.workspace.detachLeavesOfType(VIEW_TYPE_TIME_LIST);
  }

  async loadPluginData() {
    const stored = (await this.loadData()) || {};
    this.settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
    delete this.settings.syncToDailyNote;
    this.state = clone(DEFAULT_STATE);
    this.fileOperationQueue = Promise.resolve();
    this.storageVersion = 2;
    if (stored.storageVersion !== 2 && stored.state && Object.keys(stored.state).length) {
      // Archive before replacing plugin data; never merge an old cache into live notes.
      const base = "Daily Time List 旧数据恢复备份";
      let backupPath = `${base}.md`;
      let suffix = 1;
      while (this.app.vault.getAbstractFileByPath(backupPath)) backupPath = `${base} ${suffix++}.md`;
      await this.app.vault.create(backupPath, buildLegacyRecoveryNote(stored.state));
      notice(`旧插件数据已备份到「${backupPath}」，当前记录以日记文件为准。`);
    }
    await this.savePluginData();
  }

  async savePluginData() {
    const previousSave = this.pluginDataSaveQueue || Promise.resolve();
    this.pluginDataSaveQueue = previousSave.catch(() => undefined).then(() => this.saveData({
      storageVersion: this.storageVersion || 2,
      settings: this.settings,
    }));
    await this.pluginDataSaveQueue;
  }

  queueFileOperation(operation) {
    const next = (this.fileOperationQueue || Promise.resolve()).catch(() => undefined).then(operation);
    this.fileOperationQueue = next;
    return next;
  }

  async reloadFileState() {
    await this.loadLifeCheckinOptions();
    const tasks = [];
    const lifeRecords = {};
    const dismissedHabitTasks = {};
    const activeSessions = [];
    const cache = new Map();
    const dateFiles = new Map();
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    try {
      const files = folder ? this.listDailyFolderMarkdownFiles(folder) : [];
      for (const file of files) {
        const date = inferDateKeyFromFile(file);
        if (!date) continue;
        if (dateFiles.has(date)) throw new Error(`${date} 对应多个日记文件：${dateFiles.get(date)}、${file.path}。请保留一个对应日期的文件。`);
        dateFiles.set(date, file.path);
        const content = await this.app.vault.read(file);
        const records = parseDailyNoteTasks(content, date);
        tasks.push(...records);
        cache.set(date, dedupeTasks([...(cache.get(date) || []), ...records]));
        const life = parseLifeRecordBlock(content, date);
        if (life) lifeRecords[date] = life;
        const runtime = parseDailyRuntime(content);
        dismissedHabitTasks[date] = runtime.dismissedHabitTasks;
        if (runtime.activePomodoro) activeSessions.push({ ...runtime.activePomodoro, date });
      }
      // Publish a complete snapshot, so deleted notes/blocks disappear from every view.
      this.state = {
        ...clone(DEFAULT_STATE), tasks: dedupeTasks(tasks), lifeRecords, dismissedHabitTasks,
        activePomodoro: activeSessions.sort((a, b) => b.startedAt - a.startedAt)
          .find((active) => tasks.some((task) => task.id === active.taskId)) || null,
      };
      this.calendarNoteCache = cache;
      this.calendarLoadedDates = new Set(cache.keys());
      this.fileReadError = "";
    } catch (error) {
      this.state = clone(DEFAULT_STATE);
      this.calendarNoteCache = new Map();
      this.calendarLoadedDates = new Set();
      this.fileReadError = error.message;
      throw error;
    }
  }

  async mutateDailyNote(date, update, create = false) {
    const folder = this.settings.dailyFolder;
    return this.queueFileOperation(async () => {
      if (folder !== this.settings.dailyFolder) throw new Error("日记文件夹设置已改变，请重新打开页面后保存。");
      const matching = this.listDailyFolderMarkdownFiles().filter((file) => inferDateKeyFromFile(file) === date);
      if (matching.length > 1) throw new Error(`${date} 对应多个日记文件，请先核对文件。`);
      const file = create ? await this.ensureDailyNoteFile(date) : this.findDailyNoteFile(date);
      if (!file) throw new Error("日记文件不存在，请检查日记文件夹或刷新列表。");
      await this.app.vault.process(file, (content) => update(content));
      try {
        await this.reloadFileState();
      } catch (error) {
        notice(`文件已写入，但重新读取失败：${error.message}`);
      }
      this.render();
    });
  }

  async updateTaskInFile(taskId, update, remove = false) {
    const reference = this.findTask(taskId);
    if (!reference) throw new Error("任务已不存在，请刷新列表。");
    await this.mutateDailyNote(reference.date, (content) => {
      const tasks = parseDailyNoteTasks(content, reference.date);
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index < 0) throw new Error("文件中的任务已被删除或重命名，请刷新后操作。");
      const previous = tasks[index];
      const runtime = parseDailyRuntime(content);
      if (remove) {
        tasks.splice(index, 1);
        runtime.dismissedHabitTasks = [...new Set([...runtime.dismissedHabitTasks, normalizeTitleKey(previous.title)])];
        if (runtime.activePomodoro?.taskId === taskId) runtime.activePomodoro = null;
      } else {
        update(tasks[index], runtime);
      }
      return replaceDailyRuntime(replaceDailyNoteTaskBlock(content, tasks, remove ? [previous] : [], reference.date), runtime);
    });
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
        if (this.currentTab === "life" || this.currentTab === "diary") {
          const clock = this.view?.contentEl.querySelector(".time-list-timer-clock");
          if (clock) clock.setText(formatClock(getActiveElapsedMs(this.state.activePomodoro)));
          return;
        }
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

  handleVaultChange(file, oldPath = "") {
    if (!file) return;
    const isFolder = file.extension === undefined;
    const checkinPath = normalizeFileInput(this.settings.lifeCheckinFile);
    const isCheckinFile = checkinPath && [file.path, oldPath].includes(checkinPath);
    if (!isFolder && !isCheckinFile && !this.isDailyNoteScopedFile(file) && !this.isDailyNoteScopedFile({ path: oldPath })) return;
    for (const [key, draft] of this.diaryDrafts || []) {
      if (!draft.dirty && !draft.saving && !draft.loading) this.diaryDrafts.delete(key);
    }
    if (this.fileRefreshHandle) window.clearTimeout(this.fileRefreshHandle);
    this.fileRefreshHandle = window.setTimeout(() => {
      this.fileRefreshHandle = null;
      void this.refreshToday(true);
    }, 150);
  }

  render() {
    if (!this.view) {
      return;
    }

    const root = this.view.contentEl;
    root.empty();

    const wrapper = root.createDiv({ cls: "time-list-root" });
    if (this.fileReadError) wrapper.createDiv({ cls: "time-list-empty", text: `读取笔记失败：${this.fileReadError}。请检查文件后点击刷新。` });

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
    addIconButton(headerActions, "book-open", "日记", () => {
      this.currentTab = "diary";
      this.render();
    }, this.currentTab === "diary" ? "is-active" : "");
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
    } else if (this.currentTab === "diary") {
      this.renderDiary(wrapper);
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

  diaryDraftKey(date) {
    return `${this.settings.dailyFolder}/${date}`;
  }

  renderDiary(wrapper) {
    const date = this.diaryDate;
    const section = wrapper.createDiv({ cls: "time-list-section time-list-diary-section" });
    const card = section.createDiv({ cls: "time-list-summary-card time-list-diary-card" });
    const head = card.createDiv({ cls: "time-list-card-head time-list-calendar-toolbar time-list-diary-toolbar" });
    addIconButton(head, "chevron-left", "前一天", () => {
      this.diaryDate = shiftDateKey(date, -1);
      this.render();
    });
    const dateInput = head.createEl("input", { type: "date", attr: { "aria-label": "日记日期" } });
    dateInput.value = date;
    dateInput.addEventListener("change", () => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value) && dateInput.checkValidity()) {
        this.diaryDate = dateInput.value;
        this.render();
      }
    });
    addIconButton(head, "chevron-right", "后一天", () => {
      this.diaryDate = shiftDateKey(date, 1);
      this.render();
    });
    addIconButton(head, "rotate-ccw", "回到今天", () => {
      this.diaryDate = todayKey();
      this.render();
    });
    card.createEl("strong", { text: `${date} 日记` });
    if (!normalizeFolderInput(this.settings.dailyFolder)) {
      card.createDiv({ cls: "time-list-empty", text: "先在设置中填写日记文件夹，即可查看和写日记。" });
      card.createEl("button", { text: "打开设置" }).addEventListener("click", () => this.openSettings());
      return;
    }
    const key = this.diaryDraftKey(date);
    const draft = this.diaryDrafts.get(key);
    if (!draft) {
      this.diaryDrafts.set(key, { loading: true });
      void this.loadDiaryDraft(date, key);
    }
    if (!draft || draft.loading) {
      card.createDiv({ cls: "time-list-empty", text: "正在读取日记…" });
      return;
    }
    if (draft.error) {
      card.createDiv({ cls: "time-list-empty", text: `读取失败：${draft.error}` });
      card.createEl("button", { text: "重试" }).addEventListener("click", () => {
        this.diaryDrafts.delete(key);
        this.render();
      });
      return;
    }
    const editor = card.createEl("textarea", {
      cls: "time-list-diary-editor",
      attr: { "aria-label": `${date} 日记内容`, placeholder: "记录今天发生的事、感受与想法…" },
    });
    editor.value = draft.text;
    editor.disabled = Boolean(draft.saving);
    const status = card.createDiv({ cls: "time-list-life-hint", text: draft.message || (draft.dirty ? "有未保存的修改" : "可以开始记录了") });
    editor.addEventListener("input", () => {
      draft.text = editor.value;
      draft.dirty = draft.text !== draft.base;
      draft.message = "";
      status.setText(draft.dirty ? "有未保存的修改" : "可以开始记录了");
    });
    const actions = card.createDiv({ cls: "time-list-modal-actions" });
    const open = actions.createEl("button", { text: "打开日记文件" });
    open.addEventListener("click", async () => {
      try {
        const file = await this.ensureDailyNoteFile(date);
        if (file) await this.app.workspace.getLeaf("tab").openFile(file);
      } catch (error) {
        notice(`打开日记失败：${error.message}`);
      }
    });
    const save = actions.createEl("button", { text: draft.saving ? "保存中…" : "保存日记", cls: "mod-cta" });
    save.disabled = Boolean(draft.saving);
    save.addEventListener("click", async () => {
      if (draft.saving) return;
      draft.saving = true;
      save.disabled = true;
      editor.disabled = true;
      try {
        await this.mutateDailyNote(date, (current) => {
          const currentDiary = parseDiaryRecordBlock(current, date);
          if (currentDiary !== draft.base && currentDiary !== draft.text) {
            throw new Error("日记块已有其他修改，草稿已保留。请打开日记文件核对并合并内容。");
          }
          return replaceDiaryRecordBlock(current, draft.text, date);
        }, true);
        draft.base = draft.text;
        draft.dirty = false;
        draft.message = "已保存";
        status.setText("已保存");
        notice("日记已保存");
      } catch (error) {
        draft.message = `保存失败：${error.message}`;
        status.setText(`保存失败：${error.message}`);
        notice(`日记保存失败：${error.message}`);
      } finally {
        draft.saving = false;
        save.disabled = false;
        editor.disabled = false;
        if (this.currentTab === "diary" && this.diaryDraftKey(this.diaryDate) === key) this.render();
      }
    });
  }

  async loadDiaryDraft(date, key) {
    try {
      const file = this.findDailyNoteFile(date);
      const text = file ? parseDiaryRecordBlock(await this.app.vault.read(file), date) : "";
      this.diaryDrafts.set(key, { text, base: text, dirty: false });
    } catch (error) {
      this.diaryDrafts.set(key, { error: error.message });
    }
    if (this.currentTab === "diary" && this.diaryDraftKey(this.diaryDate) === key) this.render();
  }

  renderLife(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-life-section" });
    const today = todayKey();
    const date = this.lifeDate || today;
    const lifeKey = this.diaryDraftKey(date);
    const draft = this.lifeDrafts.get(lifeKey);
    const record = draft || this.getLifeRecord(date);
    const activePage = this.lifePage || "checkin";
    const pageTabs = section.createDiv({ cls: "time-list-life-page-tabs", attr: { role: "tablist", "aria-label": "生活打卡页面" } });
    for (const [key, label] of [["checkin", "打卡"], ["overview", "概览"]]) {
      const tab = pageTabs.createEl("button", { text: label, cls: activePage === key ? "is-active" : "", attr: { type: "button", role: "tab", "aria-selected": String(activePage === key) } });
      tab.addEventListener("click", () => { this.lifePage = key; this.render(); });
    }
    const checkinPage = section.createDiv({ cls: `time-list-life-page time-list-life-page--checkin${activePage === "checkin" ? " is-active" : ""}` });
    const checkin = checkinPage.createDiv({ cls: "time-list-summary-card time-list-life-checkin" });
    const head = checkin.createDiv({ cls: "time-list-life-heading" });
    const emblem = head.createDiv({ cls: "time-list-life-emblem" });
    appendInlineIcon(emblem, "heart-pulse");
    const heading = head.createDiv({ cls: "time-list-life-heading-text" });
    heading.createEl("h3", { text: "生活打卡" });
    const saved = !draft && this.lifeSavedFeedback?.key === lifeKey && this.lifeSavedFeedback.until > Date.now();
    if (draft || saved) {
      const status = head.createDiv({ cls: `time-list-life-save-status${draft?.error ? " is-error" : saved ? " is-saved" : ""}`, attr: { role: "status", "aria-live": "polite" } });
      appendInlineIcon(status, draft?.error ? "circle-alert" : draft?.saving ? "loader-circle" : "circle-check");
      status.createSpan({ text: draft?.error ? "未保存" : draft?.saving ? "保存中" : draft ? "待保存" : "已记录" });
    }
    const dateNav = checkin.createDiv({ cls: "time-list-life-date-nav" });
    addIconButton(dateNav, "chevron-left", "前一天打卡", () => this.selectLifeDate(shiftDateKey(date, -1)));
    const dateInput = dateNav.createEl("input", { attr: { type: "date", "aria-label": "打卡日期", max: today } });
    dateInput.value = date;
    dateInput.addEventListener("change", () => {
      if (!dateInput.checkValidity() || !this.selectLifeDate(dateInput.value)) dateInput.value = date;
    });
    const nextDay = addIconButton(dateNav, "chevron-right", "后一天打卡", () => this.selectLifeDate(shiftDateKey(date, 1)));
    nextDay.disabled = date >= today;
    dateNav.createEl("button", { text: "昨天", attr: { type: "button", "aria-label": "补记昨天" } }).addEventListener("click", () => this.selectLifeDate(shiftDateKey(todayKey(), -1)));
    dateNav.createEl("button", { text: "今天", attr: { type: "button", "aria-label": "回到今天打卡" } }).addEventListener("click", () => this.selectLifeDate(todayKey()));
    const update = (change) => this.updateLifeCheckin(date, change);
    const states = checkin.createDiv({ cls: "time-list-life-states" });
    this.renderLifeChoices(states, "精力", record.energy, [["low", "低"], ["medium", "中"], ["high", "高"]], (value) => update((next) => { next.energy = value; }));
    this.renderLifeChoices(states, "心情", record.mood, [["low", "差"], ["medium", "普通"], ["high", "好"]], (value) => update((next) => { next.mood = value; }));
    const names = normalizeDailyCheckins([...this.getLifeCheckinOptions(), ...(date < today ? record.checkins : [])]);
    const checkinFile = normalizeFileInput(this.settings.lifeCheckinFile);
    const habitSection = checkin.createDiv({ cls: "time-list-life-habits" });
    const habitHead = habitSection.createDiv({ cls: "time-list-life-subhead" });
    habitHead.createEl("strong", { text: "每日小事" });
    const completed = Number(isLifeExerciseDone(record)) + Number(record.footBath) + names.filter((name) => record.checkins.includes(name)).length;
    habitHead.createSpan({ cls: "time-list-life-progress", text: `已完成 ${completed} / ${names.length + 2}` });
    const habits = habitSection.createDiv({ cls: "time-list-life-habit-grid" });
    this.renderLifeChip(habits, "运动", isLifeExerciseDone(record), () => update((next) => { next.exercised = !isLifeExerciseDone(next); }), { tile: true, icon: "dumbbell" });
    this.renderLifeChip(habits, "泡脚", record.footBath, () => update((next) => { next.footBath = !next.footBath; }), { tile: true, icon: "droplets" });
    for (const name of names) {
      this.renderLifeChip(habits, name, record.checkins.includes(name), () => update((next) => {
        next.checkins = next.checkins.includes(name) ? next.checkins.filter((item) => item !== name) : [...next.checkins, name];
      }), { tile: true, icon: "circle-dot" });
    }
    const habitActions = habitSection.createDiv({ cls: "time-list-life-habit-actions" });
    const add = habitActions.createEl("button", { cls: "time-list-life-add", attr: { type: "button" } });
    appendInlineIcon(add, checkinFile ? "file-pen-line" : "plus");
    add.createSpan({ text: checkinFile ? "编辑打卡文件" : "添加打卡项" });
    add.addEventListener("click", async () => {
      if (checkinFile) {
        try {
          const file = this.app.vault.getAbstractFileByPath(checkinFile);
          if (!file || file.extension !== "md") throw new Error(`找不到 Markdown 文件：${checkinFile}`);
          await this.app.workspace.getLeaf("tab").openFile(file);
        } catch (error) { notice(error.message); }
        return;
      }
      new TaskTextModal(this.app, "添加每日打卡项", "例如：阅读、拉伸、喝水。每行一个，每天都会显示。", async (value) => {
        const added = normalizeDailyCheckins(value.split(/\r?\n/));
        if (!added.length) return;
        await this.saveDailyCheckins([...normalizeDailyCheckins(this.settings.dailyCheckins), ...added]);
      }).open();
    });
    if (this.getLifeCheckinOptions().length && !checkinFile) {
      const manage = habitActions.createEl("details", { cls: "time-list-life-manage" });
      manage.createEl("summary", { text: "管理打卡项" });
      const list = manage.createDiv({ cls: "time-list-life-chips" });
      for (const name of this.getLifeCheckinOptions()) {
        list.createEl("button", { text: `移除 ${name}` }).addEventListener("click", () => this.saveDailyCheckins(normalizeDailyCheckins(this.settings.dailyCheckins).filter((item) => item !== name)));
      }
    }
    if (checkinFile && this.lifeCheckinFileError) habitSection.createDiv({ cls: "time-list-life-error", attr: { role: "alert" }, text: this.lifeCheckinFileError });
    if (draft?.error) {
      const error = checkin.createDiv({ cls: "time-list-life-error", attr: { role: "alert" }, text: `未保存：${draft.error}` });
      error.createEl("button", { text: "重试保存" }).addEventListener("click", () => this.saveLifeCheckin(date, lifeKey, draft));
    }

    const routine = checkin.createDiv({ cls: "time-list-life-routine" });
    const routineHead = routine.createDiv({ cls: "time-list-life-subhead" });
    routineHead.createEl("strong", { text: "作息与三餐" });
    const sleep = routine.createDiv({ cls: "time-list-life-sleep-grid" });
    const night = sleep.createDiv({ cls: "time-list-life-sleep-cell" });
    this.renderLifeChoices(night, date === today ? "昨晚熬夜了吗" : `${Number(shiftDateKey(date, -1).slice(5, 7))}/${Number(shiftDateKey(date, -1).slice(8))} 晚熬夜了吗`, record.lateNight, [[false, "没有熬夜"], [true, "熬夜了"]], (value) => update((next) => { next.lateNight = value; }), null);
    const morning = sleep.createDiv({ cls: "time-list-life-sleep-cell" });
    this.renderLifeChoices(morning, date === today ? "今天早起了吗" : "当天早起了吗", record.earlyRise, [[true, "早起了"], [false, "没有早起"]], (value) => update((next) => { next.earlyRise = value; }), null);
    const meals = routine.createDiv({ cls: "time-list-life-meals" });
    LIFE_MEALS.forEach(([key, label]) => {
      const meal = record.meals[key];
      const row = meals.createDiv({ cls: "time-list-life-meal" });
      this.renderLifeChoices(row, label, meal.source, LIFE_MEAL_SOURCES.filter(([value]) => value), (value) => update((next) => {
        next.meals[key].source = value;
        if (!value || value === "skip") next.meals[key].quality = "";
      }));
      if (meal.source && meal.source !== "skip") {
        const quality = row.createDiv({ cls: "time-list-life-meal-quality" });
        this.renderLifeChoices(quality, `${label}感受`, meal.quality, LIFE_MEAL_QUALITIES.filter(([value]) => value), (value) => update((next) => { next.meals[key].quality = value; }));
      }
    });

    const overviewPage = section.createDiv({ cls: `time-list-life-page time-list-life-page--overview${activePage === "overview" ? " is-active" : ""}` });
    const monthCard = overviewPage.createDiv({ cls: "time-list-summary-card time-list-life-month" });
    const monthToolbar = monthCard.createDiv({ cls: "time-list-card-head time-list-calendar-toolbar time-list-life-month-toolbar" });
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
    const nextMonth = addIconButton(right, "chevron-right", "下个月", () => {
      this.lifeMonth = shiftMonthKey(this.lifeMonth, 1);
      this.render();
    });
    nextMonth.disabled = this.lifeMonth >= monthKey(today);

    this.renderLifeOverview(monthCard, date);
  }

  selectLifeDate(date, reveal = false) {
    if (!isValidLifeDate(date) || date > todayKey()) return false;
    this.lifeDate = date === todayKey() ? "" : date;
    this.lifeMonth = monthKey(date);
    this.render();
    if (reveal) this.view?.contentEl.querySelector(".time-list-life-checkin")?.scrollIntoView({ block: "start" });
    return true;
  }

  renderLifeOverview(parent, selectedDate) {
    const today = todayKey();
    const records = this.getLifeRecordsForMonth(this.lifeMonth, true).filter((record) => record.date <= today);
    const summary = buildLifeSummary(records, this.lifeMonth);
    const days = buildLifeChartDays(records, this.lifeMonth, today);
    const allRecords = Object.entries(this.state.lifeRecords || {}).map(([date, record]) => ({ ...record, date }));
    const streak = calculateLifeStreak(allRecords, today);
    const week = calculateLifeWeekRate(allRecords, today);
    const quickStats = parent.createDiv({ cls: "time-list-life-overview-stats" });
    this.renderMetricCard(quickStats, "连续打卡", `${streak} 天`, "flame");
    this.renderMetricCard(quickStats, "本周完成率", `${week.completed} / ${week.total} 天`, "calendar-check");
    quickStats.createDiv({ cls: "time-list-life-week-progress", attr: { role: "img", "aria-label": `本周完成率 ${week.percent}%` } }).createDiv({ cls: "time-list-life-week-progress-fill", attr: { style: `width:${week.percent}%` } });
    const activeTab = this.lifeChartTab || "checkins";
    const tabs = parent.createDiv({ cls: "time-list-life-chart-tabs", attr: { role: "tablist", "aria-label": "概览图表" } });
    for (const [key, label] of [["checkins", "打卡"], ["states", "精力心情"], ["meals", "饮食"]]) {
      const tab = tabs.createEl("button", { text: label, cls: activeTab === key ? "is-active" : "", attr: { type: "button", role: "tab", "aria-selected": String(activeTab === key) } });
      tab.addEventListener("click", () => { this.lifeChartTab = key; this.render(); });
    }
    const panel = parent.createDiv({ cls: `time-list-life-chart-panel time-list-life-chart-panel--${activeTab}`, attr: { role: "tabpanel", "aria-label": { checkins: "打卡图表", states: "精力心情图表", meals: "饮食图表" }[activeTab] } });
    if (activeTab === "states") {
      this.renderLifeTrend(panel, days, "energy", "精力", ["低", "中", "高"]);
      this.renderLifeTrend(panel, days, "mood", "心情", ["差", "普通", "好"]);
      return;
    }
    if (activeTab === "meals") {
      this.renderLifeDonut(panel, "就餐方式", LIFE_MEAL_SOURCES.filter(([key]) => key).map(([key, label]) => ({ label, count: summary.mealCounts[key] })), "餐");
      this.renderLifeDonut(panel, "饮食感受", LIFE_MEAL_QUALITIES.filter(([key]) => key).map(([key, label]) => ({ label, count: summary.mealQualityCounts[key] })), "次");
      return;
    }
    const calendar = panel.createDiv({ cls: "time-list-life-calendar-chart" });
    const head = calendar.createDiv({ cls: "time-list-life-subhead" });
    head.createEl("strong", { text: "打卡日历" });
    head.createSpan({ cls: "time-list-life-chart-note", text: `已记录 ${days.filter((day) => day.hasRecord).length} / ${days.filter((day) => !day.future).length} 天` });
    const grid = calendar.createDiv({ cls: "time-list-life-calendar-grid", attr: { role: "group", "aria-label": "点击日期查看或补记" } });
    for (const weekday of WEEKDAY_SHORT) grid.createSpan({ cls: "time-list-life-weekday", text: weekday, attr: { "aria-hidden": "true" } });
    const offset = (parseDateKey(days[0].date).getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) grid.createSpan({ attr: { "aria-hidden": "true" } });
    for (const day of days) {
      const label = `${day.date}，${day.future ? "尚未到来" : day.hasRecord ? "有记录，点击查看" : "未记录，点击补记"}`;
      const button = grid.createEl("button", { cls: `time-list-life-calendar-day${day.hasRecord ? " has-record" : ""}${day.date === selectedDate ? " is-selected" : ""}`, attr: { type: "button", "aria-label": label, "aria-pressed": String(day.date === selectedDate), "aria-current": day.date === today ? "date" : "false", title: label } });
      button.createSpan({ text: String(Number(day.date.slice(8))) });
      button.createSpan({ cls: "time-list-life-calendar-dot", attr: { "aria-hidden": "true" } });
      button.disabled = day.future;
      button.addEventListener("click", () => this.selectLifeDate(day.date, true));
    }
    calendar.createDiv({ cls: "time-list-life-chart-note", text: "● 有记录 · 点击日期补记" });
    const rows = [
      { label: "运动", count: summary.exerciseDays },
      { label: "泡脚", count: summary.footBathDays },
      { label: "早起", count: summary.earlyWakeDays },
      { label: "熬夜", count: summary.lateSleepDays, warning: true },
      ...normalizeDailyCheckins([...this.getLifeCheckinOptions(), ...Object.keys(summary.checkinCounts)]).map((label) => ({ label, count: summary.checkinCounts[label] || 0 })),
    ];
    const ranking = panel.createDiv({ cls: "time-list-life-bar-chart" });
    ranking.createEl("strong", { text: "打卡天数" });
    const maximum = Math.max(1, ...rows.map((row) => row.count));
    for (const row of rows) {
      const bar = ranking.createDiv({ cls: `time-list-life-chart-bar-row${row.warning ? " is-warning" : ""}` });
      bar.createSpan({ cls: "time-list-life-chart-bar-label", text: row.label });
      const track = bar.createDiv({ cls: "time-list-life-chart-bar-track", attr: { role: "img", "aria-label": `${row.label} ${row.count} 天` } });
      track.createDiv({ cls: "time-list-life-chart-bar-fill", attr: { style: `width:${row.count / maximum * 100}%` } });
      bar.createSpan({ text: `${row.count} 天` });
    }
    if (summary.lateSleepDays) ranking.createDiv({ cls: "time-list-life-chart-note", text: "熬夜按实际那一晚归日" });
  }

  renderLifeTrend(parent, days, key, title, labels) {
    const chart = parent.createDiv({ cls: `time-list-life-trend time-list-life-trend--${key}` });
    chart.createEl("strong", { text: title });
    const points = days.map((day) => ({ date: day.date, value: day[key] }));
    if (!points.some((point) => point.value !== null)) {
      chart.createDiv({ cls: "time-list-life-chart-empty", text: `本月还没有${title}记录` });
      return;
    }
    chart.createDiv({ cls: "time-list-life-trend-svg" }).innerHTML = renderLifeTrendSvg(points, title, labels);
  }

  renderLifeDonut(parent, title, rows, unit) {
    const chart = parent.createDiv({ cls: "time-list-life-donut-chart" });
    chart.createEl("strong", { text: title });
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    if (!total) {
      chart.createDiv({ cls: "time-list-life-chart-empty", text: `本月还没有${title}记录` });
      return;
    }
    const layout = chart.createDiv({ cls: "time-list-life-donut-layout" });
    layout.createDiv({ cls: "time-list-life-donut-svg" }).innerHTML = renderLifeDonutSvg(rows, title, unit);
    const legend = layout.createDiv({ cls: "time-list-life-donut-legend" });
    rows.forEach((row, index) => {
      if (!row.count) return;
      const item = legend.createDiv({ cls: "time-list-life-donut-key" });
      item.createSpan({ cls: "time-list-life-donut-swatch", attr: { style: `color:var(--life-series-${index % 5})`, "aria-hidden": "true" } });
      item.createSpan({ text: row.label });
      item.createSpan({ text: `${row.count}${unit} · ${Math.round(row.count / total * 100)}%` });
    });
  }

  renderLifeChip(parent, label, active, onClick, options = {}) {
    const button = parent.createEl("button", {
      cls: `time-list-life-chip${options.tile ? " time-list-life-habit" : ""}${active ? " is-active" : ""}`,
      attr: { type: "button", "aria-pressed": String(Boolean(active)), "aria-label": label },
    });
    if (options.icon) {
      const icon = button.createSpan({ cls: "time-list-life-chip-icon", attr: { "aria-hidden": "true" } });
      appendInlineIcon(icon, options.icon);
    }
    const copy = button.createSpan({ cls: "time-list-life-chip-copy" });
    copy.createSpan({ cls: "time-list-life-chip-label", text: label });
    if (options.tile) {
      const mark = button.createSpan({ cls: "time-list-life-chip-mark", attr: { "aria-hidden": "true" } });
      if (active) appendInlineIcon(mark, "check");
    }
    button.addEventListener("click", onClick);
    return button;
  }

  renderLifeChoices(parent, label, value, options, onChange, empty = "") {
    const row = parent.createDiv({ cls: "time-list-life-choice-row", attr: { role: "group", "aria-label": label } });
    row.createSpan({ cls: "time-list-life-choice-label", text: label });
    const choices = row.createDiv({ cls: "time-list-life-chips" });
    const icons = {
      精力: { low: "battery-low", medium: "battery-medium", high: "battery-full" },
      心情: { low: "frown", medium: "meh", high: "smile" },
      昨晚熬夜了吗: { false: "moon", true: "moon-star" },
      今天早起了吗: { true: "sunrise", false: "sun" },
    };
    const iconOptions = icons[label] || (label.endsWith("熬夜了吗") ? icons.昨晚熬夜了吗 : label.endsWith("早起了吗") ? icons.今天早起了吗 : {});
    for (const [key, text] of options) this.renderLifeChip(choices, text, value === key, () => onChange(value === key ? empty : key), { icon: iconOptions[key] });
  }

  getLifeCheckinOptions() {
    const path = normalizeFileInput(this.settings.lifeCheckinFile);
    return path ? (this.lifeCheckinSourcePath === path ? this.fileDailyCheckins || [] : []) : normalizeDailyCheckins(this.settings.dailyCheckins);
  }

  async loadLifeCheckinOptions() {
    const path = normalizeFileInput(this.settings.lifeCheckinFile);
    let names = [];
    let error = "";
    if (path) {
      try {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!file || file.extension !== "md") throw new Error(`找不到生活打卡文件：${path}`);
        const markdown = await this.app.vault.read(file);
        names = parseLifeCheckinOptions(markdown);
      } catch (cause) { error = cause.message; }
    }
    if (path !== normalizeFileInput(this.settings.lifeCheckinFile)) return;
    this.lifeCheckinSourcePath = path;
    this.fileDailyCheckins = names;
    this.lifeCheckinFileError = error;
  }

  async saveDailyCheckins(names) {
    const previous = this.settings.dailyCheckins;
    this.settings.dailyCheckins = normalizeDailyCheckins(names);
    try {
      await this.savePluginData();
    } catch (error) {
      this.settings.dailyCheckins = previous;
      notice(`打卡项保存失败：${error.message}`);
    }
    this.render();
  }

  updateLifeCheckin(date, change) {
    const key = this.diaryDraftKey(date);
    let draft = this.lifeDrafts.get(key);
    if (!draft) {
      const base = this.getLifeRecord(date);
      draft = { ...normalizeLifeRecord(base), base, revision: 0 };
      this.lifeDrafts.set(key, draft);
    }
    change(draft);
    draft.revision += 1;
    draft.error = "";
    return this.saveLifeCheckin(date, key, draft);
  }

  async saveLifeCheckin(date, key, draft) {
    if (draft.saving) { this.render(); return draft.pending; }
    this.lifeSavedFeedback = null;
    draft.saving = true;
    draft.error = "";
    this.render();
    draft.pending = (async () => {
      try {
        let savedRevision;
        do {
          savedRevision = draft.revision;
          const next = normalizeLifeRecord(draft);
          await this.syncLifeRecordToDailyNote(date, next, draft.base);
          draft.base = next;
        } while (savedRevision !== draft.revision);
        this.lifeDrafts.delete(key);
        this.showLifeSavedFeedback(key);
      } catch (error) {
        draft.error = error.message;
      } finally {
        draft.saving = false;
        this.render();
      }
    })();
    return draft.pending;
  }

  showLifeSavedFeedback(key) {
    globalThis.clearTimeout?.(this.lifeSavedFeedbackTimer);
    const feedback = { key, until: Date.now() + 2200 };
    this.lifeSavedFeedback = feedback;
    this.lifeSavedFeedbackTimer = globalThis.setTimeout?.(() => {
      if (this.lifeSavedFeedback !== feedback) return;
      this.lifeSavedFeedback = null;
      // Update only the status so the timeout never interrupts a click or typing.
      const status = this.view?.contentEl.querySelector(".time-list-life-save-status.is-saved");
      if (!status) return;
      status.remove();
    }, 2200);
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

  async syncLifeRecordToDailyNote(date, record, baseRecord) {
    await this.mutateDailyNote(date, (content) => {
      const current = normalizeLifeRecord(parseLifeRecordBlock(content, date));
      if (baseRecord && JSON.stringify(current) !== JSON.stringify(normalizeLifeRecord(baseRecord)) && JSON.stringify(current) !== JSON.stringify(normalizeLifeRecord(record))) {
        throw new Error("文件中的生活打卡已被修改，草稿已保留，请打开日记核对。");
      }
      return replaceLifeRecordBlock(content, record, date);
    }, true);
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
    // The complete in-memory index is rebuilt from files at startup and on vault changes.
    this.calendarLoadedDates.add(date);
    return false;
  }

  getCalendarTasksForDate(date) {
    return this.calendarNoteCache.get(date) || [];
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
    if (!titles.length) { notice("先写任务名称，一行一个。"); return; }
    const date = todayKey();
    try {
      const tasks = titles.map((title) => normalizeTask({ title, date }));
      const count = await this.addTaskRecordsToFile(date, tasks);
      notice(count ? `已创建 ${count} 个任务并写入日记` : "今天已经有同名任务了。");
    } catch (error) {
      notice(`创建失败，任务尚未保存：${error.message}`);
    }
  }

  async runTaskAction(taskId, update, successMessage = "", remove = false) {
    try {
      await this.updateTaskInFile(taskId, update, remove);
      if (successMessage) notice(successMessage);
      return true;
    } catch (error) {
      notice(`操作未保存：${error.message}`);
      return false;
    }
  }

  async appendManualTime(taskId, payload = {}) {
    const minutes = clampMinutes(payload.minutes);
    if (minutes <= 0) { notice("追加时长需要大于 0 分钟。"); return; }
    return this.runTaskAction(taskId, (task) => {
      task.manualEntries.push({ id: createId(), minutes, recordedAt: new Date().toISOString(), note: String(payload.note || "").trim() });
      if (task.status === "completed") task.actualMinutes = getTaskRecordedMinutes(task);
    }, `已追加 ${formatMinutes(minutes)}`);
  }

  async finishTask(taskId, payload = {}) {
    return this.runTaskAction(taskId, (task, runtime) => {
      if (runtime.activePomodoro?.taskId === task.id) {
        appendActiveSession(task, runtime.activePomodoro);
        runtime.activePomodoro = null;
      }
      const minutes = getTaskRecordedMinutes(task);
      if (minutes <= 0) throw new Error("先追加一些时长，再结束任务。");
      task.status = "completed";
      task.actualMinutes = minutes;
      task.completedAt = new Date().toISOString();
      task.abandonedAt = "";
      task.summary = String(payload.summary || "").trim();
    }, "任务已结束并保存到日记。");
  }

  async reopenTask(taskId) {
    return this.runTaskAction(taskId, (task) => {
      task.status = "pending";
      task.actualMinutes = 0;
      task.completedAt = "";
      task.abandonedAt = "";
      task.summary = "";
    });
  }

  async abandonTask(taskId) {
    return this.runTaskAction(taskId, (task, runtime) => {
      if (runtime.activePomodoro?.taskId === task.id) runtime.activePomodoro = null;
      task.status = "abandoned";
      task.actualMinutes = 0;
      task.completedAt = "";
      task.abandonedAt = new Date().toISOString();
    });
  }

  async deleteTask(taskId) {
    return this.runTaskAction(taskId, () => {}, "已从日记删除任务。", true);
  }

  async startPomodoro(taskId) {
    if (this.state.activePomodoro) { notice("已经有一个进行中的番茄。"); return false; }
    return this.runTaskAction(taskId, (task, runtime) => {
      if (task.status !== "pending") throw new Error("文件中的任务已结束，请刷新列表。");
      if (runtime.activePomodoro) throw new Error("日记中已有进行中的番茄，请刷新列表。");
      runtime.activePomodoro = { id: createId(), taskId: task.id, startedAt: Date.now(), pausedAt: null, pausedMs: 0, isPaused: false };
    });
  }

  async updateActiveSession(update) {
    const active = this.state.activePomodoro;
    if (!active) return false;
    try {
      await this.mutateDailyNote(active.date, (content) => {
        const runtime = parseDailyRuntime(content);
        if (runtime.activePomodoro?.id !== active.id) throw new Error("文件中的计时状态已改变，请刷新后操作。");
        return update(content, runtime, active.date);
      });
      return true;
    } catch (error) {
      notice(`计时操作未保存：${error.message}`);
      return false;
    }
  }

  async pausePomodoro() {
    return this.updateActiveSession((content, runtime) => {
      const active = runtime.activePomodoro;
      if (!active.isPaused) { active.isPaused = true; active.pausedAt = Date.now(); }
      return replaceDailyRuntime(content, runtime);
    });
  }

  async resumePomodoro() {
    return this.updateActiveSession((content, runtime) => {
      const active = runtime.activePomodoro;
      if (active.isPaused) {
        active.pausedMs += Date.now() - (active.pausedAt || Date.now());
        active.pausedAt = null;
        active.isPaused = false;
      }
      return replaceDailyRuntime(content, runtime);
    });
  }

  async stopPomodoro(shouldSave) {
    const saved = await this.updateActiveSession((content, runtime, date) => {
      let next = content;
      if (shouldSave) {
        const tasks = parseDailyNoteTasks(content, date);
        const task = tasks.find((item) => item.id === runtime.activePomodoro.taskId);
        if (!task) throw new Error("任务已从文件删除，无法追加番茄记录。");
        appendActiveSession(task, runtime.activePomodoro);
        if (task.status === "completed") task.actualMinutes = getTaskRecordedMinutes(task);
        next = replaceDailyNoteTaskBlock(content, tasks, [], date);
      }
      runtime.activePomodoro = null;
      return replaceDailyRuntime(next, runtime);
    });
    if (saved && shouldSave) notice("番茄记录已保存到日记。");
    return saved;
  }

  async refreshToday(silent = false) {
    try {
      await this.queueFileOperation(() => this.reloadFileState());
      for (const [key, draft] of this.diaryDrafts || []) {
        if (!draft.dirty && !draft.saving && !draft.loading) this.diaryDrafts.delete(key);
      }
      this.render();
      if (!silent) notice("已从笔记文件刷新全部记录。");
    } catch (error) {
      this.render();
      notice(`读取笔记失败：${error.message}`);
    }
  }

  async importHabitTasks(options = {}) {
    const silent = typeof options === "boolean" ? options : Boolean(options.silent);
    const includeDismissed = typeof options === "boolean" ? false : Boolean(options.includeDismissed);
    try {
      const habitPath = normalizeFileInput(this.settings.habitFile);
      if (!habitPath) return 0;
      const file = this.app.vault.getAbstractFileByPath(habitPath);
      if (!file) throw new Error("没有找到习惯文件。");
      const titles = parseHabitTitles(await this.app.vault.read(file));
      const date = todayKey();
      const tasks = titles.map((title) => normalizeTask({ title, date, source: "habit", sourceFile: habitPath }));
      const count = await this.addTaskRecordsToFile(date, tasks, includeDismissed);
      if (!silent) notice(count ? `已导入 ${count} 个习惯任务并写入日记` : "没有需要导入的习惯任务。");
      return count;
    } catch (error) {
      notice(`习惯任务导入失败：${error.message}`);
      return 0;
    }
  }

  async addTaskRecordsToFile(date, additions, includeDismissed = true) {
    let count = 0;
    await this.mutateDailyNote(date, (content) => {
      const tasks = parseDailyNoteTasks(content, date);
      const existing = new Set(tasks.map((task) => normalizeTitleKey(task.title)));
      const runtime = parseDailyRuntime(content);
      const added = additions.filter((task) => {
        const key = normalizeTitleKey(task.title);
        if (existing.has(key) || (!includeDismissed && runtime.dismissedHabitTasks.includes(key))) return false;
        existing.add(key);
        return true;
      });
      count = added.length;
      runtime.dismissedHabitTasks = runtime.dismissedHabitTasks.filter((key) => !added.some((task) => normalizeTitleKey(task.title) === key));
      return replaceDailyRuntime(replaceDailyNoteTaskBlock(content, [...tasks, ...added], [], date), runtime);
    }, true);
    return count;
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
  const lines = maskNonTaskLines(unwrapTaskCalloutLines(markdown));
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
    const metadata = parseTaskMetadata(lines[index]);
    const exactDetails = Array.isArray(metadata?.detailDisplay)
      && JSON.stringify(metadata.detailDisplay) === JSON.stringify(lines.slice(index + 1, nextIndex));
    // Exact timestamps/IDs live in the file; visible edits or deletion override old metadata.
    if (exactDetails) {
      record.pomodoros = normalizePomodoros(metadata.pomodoros);
      record.manualEntries = normalizeManualEntries(metadata.manualEntries);
    } else if (Array.isArray(metadata?.detailDisplay) || nextIndex > index + 1) {
      record.pomodoros = normalizePomodoros(detailPomodoros);
      record.manualEntries = normalizeManualEntries(detailManualEntries);
    }
    if (!exactDetails) {
      record.pomodoros.forEach((item, i) => { item.id = buildStableTaskUid(record.date, `${record.uid}:pomodoro:${i}:${item.minutes}:${item.endedAt}`); });
      record.manualEntries.forEach((item, i) => { item.id = buildStableTaskUid(record.date, `${record.uid}:manual:${i}:${item.minutes}:${item.recordedAt}:${item.note}`); });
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
  if (!isTimeListTaskLine(line)) {
    return null;
  }
  const metadata = parseTaskMetadata(line);
  const title = cleanTaskText(stripTaskMetadata(line));
  if (!title) {
    return null;
  }

  const normalizedDate = date || metadata?.date || todayKey();
  const stableUid = metadata?.uid || buildStableTaskUid(normalizedDate, title);
  const visible = stripTaskMetadata(line);
  const visiblePomodoroMinutes = parseVisiblePomodoroMinutes(visible);
  const visibleManualMinutes = parseVisibleManualMinutes(visible);
  const visiblePomodoros = Array.isArray(metadata?.detailDisplay) ? [] : normalizePomodoros(metadata?.pomodoros);
  const visibleManualEntries = Array.isArray(metadata?.detailDisplay) ? [] : normalizeManualEntries(metadata?.manualEntries);
  const fallbackTimestamp = new Date(`${normalizedDate}T12:00:00`).toISOString();
  const visibleSummary = parseVisibleSummary(visible);
  const summary = metadata?.summary && visibleSummary === String(metadata.summary).replace(/\s+/g, " ").trim()
    ? String(metadata.summary) : visibleSummary;

  return normalizeTask({
    id: stableUid,
    uid: stableUid,
    title,
    date: normalizedDate,
    status: inferStatusFromLine(visible),
    source: metadata?.source || "",
    sourceFile: metadata?.sourceFile || "",
    createdAt: metadata?.createdAt || fallbackTimestamp,
    completedAt: metadata?.completedAt || "",
    abandonedAt: metadata?.abandonedAt || "",
    actualMinutes: parseVisibleActualMinutes(visible),
    summary: String(summary || "").trim(),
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

  const visible = parts.join(" ").trim();
  const metadata = { ...normalizeTask(task), detailDisplay: renderTaskDetailLines(task) };
  return `${visible} <!-- time-list:${encodeNoteMetadata(metadata)} -->`;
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
      parts.push(item.note.replace(/\s+/g, " ").trim());
    }
    lines.push(`  - ✍ ${parts.join(" · ")}`);
  });
  return lines;
}

function getTaskMetadataEditorRanges(markdown) {
  const lines = String(markdown).split("\n");
  let insideTaskCallout = false;
  const taskLines = maskNonTaskLines(lines).map((line) => {
    if (isTaskCalloutHeader(line)) {
      insideTaskCallout = true;
      return "";
    }
    if (insideTaskCallout && /^>/.test(line)) return line.replace(/^>\s?/, "");
    insideTaskCallout = false;
    return line;
  });
  const eligible = maskNonTaskLines(taskLines);
  const ranges = [];
  let offset = 0;
  lines.forEach((line, index) => {
    if (isTimeListTaskLine(eligible[index])) {
      const match = /[ \t]*<!--\s*time-list:([^\r\n]*?)\s*-->[ \t]*$/.exec(line);
      if (match) {
        try {
          const metadata = parseTaskMetadata(match[0]);
          // Leave damaged records visible so they can be repaired in the file.
          if (typeof metadata?.uid === "string" && metadata.uid) {
            ranges.push({ from: offset + match.index, to: offset + match.index + match[0].length });
          }
        } catch { /* Invalid metadata must remain visible. */ }
      }
    } else if (/^<!-- time-list-runtime:/.test(eligible[index])) {
      try {
        parseDailyRuntime(line);
        if (/^<!-- time-list-runtime:[^\r\n]* -->$/.test(line)) {
          ranges.push({ from: offset, to: offset + line.length });
        }
      } catch { /* Invalid runtime data must remain visible. */ }
    }
    offset += line.length + 1;
  });
  return ranges;
}

function createTaskMetadataEditorExtension() {
  // Obsidian provides these modules on both desktop and mobile.
  const { StateField } = require("@codemirror/state");
  const { Decoration, EditorView } = require("@codemirror/view");
  const isLivePreview = (state) => Boolean(state.field(editorLivePreviewField, false));
  const build = (state) => isLivePreview(state)
    ? Decoration.set(getTaskMetadataEditorRanges(state.doc.toString())
      .map(({ from, to }) => Decoration.replace({ inclusive: false }).range(from, to)))
    : Decoration.none;
  return StateField.define({
    create: build,
    update(value, transaction) {
      return transaction.docChanged || isLivePreview(transaction.startState) !== isLivePreview(transaction.state)
        ? build(transaction.state) : value;
    },
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  });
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
    throw new Error(`任务记录中的 time-list 信息无法解析：${error.message}`);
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
  const eligible = maskNonTaskLines(lines);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!isTaskCalloutHeader(eligible[index])) {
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
  const eligible = maskNonTaskLines(lines);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!isTimeListTaskLine(eligible[index])) {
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

function maskNonTaskLines(lines) {
  let frontmatter = lines[0]?.trim() === "---";
  let fence = "";
  return lines.map((line, index) => {
    if (frontmatter) {
      if (index > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) frontmatter = false;
      return "";
    }
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = "";
      return "";
    }
    if (marker) { fence = marker; return ""; }
    return line;
  });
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

function encodeNoteMetadata(value) {
  return JSON.stringify(value).replace(/--/g, "\\u002d\\u002d").replace(/</g, "\\u003c");
}

function parseDailyRuntime(content) {
  const match = /^<!-- time-list-runtime:([^\r\n]*) -->$/m.exec(String(content || ""));
  if (!match) return { activePomodoro: null, dismissedHabitTasks: [] };
  let value;
  try { value = JSON.parse(match[1]); } catch { throw new Error("日记中的计时信息无法解析，请检查 time-list-runtime 记录。"); }
  return {
    activePomodoro: normalizeActivePomodoro(value?.activePomodoro),
    dismissedHabitTasks: Array.isArray(value?.dismissedHabitTasks)
      ? [...new Set(value.dismissedHabitTasks.map((title) => normalizeTitleKey(title)).filter(Boolean))] : [],
  };
}

function replaceDailyRuntime(content, runtime) {
  const pattern = /^<!-- time-list-runtime:[^\r\n]* -->/m;
  const line = `<!-- time-list-runtime:${encodeNoteMetadata(runtime)} -->`;
  if (pattern.test(content)) return content.replace(pattern, () => line);
  if (!runtime.activePomodoro && !runtime.dismissedHabitTasks.length) return content;
  return `${content.replace(/\s*$/, "")}\n\n${line}\n`;
}

function appendActiveSession(task, active) {
  if (task.pomodoros.some((item) => item.id === active.id)) return;
  task.pomodoros.push({
    id: active.id,
    startedAt: new Date(active.startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    minutes: Math.max(1, Math.round(getActiveElapsedMs(active) / 60000)),
  });
}

function replaceLifeRecordBlock(content, record, date) {
  const block = buildLifeRecordBlock(record, date);
  const pattern = new RegExp(`^> \\[!${escapeRegExp(LIFE_CALLOUT_TYPE)}\\] 生活打卡 · ${escapeRegExp(date)}[^\\S\\r\\n]*(?:\\r?\\n>[^\\r\\n]*)*`, "m");
  if (pattern.test(content)) return content.replace(pattern, () => block);
  return `${content.replace(/\s*$/, "")}\n\n${block}\n`;
}

function buildLegacyRecoveryNote(state) {
  const lines = [
    "# Daily Time List 旧数据恢复备份", "",
    "这是改为文件存储前的插件数据备份，不参与任务或统计。当前日记文件为准；如有仅保存在旧插件里的记录，可核对后手动恢复。", "",
  ];
  const tasks = (Array.isArray(state.tasks) ? state.tasks : []).map((task) => normalizeTask(task));
  const life = normalizeLifeRecords(state.lifeRecords);
  const dates = [...new Set([...tasks.map((task) => task.date), ...Object.keys(life)])].sort();
  for (const date of dates) {
    lines.push(`## ${date}`, "");
    const datedTasks = tasks.filter((task) => task.date === date);
    if (datedTasks.length) lines.push(replaceDailyNoteTaskBlock("", datedTasks, [], date), "");
    if (life[date]) lines.push(buildLifeRecordBlock(life[date], date), "");
  }
  const raw = JSON.stringify(state, null, 2);
  const fence = "`".repeat(Math.max(3, ...Array.from(raw.matchAll(/`+/g), (match) => match[0].length + 1)));
  lines.push("## 完整原始数据（含未结束计时与旧设置状态）", "", `${fence}json`, raw, fence, "");
  return lines.join("\n");
}

function diaryRecordBlockPattern(date) {
  return new RegExp(`^> \\[!${escapeRegExp(DIARY_CALLOUT_TYPE)}\\] 日记 · ${escapeRegExp(date)}[\\t ]*(?:\\r?\\n>[^\\r\\n]*)*`, "m");
}

function parseDiaryRecordBlock(markdown, date) {
  const block = diaryRecordBlockPattern(date).exec(String(markdown || ""))?.[0];
  if (!block) return "";
  return block.split(/\r?\n/).slice(1).map((line) => line.replace(/^> ?/, "")).join("\n");
}

function replaceDiaryRecordBlock(markdown, text, date) {
  const current = String(markdown || "");
  const block = [
    `> [!${DIARY_CALLOUT_TYPE}] 日记 · ${date}`,
    ...String(text || "").split(/\r?\n/).map((line) => `> ${line}`),
  ].join(current.includes("\r\n") ? "\r\n" : "\n");
  const pattern = diaryRecordBlockPattern(date);
  if (pattern.test(current)) return current.replace(pattern, () => block);
  const newline = current.includes("\r\n") ? "\r\n" : "\n";
  const separator = !current || current.endsWith(`${newline}${newline}`) ? "" : current.endsWith(newline) ? newline : `${newline}${newline}`;
  return `${current}${separator}${block}${newline}`;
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

function parseLifeCheckinOptions(markdown) {
  const lines = maskNonTaskLines(normalizeLineBreaks(markdown).split("\n"));
  const text = lines.join("\n").replace(/<!--[\s\S]*?-->/g, "");
  return normalizeDailyCheckins(parseHabitTitles(text.split("\n")
    .filter((line) => !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line))
    .map((line) => line.replace(/^\s*\d+[.)]\s+/, "")).join("\n")));
}

function normalizeDailyCheckins(value) {
  return [...new Set((Array.isArray(value) ? value : [])
    .filter((name) => typeof name === "string")
    .map((name) => name.replace(/[\r\n]+/g, " ").trim())
    .filter((name) => name && !["运动", "泡脚"].includes(name)))];
}

function isLifeExerciseDone(record) {
  return typeof record.exercised === "boolean" ? record.exercised : record.exercise.minutes > 0;
}

function normalizeLifeRecord(record = {}) {
  const meals = record?.meals && typeof record.meals === "object" ? record.meals : {};
  const sources = new Set(LIFE_MEAL_SOURCES.map(([value]) => value));
  const qualities = new Set(LIFE_MEAL_QUALITIES.map(([value]) => value));
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(record?.date || "").trim()) ? String(record.date).trim() : "",
    wakeTime: normalizeLifeTime(record?.wakeTime),
    sleepTime: normalizeLifeTime(record?.sleepTime),
    lateNight: typeof record?.lateNight === "boolean" ? record.lateNight : null,
    earlyRise: typeof record?.earlyRise === "boolean" ? record.earlyRise : null,
    exercised: typeof record?.exercised === "boolean" ? record.exercised : null,
    footBath: record?.footBath === true,
    checkins: normalizeDailyCheckins(record?.checkins),
    energy: ["low", "medium", "high"].includes(record?.energy) ? record.energy : "",
    mood: ["low", "medium", "high"].includes(record?.mood) ? record.mood : "",
    exercise: {
      type: String(record?.exercise?.type || "").replace(/[\r\n]+/g, " ").trim(),
      minutes: Number.isFinite(Number(record?.exercise?.minutes)) ? Math.max(0, Math.min(1440, Math.round(Number(record.exercise.minutes)))) : 0,
      note: String(record?.exercise?.note || "").replace(/[\r\n]+/g, " ").trim(),
    },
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
  return Boolean(normalized.earlyRise !== null || normalized.lateNight !== null || normalized.exercised !== null || normalized.footBath || normalized.checkins.length || normalized.wakeTime || normalized.sleepTime || normalized.energy || normalized.mood || normalized.exercise.type || normalized.exercise.minutes || normalized.exercise.note || LIFE_MEALS.some(([key]) => {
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
    if (normalized.lateNight === null) details.push(`作息：${isLateSleepTime(normalized.sleepTime) ? "熬夜" : "早睡"}`);
  }
  const sleepMinutes = getSleepMinutes(normalized.sleepTime, normalized.wakeTime);
  if (sleepMinutes > 0) {
    details.push(`睡眠：${formatCompactMinutes(sleepMinutes)}`);
  }
  if (normalized.energy) {
    details.push(`精力：${lifeLevelText(normalized.energy)}`);
  }
  if (normalized.mood) {
    details.push(`心情：${({ low: "差", medium: "普通", high: "好" })[normalized.mood]}`);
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
  if (normalized.exercise.type) lines.push(`> 运动项目：${normalized.exercise.type}`);
  if (normalized.exercise.minutes) lines.push(`> 运动时长：${normalized.exercise.minutes} 分钟`);
  if (normalized.exercise.note) lines.push(`> 运动备注：${normalized.exercise.note}`);
  if (normalized.lateNight !== null) lines.push(`> 昨晚熬夜：${normalized.lateNight ? "是" : "否"}`);
  if (normalized.earlyRise !== null) lines.push(`> 今天早起：${normalized.earlyRise ? "是" : "否"}`);
  if (normalized.exercised !== null) lines.push(`> 运动打卡：${normalized.exercised ? "已完成" : "未完成"}`);
  if (normalized.footBath) lines.push("> 泡脚：已完成");
  if (normalized.checkins.length) lines.push(`> 每日打卡：${JSON.stringify(normalized.checkins)}`);
  return lines.join("\n");
}

function parseLifeRecordBlock(markdown, expectedDate = "") {
  const datePattern = expectedDate ? escapeRegExp(expectedDate) : "(\\d{4}-\\d{2}-\\d{2})";
  const match = new RegExp(`> \\[!${escapeRegExp(LIFE_CALLOUT_TYPE)}\\] 生活打卡 · ${datePattern}((?:\\r?\\n>[^\\r\\n]*)*)`).exec(String(markdown || ""));
  if (!match) {
    return null;
  }
  const content = match[expectedDate ? 1 : 2] || "";
  const summaryContent = content.split(/\r?\n/).filter((line) => /^> (起床|昨晚入睡|作息|睡眠|精力|心情|早餐|午餐|晚餐)：/.test(line)).join("\n");
  const valueOf = (label) => new RegExp(`${label}：([^·\\r\\n]+)`).exec(summaryContent)?.[1]?.trim() || "";
  const exerciseValueOf = (label) => new RegExp(`^> ${label}：([^\\r\\n]*)`, "m").exec(content)?.[1]?.trim() || "";
  let checkins = [];
  try { checkins = JSON.parse(exerciseValueOf("每日打卡") || "[]"); } catch (_) { /* Ignore malformed custom data. */ }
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
    lateNight: ({ 是: true, 否: false })[exerciseValueOf("昨晚熬夜")] ?? null,
    earlyRise: ({ 是: true, 否: false })[exerciseValueOf("今天早起")] ?? null,
    exercised: ({ 已完成: true, 未完成: false })[exerciseValueOf("运动打卡")] ?? null,
    footBath: exerciseValueOf("泡脚") === "已完成",
    checkins,
    energy: { 低: "low", 中: "medium", 高: "high" }[valueOf("精力")] || "",
    mood: { 差: "low", 普通: "medium", 好: "high", 低: "low", 中: "medium", 高: "high" }[valueOf("心情")] || "",
    exercise: {
      type: exerciseValueOf("运动项目"),
      minutes: Number(exerciseValueOf("运动时长").replace(/\s*分钟$/, "")),
      note: exerciseValueOf("运动备注"),
    },
    meals,
  });
}

function isValidLifeDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) && toDateKey(parseDateKey(date)) === date;
}

function buildLifeChartDays(records, month, today = todayKey()) {
  const byDate = new Map(normalizeLifeRecordList(records).map((record) => [record.date, record]));
  return getDatesInMonth(month).map((date) => {
    const record = date <= today ? byDate.get(date) : null;
    return {
      date, future: date > today, hasRecord: Boolean(record),
      energy: record?.energy ? lifeLevelScore(record.energy) : null,
      mood: record?.mood ? lifeLevelScore(record.mood) : null,
    };
  });
}

function calculateLifeStreak(records, today = todayKey()) {
  const dates = new Set(normalizeLifeRecordList(records).map((record) => record.date));
  let streak = 0;
  let cursor = today;
  while (dates.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

function calculateLifeWeekRate(records, today = todayKey()) {
  const dates = new Set(normalizeLifeRecordList(records).map((record) => record.date));
  const total = 7;
  let completed = 0;
  for (let index = 0; index < total; index += 1) {
    if (dates.has(shiftDateKey(today, -index))) completed += 1;
  }
  return { completed, total, percent: total ? Math.round(completed / total * 100) : 0 };
}

function renderLifeTrendSvg(points, title, labels) {
  const width = 320, height = 136;
  const left = 36, right = 306, top = 18, bottom = 102;
  const x = (index) => left + (right - left) * index / Math.max(1, points.length - 1);
  const y = (value) => bottom - (value - 1) * (bottom - top) / 2;
  const paths = [];
  const dots = [];
  let segment = "";
  const descriptions = [];
  points.forEach((point, index) => {
    if (![1, 2, 3].includes(point.value)) {
      if (segment) paths.push(segment);
      segment = "";
      return;
    }
    const px = x(index).toFixed(2), py = y(point.value).toFixed(2);
    segment += `${segment ? " L" : "M"}${px},${py}`;
    const description = `${point.date}：${labels[point.value - 1]}`;
    descriptions.push(description);
    dots.push(`<circle cx="${px}" cy="${py}" r="3.2" fill="currentColor"><title>${escapeHtml(description)}</title></circle>`);
  });
  if (segment) paths.push(segment);
  const axes = labels.map((label, index) => `<line x1="${left}" x2="${right}" y1="${y(index + 1)}" y2="${y(index + 1)}" class="time-list-life-svg-grid"/><text x="26" y="${y(index + 1) + 4}" text-anchor="end" class="time-list-life-svg-label">${escapeHtml(label)}</text>`).join("");
  const ticks = [...new Set([0, 7, 14, 21, points.length - 1])].filter((index) => index >= 0 && index < points.length);
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`${title}每日变化。空白表示未记录。${descriptions.join('；')}`)}">
    ${axes}${ticks.map((index) => `<text x="${x(index)}" y="126" text-anchor="middle" class="time-list-life-svg-label">${Number(points[index].date.slice(8))}日</text>`).join("")}
    ${paths.map((path) => `<path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`).join("")}${dots.join("")}
  </svg>`;
}

function renderLifeDonutSvg(rows, title, unit) {
  const total = rows.reduce((sum, row) => sum + Math.max(0, Number(row.count) || 0), 0);
  if (!total) return "";
  const circumference = 2 * Math.PI * 46;
  const gap = rows.filter((row) => row.count > 0).length > 1 ? 2 : 0;
  let offset = 0;
  const arcs = rows.map((row, index) => {
    const count = Math.max(0, Number(row.count) || 0);
    const length = count / total * circumference;
    const arc = count ? `<circle cx="66" cy="66" r="46" fill="none" stroke="var(--life-series-${index % 5})" stroke-width="13" stroke-dasharray="${Math.max(0, length - gap)} ${circumference}" stroke-dashoffset="${-offset}" transform="rotate(-90 66 66)"><title>${escapeHtml(`${row.label} ${count}${unit}`)}</title></circle>` : "";
    offset += length;
    return arc;
  }).join("");
  return `<svg viewBox="0 0 132 132" role="img" aria-label="${escapeHtml(`${title}：${rows.map((row) => `${row.label}${row.count}${unit}`).join('，')}`)}">${arcs}<text x="66" y="65" text-anchor="middle" class="time-list-life-donut-total">${total}</text><text x="66" y="85" text-anchor="middle" class="time-list-life-svg-label">${escapeHtml(unit)}</text></svg>`;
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
  const checkinCounts = Object.create(null);

  visibleRecords.forEach((record) => {
    record.checkins.forEach((name) => { checkinCounts[name] = (checkinCounts[name] || 0) + 1; });
    const wake = timeToMinutes(record.wakeTime);
    if (record.earlyRise ?? (wake >= 0 && wake <= 7 * 60)) {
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
    if ((record.lateNight ?? isLateSleepTime(record.sleepTime)) && !lateSleepDates.has(sleepDate)) {
      lateSleepDates.add(sleepDate);
      lateSleepDays += 1;
    }
  });
  const trackedMeals = mealCounts.home + mealCounts.canteen + mealCounts.takeout + mealCounts.out + mealCounts.skip;
  const trackedMealQualities = mealQualityCounts.balanced + mealQualityCounts.heavy + mealQualityCounts.quick;
  return {
    recordDays: visibleRecords.length,
    exerciseDays: visibleRecords.filter(isLifeExerciseDone).length,
    exerciseTimedDays: visibleRecords.filter((record) => isLifeExerciseDone(record) && record.exercise.minutes > 0).length,
    exerciseMinutes: visibleRecords.reduce((sum, record) => sum + (isLifeExerciseDone(record) ? record.exercise.minutes : 0), 0),
    footBathDays: visibleRecords.filter((record) => record.footBath).length,
    checkinCounts,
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
    return typeof record?.lateNight === "boolean" ? shiftDateKey(recordDate, -1) : "";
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
