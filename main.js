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
  exerciseConfigFile: "",
  summaryChartMode: "ring",
};
const TIME_LIST_BLOCK_START = "<!-- time-list:start -->";
const TIME_LIST_BLOCK_END = "<!-- time-list:end -->";
const LIFE_CALLOUT_TYPE = "time-list-life";
const TASK_CALLOUT_TYPE = LIFE_CALLOUT_TYPE;
const DIARY_CALLOUT_TYPE = LIFE_CALLOUT_TYPE;
const LIFE_MEALS = [["breakfast", "早餐"], ["lunch", "午餐"], ["dinner", "晚餐"]];
const LIFE_MEAL_SOURCES = [["", "未记录"], ["home", "自己做饭"], ["canteen", "食堂"], ["takeout", "点外卖"], ["out", "外出吃"], ["skip", "未吃"]];
const LIFE_MEAL_QUALITIES = [["", "饮食感受"], ["balanced", "均衡"], ["lowVeg", "蔬菜不足"], ["lowProtein", "蛋白质不足"], ["heavy", "偏油/重口"], ["quick", "随便应付"]];
const LIFE_MEAL_SUMMARY = [["home", "自己做饭"], ["canteen", "食堂"], ["takeout", "点外卖"], ["out", "外出吃"]];
const LIFE_LEVEL_SUMMARY = [["high", "高"], ["medium", "中"], ["low", "低"]];
const LIFE_ENERGY_LEVELS = [["exhausted", "耗尽", "battery", 1], ["reduced", "偏低", "battery-low", 2], ["average", "正常", "battery-medium", 3], ["good", "较好", "battery-full", 4], ["full", "充沛", "battery-charging", 5]];
const LIFE_ENERGY_STATES = [["energized", "充沛", "battery-full"], ["normal", "平常", "battery-medium"], ["sleepy", "困倦", "moon"], ["physical", "身体疲劳", "battery-low"], ["mental", "脑力疲劳", "brain"], ["scattered", "涣散", "focus"]];
// Legacy single-choice mood remains readable and unchanged; new emotions are categorical.
const LIFE_MOOD_OPTIONS = [["high", "好"], ["calm", "平静"], ["medium", "普通"], ["anxious", "焦虑"], ["irritable", "烦躁"], ["sad", "低落"], ["low", "差"]];
const LIFE_EMOTION_OPTIONS = [["joy", "喜悦", "smile"], ["satisfaction", "满足", "heart"], ["anticipation", "期待", "sparkles"], ["anxiety", "焦虑", "heart-pulse"], ["anger", "愤怒", "angry"], ["sadness", "悲伤", "frown"], ["disappointment", "失望", "cloud-rain"], ["disgust", "厌恶", "ban"], ["loneliness", "孤独", "user"], ["boredom", "无聊", "meh"]];

const DEFAULT_STATE = {
  version: 1,
  tasks: [],
  activePomodoro: null,
  dismissedHabitTasks: {},
  lifeRecords: {},
};

const PIE_COLORS = ["#557c69", "#ac9162", "#8196a6", "#c2867d", "#9e89a8", "#9ca77a", "#d3ac7e", "#5c9398", "#b6a4a1", "#9b9fca", "#8c7469", "#83966d", "#ce8caa", "#7d82a9", "#ddb477"];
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
      .setName("运动配置文件")
      .setDesc("指定笔记库中的 Markdown 文件，在文件里维护常用运动、其他运动及各项目子选项。修改文件后自动刷新。")
      .addText((text) => {
        text.setPlaceholder("例如 Templates/运动配置.md")
          .setValue(this.plugin.settings.exerciseConfigFile || "")
          .onChange(async (value) => {
            this.plugin.settings.exerciseConfigFile = normalizeFileInput(value);
            await this.plugin.savePluginData();
            await this.plugin.loadExerciseConfig();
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
    await this.loadExerciseConfig();
    const exerciseSnapshots = new Map();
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
        if (this.exerciseUI || date === todayKey()) {
          try { exerciseSnapshots.set(date, { records: exerciseModel.readRecords(content) }); }
          catch (error) { exerciseSnapshots.set(date, { records: [], error: error.message }); }
          try { exerciseSnapshots.get(date).activity = exerciseActivity.read(content); }
          catch (error) { exerciseSnapshots.get(date).activityError = error.message; }
        }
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
      this.summaryExercise = { date: todayKey(), ...(exerciseSnapshots.get(todayKey()) || { records: [], activity: {} }) };
      exercisePanel.syncFromFiles(this, exerciseSnapshots);
    } catch (error) {
      this.state = clone(DEFAULT_STATE);
      this.calendarNoteCache = new Map();
      this.calendarLoadedDates = new Set();
      this.fileReadError = error.message;
      this.summaryExercise = null;
      exercisePanel.syncFromFiles(this, new Map(), error.message);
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
        if (this.currentTab === "life" || this.currentTab === "diary" || this.currentTab === "records") {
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
    const configPath = normalizeFileInput(this.settings.exerciseConfigFile);
    const isConfigFile = configPath && [file.path, oldPath].includes(configPath);
    if (!isFolder && !isCheckinFile && !isConfigFile && !this.isDailyNoteScopedFile(file) && !this.isDailyNoteScopedFile({ path: oldPath })) return;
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
    if (this.currentTab === "records" && this.recordsTab === "meals" && this.mealView?.context === this.mealViewContext(this.mealDate || todayKey()) && root.contains?.(this.mealView.section)) {
      this.mealView.sync();
      return;
    }
    this.mealView = null;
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
    addIconButton(tabs, "notebook-pen", "记录", () => {
      this.currentTab = "records";
      this.render();
    }, this.currentTab === "records" ? "is-active" : "");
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
    } else if (this.currentTab === "records") {
      recordsPanel.renderRecordsPanel(wrapper, this.recordsTab, (tab) => {
        this.recordsTab = tab;
        this.render();
      }, this, addIconButton);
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
    const date = todayKey();
    const chartTasks = this.getTodayTasks().filter((task) => task.status === "completed")
      .map((task) => ({ ...task, chartMinutes: Number(task.actualMinutes) || 0 }))
      .filter((task) => Number.isFinite(task.chartMinutes) && task.chartMinutes > 0)
      .sort((a, b) => b.chartMinutes - a.chartMinutes);
    const totalCompleted = chartTasks.reduce((sum, task) => sum + task.chartMinutes, 0);
    const mode = this.settings.summaryChartMode === "bars" ? "bars" : "ring";
    const controls = section.createDiv({ cls: "time-list-review-controls", attr: { role: "group", "aria-label": "学习图表样式" } });
    for (const [key, title] of [["ring", "环形图"], ["bars", "进度条"]]) {
      const button = controls.createEl("button", { cls: mode === key ? "is-active" : "", text: title, attr: { type: "button", "aria-pressed": String(mode === key) } });
      button.addEventListener("click", async () => {
        if (this.settings.summaryChartMode === key) return;
        const old = this.settings.summaryChartMode;
        this.settings.summaryChartMode = key;
        this.render();
        try { await this.savePluginData(); } catch (error) { this.settings.summaryChartMode = old; this.render(); notice(error.message); }
      });
    }
    const review = section.createDiv({ cls: "time-list-daily-review" });
    const header = review.createDiv({ cls: "time-list-review-header" });
    const dateBlock = header.createDiv();
    dateBlock.createDiv({ cls: "time-list-review-eyebrow", text: "DAILY REVIEW / 每日总结" });
    dateBlock.createEl("strong", { cls: "time-list-review-date", text: date.replaceAll("-", ".") });
    header.createSpan({ cls: "time-list-review-weekday", text: "星期" + ["日", "一", "二", "三", "四", "五", "六"][parseDateKey(date).getDay()] });
    this.renderSummaryChart(review, chartTasks, totalCompleted, mode);
    const life = this.getLifeRecord(date);
    this.renderSummaryExercise(review, life, this.summaryExercise?.date === date ? this.summaryExercise : null);
    this.renderSummaryMeals(review, life);
    // Expense recorder is not connected yet; unknown is not a false zero.
    this.renderSummaryExpense(review, null);
  }

  renderReviewHeader(parent, title, icon) {
    const head = parent.createDiv({ cls: "time-list-review-head" });
    const label = head.createDiv({ cls: "time-list-review-label" });
    appendInlineIcon(label, icon);
    label.createEl("strong", { text: title });
    return head;
  }

  renderSummaryExercise(parent, life, snapshot) {
    if (snapshot?.error) return;
    const records = snapshot?.records || [];
    const rows = records.length ? records : life.exercise.minutes > 0
      ? [{ project: life.exercise.type || "运动", minutes: life.exercise.minutes }] : [];
    const activity = snapshot?.activity || {};
    if (!rows.length && activity.steps === undefined && activity.calories === undefined) return;
    const box = parent.createDiv({ cls: "time-list-review-section time-list-review-exercise" });
    const head = this.renderReviewHeader(box, "运动", "dumbbell");
    if (rows.length) {
      const minutes = Math.round(rows.reduce((sum, record) => sum + record.minutes, 0) * 100) / 100;
      const totals = head.createDiv({ cls: "time-list-review-sport-total" });
      totals.createEl("strong", { cls: "time-list-review-total", text: formatCompactMinutes(minutes) });
      totals.createSpan({ cls: "time-list-review-muted", text: rows.length + " 次训练" });
    }
    for (const record of rows) {
      const row = box.createDiv({ cls: "time-list-review-exercise-row" });
      const copy = row.createDiv({ cls: "time-list-review-exercise-copy" });
      copy.createEl("strong", { text: record.project });
      const details = [
        ...(record.tags || []),
        ...(record.segments || []).map((part) => [part.name, part.movement, part.sets === undefined ? "" : part.sets + "组", part.weight === undefined ? "" : part.weight + "kg", part.reps === undefined ? "" : part.reps + "次"].filter(Boolean).join(" ")),
        ...(record.measurements || []).filter((item) => item.value !== undefined).map((item) => item.name + " " + item.value + (item.unit ? " " + item.unit : "")),
        ...[["steps", "步数", "步"], ["distance", "距离", "km"], ["calories", "活动热量", "kcal"]].filter(([key]) => record.metrics?.[key] !== undefined).map(([key, title, unit]) => title + " " + record.metrics[key] + " " + unit),
      ];
      if (details.length) copy.createDiv({ cls: "time-list-review-exercise-detail", text: details.join(" · ") });
      row.createSpan({ cls: "time-list-review-row-value", text: formatMinutes(record.minutes) });
    }
    const daily = [activity.steps === undefined ? "" : "全天步数 " + activity.steps + " 步", activity.calories === undefined ? "" : "全天活动热量 " + activity.calories + " kcal"].filter(Boolean);
    if (daily.length) box.createDiv({ cls: "time-list-review-exercise-detail time-list-review-activity", text: daily.join(" · ") });
  }

  renderSummaryMeals(parent, life) {
    const meals = LIFE_MEALS.filter(([key]) => life.meals[key].source);
    if (!meals.length) return;
    const box = parent.createDiv({ cls: "time-list-review-section time-list-review-meals" });
    this.renderReviewHeader(box, "饮食", "utensils");
    for (const [key, label] of meals) {
      const meal = life.meals[key];
      const row = box.createDiv({ cls: "time-list-review-meal-row" });
      row.createSpan({ cls: "time-list-review-muted", text: label });
      row.createSpan({ text: lifeMealSourceText(meal.source) });
      row.createSpan({ cls: "time-list-review-meal-quality", text: lifeMealQualityText(meal.quality) });
      row.createSpan({ cls: "time-list-review-row-value", text: meal.calories !== undefined ? meal.calories + " kcal" : "" });
    }
  }

  renderSummaryExpense(parent, total) {
    const box = parent.createDiv({ cls: "time-list-review-section time-list-review-expense" });
    const head = this.renderReviewHeader(box, "今日消费", "wallet");
    head.createEl("strong", { cls: "time-list-review-total", text: typeof total === "number" && Number.isFinite(total) && total >= 0 ? "¥" + total.toFixed(2) : "—", attr: { title: total == null ? "消费记录尚未接入" : "今日消费合计" } });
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
    this.renderLifeEntryHeader(checkin, date, draft, (value) => this.selectLifeDate(value));
    const update = (change) => this.updateLifeCheckin(date, change);
    const stateSection = checkin.createDiv({ cls: "time-list-life-state-section" });
    stateSection.createDiv({ cls: "time-list-life-subhead" }).createEl("strong", { text: "作息与状态" });
    const states = stateSection.createDiv({ cls: "time-list-life-states" });
    this.renderLifeChoices(states, "精力", record.energyLevel, LIFE_ENERGY_LEVELS, (value) => update((next) => { next.energyLevel = value; }));
    const emotions = states.createDiv({ cls: "time-list-life-choice-row", attr: { role: "group", "aria-label": "情绪" } });
    emotions.createSpan({ cls: "time-list-life-choice-label", text: "情绪" });
    const emotionChips = emotions.createDiv({ cls: "time-list-life-chips" });
    for (const [key, label] of LIFE_EMOTION_OPTIONS) {
      this.renderLifeChip(emotionChips, label, record.emotions[0] === key, () => update((next) => {
        // Old multi-choice records are kept until the user selects a new value.
        next.emotions = next.emotions.length === 1 && next.emotions[0] === key ? [] : [key];
      }), { emotionFace: key });
    }
    if (record.emotions.length > 1) emotions.createSpan({ cls: "time-list-life-chart-note", text: `旧多选记录：${LIFE_EMOTION_OPTIONS.filter(([key]) => record.emotions.includes(key)).map(([, label]) => label).join("、")}（重新选择后仅保留一项）` });
    this.renderLifeChoices(states, date === today ? "昨晚熬夜了吗" : `${Number(shiftDateKey(date, -1).slice(5, 7))}/${Number(shiftDateKey(date, -1).slice(8))} 晚熬夜了吗`, record.lateNight, [[false, "没有熬夜"], [true, "熬夜了"]], (value) => update((next) => { next.lateNight = value; }), null);
    this.renderLifeChoices(states, date === today ? "今天早起了吗" : "当天早起了吗", record.earlyRise, [[true, "早起了"], [false, "没有早起"]], (value) => update((next) => { next.earlyRise = value; }), null);
    const names = normalizeDailyCheckins([...this.getLifeCheckinOptions(), ...(date < today ? record.checkins : [])]);
    const checkinFile = normalizeFileInput(this.settings.lifeCheckinFile);
    const habitSection = checkin.createDiv({ cls: "time-list-life-habits" });
    const habitHead = habitSection.createDiv({ cls: "time-list-life-subhead" });
    habitHead.createEl("strong", { text: "每日小事" });
    const habits = habitSection.createDiv({ cls: "time-list-life-habit-grid" });
    for (const name of names) {
      this.renderLifeChip(habits, name, record.checkins.includes(name), () => update((next) => {
        next.checkins = next.checkins.includes(name) ? next.checkins.filter((item) => item !== name) : [...next.checkins, name];
      }), { tile: true, icon: "circle-dot" });
    }
    const habitActions = checkinFile ? habitHead : habitSection.createDiv({ cls: "time-list-life-habit-actions" });
    const add = habitActions.createEl("button", { cls: checkinFile ? "time-list-life-add time-list-life-edit-file" : "time-list-life-add", attr: { type: "button", "aria-label": checkinFile ? "编辑打卡文件" : "添加打卡项", title: checkinFile ? "编辑打卡文件" : "添加打卡项" } });
    appendInlineIcon(add, checkinFile ? "pencil" : "plus");
    if (!checkinFile) add.createSpan({ text: "添加打卡项" });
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

  renderLifeEntryHeader(checkin, date, draft, selectDate, kind = "打卡") {
    const today = todayKey();
    const lifeKey = this.diaryDraftKey(date);
    const head = checkin.createDiv({ cls: "time-list-life-heading" });
    const saved = !draft && this.lifeSavedFeedback?.key === lifeKey && this.lifeSavedFeedback.until > Date.now();
    if (kind !== "饮食" && (draft || saved)) {
      const status = head.createDiv({ cls: `time-list-life-save-status${draft?.error ? " is-error" : saved ? " is-saved" : ""}`, attr: { role: "status", "aria-live": "polite" } });
      appendInlineIcon(status, draft?.error ? "circle-alert" : draft?.saving ? "loader-circle" : "circle-check");
      status.createSpan({ text: draft?.error ? "未保存" : draft?.saving ? "保存中" : draft ? "待保存" : "已记录" });
    }
    const dateNav = checkin.createDiv({ cls: "time-list-life-date-nav" });
    addIconButton(dateNav, "chevron-left", `前一天${kind}`, () => selectDate(shiftDateKey(date, -1)));
    const dateInput = dateNav.createEl("input", { attr: { type: "date", "aria-label": `${kind}日期`, max: today } });
    dateInput.value = date;
    dateInput.addEventListener("change", () => {
      if (!dateInput.checkValidity() || !selectDate(dateInput.value)) dateInput.value = date;
    });
    const nextDay = addIconButton(dateNav, "chevron-right", `后一天${kind}`, () => selectDate(shiftDateKey(date, 1)));
    nextDay.disabled = date >= today;
    dateNav.createEl("button", { text: "昨天", attr: { type: "button", "aria-label": "补记昨天" } }).addEventListener("click", () => selectDate(shiftDateKey(todayKey(), -1)));
    dateNav.createEl("button", { text: "今天", attr: { type: "button", "aria-label": `回到今天${kind}` } }).addEventListener("click", () => selectDate(todayKey()));
    return head;
  }


  mealViewContext(date) {
    const active = this.state.activePomodoro;
    return JSON.stringify([todayKey(), date, this.settings.dailyFolder, this.settings.habitFile, this.fileReadError, active?.taskId, active?.startedAt]);
  }

  getPreviousMeal(date, key) {
    const older = Object.keys(this.state.lifeRecords || {}).filter((day) => day < date).sort().reverse();
    for (const day of older) {
      const meal = this.getLifeRecord(day).meals[key];
      if (meal.source && meal.source !== "skip") return meal;
    }
    return null;
  }

  renderMealRecords(parent) {
    const today = todayKey();
    const date = this.mealDate || today;
    const lifeKey = this.diaryDraftKey(date);
    const getRecord = () => this.lifeDrafts.get(lifeKey) || this.getLifeRecord(date);
    const section = parent.createDiv({ cls: "time-list-life-section time-list-meals-section" });
    const checkin = section.createDiv({ cls: "time-list-summary-card time-list-life-checkin" });
    const head = this.renderLifeEntryHeader(checkin, date, null, (value) => {
      if (!isValidLifeDate(value) || value > todayKey()) return false;
      this.mealDate = value === todayKey() ? "" : value;
      this.render();
      return true;
    }, "饮食");
    const status = head.createSpan({ cls: "time-list-meal-status", attr: { role: "status", "aria-live": "polite" } });
    const retry = head.createEl("button", { text: "重试", cls: "time-list-meal-retry", attr: { type: "button", "aria-label": "重试保存饮食" } });
    retry.addEventListener("click", () => {
      const draft = this.lifeDrafts.get(lifeKey);
      return draft?.error ? this.saveLifeCheckin(date, lifeKey, draft) : undefined;
    });
    const meals = checkin.createDiv({ cls: "time-list-life-meals" });
    const controls = [];
    const update = async (change) => {
      const pending = this.updateLifeCheckin(date, change);
      sync();
      try { await pending; } finally { sync(); }
    };
    for (const [key, label] of LIFE_MEALS) {
      const row = meals.createDiv({ cls: "time-list-life-meal time-list-meal-fixed", attr: { role: "group", "aria-label": label } });
      const heading = row.createDiv({ cls: "time-list-meal-heading" });
      heading.createEl("strong", { text: label });
      const repeat = heading.createEl("button", { cls: "time-list-meal-repeat", text: "同上次", attr: { type: "button", "aria-label": label + "同上次" } });
      repeat.addEventListener("click", () => {
        const previous = this.getPreviousMeal(date, key);
        if (previous) return update((next) => { next.meals[key] = { ...previous }; });
      });
      const group = (name, options, field, onChange) => {
        const line = row.createDiv({ cls: "time-list-meal-choice-line", attr: { role: "group", "aria-label": name } });
        const buttons = line.createDiv({ cls: "time-list-life-chips" });
        return options.filter(([value]) => value).map(([value, title]) => {
          const active = getRecord().meals[key][field] === value;
          const button = this.renderLifeChip(buttons, title, active, () => onChange(value));
          return [value, button];
        });
      };
      const sourceButtons = group(label + "来源", LIFE_MEAL_SOURCES, "source", (value) => update((next) => {
        const meal = next.meals[key];
        meal.source = meal.source === value ? "" : value;
        if (!meal.source || meal.source === "skip") { meal.quality = ""; delete meal.calories; delete meal.food; }
      }));
      const qualityButtons = group(label + "感受", LIFE_MEAL_QUALITIES, "quality", (value) => {
        const meal = getRecord().meals[key];
        if (!meal.source || meal.source === "skip") return;
        return update((next) => { next.meals[key].quality = next.meals[key].quality === value ? "" : value; });
      });
      const optional = row.createDiv({ cls: "time-list-meal-optional" });
      const food = optional.createEl("input", { attr: { type: "text", placeholder: "吃了什么（选填）", "aria-label": label + "内容" } });
      const energy = optional.createDiv({ cls: "time-list-meal-calorie-field" });
      const kcal = energy.createEl("input", { attr: { type: "number", min: "0", step: "any", inputmode: "decimal", placeholder: "—", "aria-label": label + "热量" } });
      energy.createSpan({ text: "kcal" });
      food.addEventListener("change", () => {
        const value = normalizeMealFood(food.value);
        if (!getRecord().meals[key].source || getRecord().meals[key].source === "skip") return;
        return update((next) => { if (value) next.meals[key].food = value; else delete next.meals[key].food; });
      });
      kcal.addEventListener("change", () => {
        const value = normalizeMealCalories(kcal.value);
        const meal = getRecord().meals[key];
        if (!meal.source || meal.source === "skip") return;
        if (String(kcal.value).trim() && value === undefined) { kcal.value = meal.calories ?? ""; notice("热量需为非负数字"); return; }
        return update((next) => { if (value === undefined) delete next.meals[key].calories; else next.meals[key].calories = value; });
      });
      controls.push({ key, repeat, sourceButtons, qualityButtons, food, kcal });
    }

    const health = checkin.createDiv({ cls: "time-list-meal-health" });
    const water = health.createDiv({ cls: "time-list-meal-health-card", attr: { role: "group", "aria-label": "喝水" } });
    const waterHead = water.createDiv({ cls: "time-list-meal-heading" });
    waterHead.createEl("strong", { text: "喝水" });
    const waterTotal = waterHead.createSpan({ cls: "time-list-meal-health-total" });
    const waterActions = water.createDiv({ cls: "time-list-meal-health-actions" });
    for (const ml of [200, 250, 500]) {
      waterActions.createEl("button", { cls: "time-list-meal-health-button", text: "+" + ml + " mL", attr: { type: "button", "aria-label": "喝水 " + ml + " mL" } }).addEventListener("click", () => update((next) => {
        next.waterEntries.push({ ml, time: dailyEntryTime(date) });
      }));
    }
    const undoWater = waterActions.createEl("button", { cls: "time-list-meal-health-undo", attr: { type: "button", "aria-label": "撤销上次喝水", title: "撤销上次喝水" } });
    appendInlineIcon(undoWater, "undo-2");
    undoWater.addEventListener("click", () => { if (getRecord().waterEntries.length) return update((next) => { next.waterEntries.pop(); }); });
    const bowel = health.createDiv({ cls: "time-list-meal-health-card", attr: { role: "group", "aria-label": "排便" } });
    const bowelHead = bowel.createDiv({ cls: "time-list-meal-heading" });
    bowelHead.createEl("strong", { text: "排便" });
    const bowelTotal = bowelHead.createSpan({ cls: "time-list-meal-health-total" });
    const bowelActions = bowel.createDiv({ cls: "time-list-meal-health-actions" });
    bowelActions.createEl("button", { cls: "time-list-meal-health-button", text: "记录一次", attr: { type: "button", "aria-label": "记录一次排便" } }).addEventListener("click", () => update((next) => { next.bowelTimes.push(dailyEntryTime(date)); }));
    const undoBowel = bowelActions.createEl("button", { cls: "time-list-meal-health-undo", attr: { type: "button", "aria-label": "撤销上次排便", title: "撤销上次排便" } });
    appendInlineIcon(undoBowel, "undo-2");
    undoBowel.addEventListener("click", () => { if (getRecord().bowelTimes.length) return update((next) => { next.bowelTimes.pop(); }); });

    const sync = () => {
      const record = getRecord();
      const draft = this.lifeDrafts.get(lifeKey);
      waterTotal.setText(record.waterEntries.reduce((sum, item) => sum + item.ml, 0) + " mL");
      bowelTotal.setText(record.bowelTimes.length + " 次");
      undoWater.disabled = !record.waterEntries.length;
      undoBowel.disabled = !record.bowelTimes.length;
      const saved = !draft && this.lifeSavedFeedback?.key === lifeKey;
      status.setText(draft?.error ? "未保存" : draft?.saving ? "保存中" : draft ? "待保存" : saved ? "已记录" : "");
      status.setAttribute?.("title", draft?.error || "");
      retry.disabled = !draft?.error;
      retry.style?.setProperty("visibility", draft?.error ? "visible" : "hidden");
      for (const item of controls) {
        const meal = record.meals[item.key];
        const enabled = Boolean(meal.source && meal.source !== "skip");
        for (const [values, selected, enabledGroup] of [[item.sourceButtons, meal.source, true], [item.qualityButtons, meal.quality, enabled]]) {
          for (const [value, button] of values) {
            const active = value === selected;
            button.classList?.toggle("is-active", active);
            button.setAttribute?.("aria-pressed", String(active));
            button.disabled = !enabledGroup;
          }
        }
        const previous = this.getPreviousMeal(date, item.key);
        item.repeat.disabled = !previous;
        item.repeat.setAttribute?.("title", previous ? [lifeMealSourceText(previous.source), lifeMealQualityText(previous.quality), previous.food, previous.calories === undefined ? "" : previous.calories + " kcal"].filter(Boolean).join(" · ") : "暂无可沿用的历史记录");
        item.food.disabled = item.kcal.disabled = !enabled;
        // Never overwrite a field while the user is typing. The native change event saves it on blur.
        if (item.food.ownerDocument?.activeElement !== item.food) item.food.value = meal.food || "";
        if (item.kcal.ownerDocument?.activeElement !== item.kcal) item.kcal.value = meal.calories ?? "";
      }
    };
    this.mealView = { section, context: this.mealViewContext(date), sync };
    sync();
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
    const quickStats = parent.createDiv({ cls: "time-list-life-overview-stats" });
    this.renderLifeTrend(quickStats, days, "energy", "精力趋势", LIFE_ENERGY_LEVELS.map(([, label]) => label));
    const panel = parent.createDiv({ cls: "time-list-life-chart-panel time-list-life-chart-panel--checkins", attr: { role: "group", "aria-label": "打卡图表" } });
    const calendar = panel.createDiv({ cls: "time-list-life-calendar-chart" });
    const head = calendar.createDiv({ cls: "time-list-life-subhead" });
    head.createEl("strong", { text: "打卡日历" });
    head.createSpan({ cls: "time-list-life-chart-note time-list-life-calendar-streak", text: `连续打卡 ${streak} 天` });
    const grid = calendar.createDiv({ cls: "time-list-life-calendar-grid", attr: { role: "group", "aria-label": "点击日期查看或补记" } });
    for (const weekday of WEEKDAY_SHORT) grid.createSpan({ cls: "time-list-life-weekday", text: weekday, attr: { "aria-hidden": "true" } });
    const offset = (parseDateKey(days[0].date).getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) grid.createSpan({ attr: { "aria-hidden": "true" } });
    for (const day of days) {
      const selectedEmotion = LIFE_EMOTION_OPTIONS.find(([key]) => key === day.emotions[0]);
      const legacyLabel = lifeMoodText(day.legacyMood);
      const legacyIcon = { high: "joy", calm: "satisfaction", medium: "neutral", anxious: "anxiety", irritable: "anger", sad: "sadness", low: "disappointment" }[day.legacyMood];
      const icon = selectedEmotion?.[0] || legacyIcon;
      const label = `${day.date}，${day.future ? "尚未到来" : day.hasRecord ? "有记录，点击查看" : "未记录，点击补记"}`;
      const emotionLabels = LIFE_EMOTION_OPTIONS.filter(([key]) => day.emotions.includes(key)).map(([, name]) => name);
      const title = emotionLabels.length ? `${label}，情绪：${emotionLabels.join("、")}` : legacyLabel ? `${label}，旧心情：${legacyLabel}` : label;
      const button = grid.createEl("button", { cls: `time-list-life-calendar-day${day.hasRecord ? " has-record" : ""}${icon ? " has-emotion" : ""}${day.date === selectedDate ? " is-selected" : ""}`, attr: { type: "button", "aria-label": label, "aria-pressed": String(day.date === selectedDate), "aria-current": day.date === today ? "date" : "false", title } });
      const badge = button.createSpan({ cls: "time-list-life-calendar-badge", attr: { "aria-hidden": "true" } });
      if (icon) {
        const symbol = badge.createSpan({ cls: "time-list-life-calendar-emotion", attr: { "data-emotion": selectedEmotion?.[0] || day.legacyMood } });
        appendEmotionAnimal(symbol, icon);
      } else {
        badge.createSpan({ cls: "time-list-life-calendar-dot" });
      }
      button.createSpan({ cls: "time-list-life-calendar-number", text: String(Number(day.date.slice(8))) });
      button.disabled = day.future;
      button.addEventListener("click", () => this.selectLifeDate(day.date, true));
    }
    calendar.createDiv({ cls: "time-list-life-chart-note", text: "表情为当天情绪，● 为其他打卡 · 点击日期补记" });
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
  }

  // Kept for a future overview redesign; these summaries are not currently displayed.
  renderHiddenLifeEmotionSummary(parent, summary) {
    this.renderLifeCategoryCounts(parent, "情绪出现天数", LIFE_EMOTION_OPTIONS, summary.emotionCounts, summary.emotionDays, summary.legacyMoodDays ? "旧版心情记录保留，不折算为新情绪。" : "");
  }

  renderHiddenLifeMealSummary(parent, summary) {
    this.renderLifeDonut(parent, "就餐方式", LIFE_MEAL_SOURCES.filter(([key]) => key).map(([key, label]) => ({ label, count: summary.mealCounts[key] })), "餐");
    this.renderLifeDonut(parent, "饮食感受", LIFE_MEAL_QUALITIES.filter(([key]) => key).map(([key, label]) => ({ label, count: summary.mealQualityCounts[key] })), "次");
  }

  renderLifeCategoryCounts(parent, title, options, counts, recordedDays, legacyNote = "") {
    const chart = parent.createDiv({ cls: "time-list-life-bar-chart" });
    chart.createEl("strong", { text: title });
    chart.createDiv({ cls: "time-list-life-chart-note", text: `已记录 ${recordedDays} 天` });
    const maximum = Math.max(1, ...Object.values(counts));
    for (const [key, label] of options) {
      const count = counts[key] || 0;
      const row = chart.createDiv({ cls: "time-list-life-chart-bar-row" });
      row.createSpan({ cls: "time-list-life-chart-bar-label", text: label });
      const track = row.createDiv({ cls: "time-list-life-chart-bar-track", attr: { role: "img", "aria-label": `${label} ${count} 天` } });
      track.createDiv({ cls: "time-list-life-chart-bar-fill", attr: { style: `width:${count / maximum * 100}%` } });
      row.createSpan({ text: `${count} 天` });
    }
    if (legacyNote) chart.createDiv({ cls: "time-list-life-chart-note", text: legacyNote });
  }

  renderLifeTrend(parent, days, key, title, labels) {
    const chart = parent.createDiv({ cls: `time-list-life-trend time-list-life-trend--${key}` });
    chart.createEl("strong", { text: title });
    const points = days.map((day) => ({ date: day.date, value: day[key], label: key === "energy" ? day.energyLabel : "" }));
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
    if (options.icon || options.emotionFace) {
      const icon = button.createSpan({ cls: "time-list-life-chip-icon", attr: { "aria-hidden": "true" } });
      if (options.emotionFace) appendEmotionAnimal(icon, options.emotionFace);
      else appendInlineIcon(icon, options.icon);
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
      精力: Object.fromEntries(LIFE_ENERGY_LEVELS.map(([key, , icon]) => [key, icon])),

      心情: { low: "frown", medium: "meh", high: "smile", calm: "cloud-sun", anxious: "heart-pulse", irritable: "angry", sad: "cloud-rain" },
      昨晚熬夜了吗: { false: "moon", true: "moon-star" },
      今天早起了吗: { true: "sunrise", false: "sun" },
    };
    const iconOptions = icons[label] || (label.endsWith("熬夜了吗") ? icons.昨晚熬夜了吗 : label.endsWith("早起了吗") ? icons.今天早起了吗 : {});
    for (const [key, text] of options) this.renderLifeChip(choices, text, value === key, () => onChange(value === key ? empty : key), { icon: iconOptions[key] });
    return row;
  }

  getLifeCheckinOptions() {
    const path = normalizeFileInput(this.settings.lifeCheckinFile);
    return path ? (this.lifeCheckinSourcePath === path ? this.fileDailyCheckins || [] : []) : normalizeDailyCheckins(this.settings.dailyCheckins);
  }

  async loadExerciseConfig() {
    const path = normalizeFileInput(this.settings.exerciseConfigFile);
    if (!path) { this.exerciseConfig = null; this.exerciseConfigError = ""; return; }
    try {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!file || file.extension !== "md") throw new Error(`找不到运动配置文件：${path}`);
      const config = exerciseConfig.parse(await this.app.vault.read(file));
      if (path !== normalizeFileInput(this.settings.exerciseConfigFile)) return;
      this.exerciseConfig = config;
      this.exerciseConfigError = "";
    } catch (error) {
      if (path !== normalizeFileInput(this.settings.exerciseConfigFile)) return;
      this.exerciseConfig = null;
      this.exerciseConfigError = error.message;
    }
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
      if (this.currentTab === "records" && this.recordsTab === "meals" && this.mealView) this.mealView.sync();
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


  renderSummaryChart(parent, chartTasks, totalCompleted, mode = "ring") {
    const card = parent.createDiv({ cls: "time-list-review-section time-list-review-study" });
    const head = this.renderReviewHeader(card, "学习", "book-open");
    if (mode === "bars") head.createEl("strong", { cls: "time-list-review-total", text: formatCompactMinutes(totalCompleted) });
    if (!chartTasks.length) {
      card.createDiv({ cls: "time-list-review-empty", text: "暂无完成时长" });
      return;
    }
    const shell = card.createDiv({ cls: mode === "ring" ? "time-list-review-ring-layout" : "time-list-review-bars-layout" });
    if (mode === "ring") {
      const chart = shell.createDiv({ cls: "time-list-review-ring" });
      chart.innerHTML = renderPieSvg(chartTasks, totalCompleted);
    }
    const list = shell.createDiv({ cls: mode === "ring" ? "time-list-review-legend" : "time-list-review-bars" });
    chartTasks.forEach((task, index) => {
      const color = PIE_COLORS[index % PIE_COLORS.length];
      const row = list.createDiv({ cls: "time-list-review-task" });
      const label = row.createDiv({ cls: "time-list-review-task-label" });
      label.createEl("i", { cls: "time-list-review-dot", attr: { style: "background:" + color } });
      label.createSpan({ cls: "time-list-review-task-name", text: task.title });
      label.createSpan({ cls: "time-list-review-row-value", text: formatCompactMinutes(task.chartMinutes) });
      if (mode === "bars") row.createDiv({ cls: "time-list-review-track" }).createDiv({
        cls: "time-list-review-fill",
        attr: { style: "width:" + (task.chartMinutes / totalCompleted * 100) + "%;background:" + color, title: formatPercent(task.chartMinutes, totalCompleted) },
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
  const managedRows = [];
  const taskLines = maskNonTaskLines(lines).map((line, index) => {
    if (isTaskCalloutHeader(line)) {
      insideTaskCallout = true;
      return "";
    }
    // A different callout starts a different region, even with no blank line.
    if (/^>\s*\[!/.test(line)) insideTaskCallout = false;
    if (insideTaskCallout && /^>/.test(line)) {
      managedRows[index] = true;
      return line.replace(/^>\s?/, "");
    }
    // Keep track through temporary blank lines inserted while editing.
    // Masked code/frontmatter lines are not real blank lines.
    if (lines[index].trim()) insideTaskCallout = false;
    return line;
  });
  const eligible = maskNonTaskLines(taskLines);
  const ranges = [];
  let offset = 0;
  lines.forEach((line, index) => {
    // The editor's hiding rule must not depend on whether the visible task
    // is complete: Enter, deletion and insertion can temporarily split it.
    if (eligible[index] && (managedRows[index] || isTimeListTaskLine(eligible[index]))) {
      for (const match of line.matchAll(/[ \t]*<!--\s*time-list:([^\r\n]*?)\s*-->/g)) {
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
  return [...ranges, ...exerciseModel.metadataRanges(String(markdown)), ...exerciseActivity.metadataRanges(String(markdown))].sort((a, b) => a.from - b.from);
}

function createTaskMetadataEditorExtension() {
  // Obsidian provides these modules on both desktop and mobile.
  const { StateField } = require("@codemirror/state");
  const { Decoration, EditorView } = require("@codemirror/view");
  const isLivePreview = (state) => Boolean(state.field(editorLivePreviewField, false));
  const build = (state) => isLivePreview(state)
    ? Decoration.set(getTaskMetadataEditorRanges(state.doc.toString())
      .map(({ from, to, block }) => Decoration.replace({ inclusive: false, block: Boolean(block) }).range(from, to)))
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
    energyState: LIFE_ENERGY_STATES.some(([key]) => key === record?.energyState) ? record.energyState : "",
    energyLevel: LIFE_ENERGY_LEVELS.some(([key]) => key === record?.energyLevel) ? record.energyLevel : "",
    mood: LIFE_MOOD_OPTIONS.some(([key]) => key === record?.mood) ? record.mood : "",
    emotions: normalizeLifeEmotions(record?.emotions),
    waterEntries: normalizeWaterEntries(record?.waterEntries),
    bowelTimes: normalizeBowelTimes(record?.bowelTimes),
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
        ...(sources.has(meal.source) && meal.source && meal.source !== "skip" && normalizeMealCalories(meal.calories) !== undefined ? { calories: normalizeMealCalories(meal.calories) } : {}),
        ...(sources.has(meal.source) && meal.source && meal.source !== "skip" && normalizeMealFood(meal.food) ? { food: normalizeMealFood(meal.food) } : {}),
      }];
    })),
  };
}

function normalizeEntryTime(value) { return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : ""; }
function dailyEntryTime(date) {
  if (date !== todayKey()) return "";
  const now = new Date();
  return String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
}
function normalizeWaterEntries(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && Number.isSafeInteger(item.ml) && item.ml > 0)
    .map((item) => ({ ml: item.ml, time: normalizeEntryTime(item.time) }));
}
function normalizeBowelTimes(value) {
  return (Array.isArray(value) ? value : []).filter((item) => typeof item === "string" && (item === "" || normalizeEntryTime(item))).map(normalizeEntryTime);
}
function normalizeMealFood(value) { return typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim() : ""; }

function normalizeMealCalories(value) {
  if (value === null || value === undefined || String(value).trim() === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : undefined;
}

function normalizeLifeEmotions(value) {
  const selected = new Set(Array.isArray(value) ? value : []);
  return LIFE_EMOTION_OPTIONS.map(([key]) => key).filter((key) => selected.has(key));
}

function normalizeLifeTime(value) {
  const text = String(value || "").trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : "";
}

function hasLifeRecord(record) {
  const normalized = normalizeLifeRecord(record);
  return Boolean(normalized.earlyRise !== null || normalized.lateNight !== null || normalized.exercised !== null || normalized.footBath || normalized.checkins.length || normalized.wakeTime || normalized.sleepTime || normalized.energy || normalized.energyState || normalized.energyLevel || normalized.mood || normalized.emotions.length || normalized.waterEntries.length || normalized.bowelTimes.length || normalized.exercise.type || normalized.exercise.minutes || normalized.exercise.note || LIFE_MEALS.some(([key]) => {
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
    details.push(`心情：${lifeMoodText(normalized.mood)}`);
  }
  if (details.length > 0) {
    lines.push(`> ${details.join(" · ")}`);
  }
  if (normalized.energyLevel) lines.push(`> 精力等级：${LIFE_ENERGY_LEVELS.find(([key]) => key === normalized.energyLevel)[1]}`);
  if (normalized.energyState) lines.push(`> 精力状态：${LIFE_ENERGY_STATES.find(([key]) => key === normalized.energyState)[1]}`);
  if (normalized.emotions.length) lines.push(`> 情绪：${LIFE_EMOTION_OPTIONS.filter(([key]) => normalized.emotions.includes(key)).map(([, label]) => label).join("、")}`);
  LIFE_MEALS.forEach(([key, label]) => {
    const meal = normalized.meals[key];
    if (meal.source || meal.quality) {
      lines.push(`> ${label}：${lifeMealSourceText(meal.source)}${meal.quality ? `（${lifeMealQualityText(meal.quality)}）` : ""}`);
      if (meal.calories !== undefined) lines.push(`> ${label}热量：${meal.calories} kcal`);
      if (meal.food) lines.push(`> ${label}内容：${meal.food}`);
    }
  });
  if (normalized.waterEntries.length) lines.push("> 饮水记录：" + normalized.waterEntries.map((item) => item.ml + " mL" + (item.time ? "@" + item.time : "")).join("、"));
  if (normalized.bowelTimes.length) lines.push("> 排便记录：" + normalized.bowelTimes.map((time) => time || "未记时间").join("、"));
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
      quality: LIFE_MEAL_QUALITIES.find(([key, label]) => key && value.includes(label))?.[0] || "",
      calories: normalizeMealCalories(exerciseValueOf(label + "热量").replace(/\s*kcal$/i, "")),
      food: exerciseValueOf(label + "内容"),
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
    energyState: LIFE_ENERGY_STATES.find(([, label]) => label === exerciseValueOf("精力状态"))?.[0] || "",
    energyLevel: LIFE_ENERGY_LEVELS.find(([, label]) => label === exerciseValueOf("精力等级"))?.[0] || "",
    mood: LIFE_MOOD_OPTIONS.find(([, label]) => label === valueOf("心情"))?.[0] || { 低: "low", 中: "medium", 高: "high" }[valueOf("心情")] || "",
    emotions: exerciseValueOf("情绪").split(/[、，,]/).map((label) => LIFE_EMOTION_OPTIONS.find(([, text]) => text === label.trim())?.[0]).filter(Boolean),
    exercise: {
      type: exerciseValueOf("运动项目"),
      minutes: Number(exerciseValueOf("运动时长").replace(/\s*分钟$/, "")),
      note: exerciseValueOf("运动备注"),
    },
    meals,
    waterEntries: exerciseValueOf("饮水记录").split("、").map((item) => {
      const match = /^(\d+)\s*mL(?:@((?:[01]\d|2[0-3]):[0-5]\d))?$/.exec(item.trim());
      return match ? { ml: Number(match[1]), time: match[2] || "" } : null;
    }).filter(Boolean),
    bowelTimes: exerciseValueOf("排便记录").split("、").filter(Boolean).map((time) => time === "未记时间" ? "" : time),
  });
}

function isValidLifeDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) && toDateKey(parseDateKey(date)) === date;
}

function buildLifeChartDays(records, month, today = todayKey()) {
  const byDate = new Map(normalizeLifeRecordList(records).map((record) => [record.date, record]));
  return getDatesInMonth(month).map((date) => {
    const record = date <= today ? byDate.get(date) : null;
    const level = LIFE_ENERGY_LEVELS.find(([key]) => key === record?.energyLevel);
    return {
      date, future: date > today, hasRecord: Boolean(record),
      legacyEnergy: record?.energy || "",
      energy: level?.[3] ?? ({ low: 2, medium: 3, high: 4 })[record?.energy] ?? null,
      energyLabel: level?.[1] || (record?.energy ? `旧等级：${lifeLevelText(record.energy)}` : ""),
      energyState: record?.energyState || "",
      emotions: record?.emotions || [],
      legacyMood: record?.mood || "",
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
  const width = 320, height = 54;
  const left = 6, right = 314, top = 6, bottom = 48;
  const x = (index) => left + (right - left) * index / Math.max(1, points.length - 1);
  const y = (value) => bottom - (value - 1) * (bottom - top) / Math.max(1, labels.length - 1);
  const paths = [];
  const hitAreas = [];
  let segment = [];
  const descriptions = [];
  const flush = () => {
    if (!segment.length) return;
    const first = segment[0];
    if (segment.length === 1) {
      // A lone recorded day remains visible without a circular point marker.
      paths.push(`M${Math.max(left, first.x - 2).toFixed(2)},${first.y.toFixed(2)} L${Math.min(right, first.x + 2).toFixed(2)},${first.y.toFixed(2)}`);
    } else {
      let path = `M${first.x.toFixed(2)},${first.y.toFixed(2)}`;
      for (let i = 1; i < segment.length; i++) {
        const a = segment[i - 1], b = segment[i];
        if (a.y !== b.y) {
          // Short level holds and a sharp transition, without invented peaks.
          const step = b.x - a.x;
          path += ` L${(a.x + step * .18).toFixed(2)},${a.y.toFixed(2)} L${(b.x - step * .18).toFixed(2)},${b.y.toFixed(2)}`;
        }
        path += ` L${b.x.toFixed(2)},${b.y.toFixed(2)}`;
      }
      paths.push(path);
    }
    segment = [];
  };
  points.forEach((point, index) => {
    if (!Number.isInteger(point.value) || point.value < 1 || point.value > labels.length) {
      flush();
      return;
    }
    const px = x(index), py = y(point.value);
    segment.push({ x: px, y: py });
    const description = `${point.date}：${point.label || labels[point.value - 1]}`;
    descriptions.push(description);
    hitAreas.push(`<rect data-trend-point="true" x="${(px - 4).toFixed(2)}" y="${(py - 5).toFixed(2)}" width="8" height="10" fill="transparent" stroke="none"><title>${escapeHtml(description)}</title></rect>`);
  });
  flush();
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`${title}每日变化。空白表示未记录。${descriptions.join('；')}`)}">
    ${paths.map((path) => `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="miter" stroke-miterlimit="3" class="time-list-life-ecg-trace"/>`).join("")}${hitAreas.join("")}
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
  const mealQualityCounts = Object.fromEntries(LIFE_MEAL_QUALITIES.filter(([key]) => key).map(([key]) => [key, 0]));
  const mealSlotCounts = { breakfast: 0, lunch: 0, dinner: 0 };
  const energyStateDates = Object.fromEntries(LIFE_ENERGY_STATES.map(([key]) => [key, new Set()]));
  const energyStateDays = new Set();
  const legacyEnergyDays = new Set();
  const emotionDates = Object.fromEntries(LIFE_EMOTION_OPTIONS.map(([key]) => [key, new Set()]));
  const emotionDays = new Set();
  const legacyMoodDays = new Set();
  const sleepMinutes = [];
  let sleepRecordDays = 0;
  let lateSleepDays = 0;
  let adequateSleepDays = 0;
  let shortSleepDays = 0;
  let earlyWakeDays = 0;
  let fullMealRecordDays = 0;
  let skippedMealDays = 0;




  const lateSleepDates = new Set();
  const checkinCounts = Object.create(null);

  visibleRecords.forEach((record) => {
    record.checkins.forEach((name) => { checkinCounts[name] = (checkinCounts[name] || 0) + 1; });
    const wake = timeToMinutes(record.wakeTime);
    if (record.earlyRise ?? (wake >= 0 && wake <= 7 * 60)) {
      earlyWakeDays += 1;
    }
    if (record.energy) legacyEnergyDays.add(record.date);
    if (record.energyState) {
      energyStateDates[record.energyState].add(record.date);
      energyStateDays.add(record.date);
    }
    if (record.mood) legacyMoodDays.add(record.date);
    if (record.emotions.length) emotionDays.add(record.date);
    for (const key of record.emotions) emotionDates[key].add(record.date);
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
  const trackedMealQualities = Object.values(mealQualityCounts).reduce((sum, count) => sum + count, 0);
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
    energyStateCounts: Object.fromEntries(LIFE_ENERGY_STATES.map(([key]) => [key, energyStateDates[key].size])),
    energyStateDays: energyStateDays.size,
    legacyEnergyDays: legacyEnergyDays.size,
    emotionCounts: Object.fromEntries(LIFE_EMOTION_OPTIONS.map(([key]) => [key, emotionDates[key].size])),
    emotionDays: emotionDays.size,
    legacyMoodDays: legacyMoodDays.size,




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

function lifeMoodText(value) {
  return LIFE_MOOD_OPTIONS.find(([key]) => key === value)?.[1] || "";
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
  return LIFE_MEAL_QUALITIES.find(([key]) => key && key === value)?.[1] || "";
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
  const outerRadius = 57;
  const innerRadius = 43;
  let startAngle = -90;
  const slices = tasks.length === 1
    ? `<circle cx="${center}" cy="${center}" r="${(outerRadius + innerRadius) / 2}" fill="none" stroke="${PIE_COLORS[0]}" stroke-width="${outerRadius - innerRadius}" />`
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
        ${slices}
      </svg>
      <div class="time-list-pie-center">
        <strong>${escapeHtml(formatCompactMinutes(total))}</strong>
        <span>学习时长</span>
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

/* Original tiny bear faces. The same drawing is used in the picker and calendar.
 * All SVG fragments and colours below are static; no note text is interpolated. */
const LIFE_ANIMAL_FACES = {
  joy: ["#F4C982", '<path d="M8.8 14.8q2-3 4 0m6.4 0q2-3 4 0"/><path d="M11.7 19q4.3 4.6 8.6 0z" fill="#604A44"/><path d="M13.3 21.2q2.7 1.6 5.4 0" stroke="#F7DDC6"/>'],
  satisfaction: ["#BDD7B5", '<path d="M8.7 15q2.2 2 4.4 0m6 0q2.2 2 4.4 0"/><path d="M13 20q3 2.2 6 0"/>'],
  anticipation: ["#F4DDA2", '<path d="M9 11.9q2-1.5 4 0m6 0q2-1.5 4 0"/><circle cx="11" cy="15.4" r="1.8" fill="#604A44" stroke="none"/><circle cx="21" cy="15.4" r="1.8" fill="#604A44" stroke="none"/><path d="M13.7 20.1q2.3 2.4 4.6 0"/><circle cx="10.5" cy="14.9" r=".55" fill="#FFF" stroke="none"/><circle cx="20.5" cy="14.9" r=".55" fill="#FFF" stroke="none"/>'],
  anxiety: ["#D9C8EB", '<path d="M8.8 12.5l4-1.6m6.4 0 4 1.6"/><path d="M10.9 15.5v.9m10.2-.9v.9" stroke-width="2.4"/><path d="M12.6 21.1l1.7-1.5 1.8 1.1 1.8-1.1 1.7 1.5"/><path d="M25 12.2q-2.4 3 0 3.2q2.3-.2 0-3.2z" fill="#8BB4D5" stroke="none"/>'],
  anger: ["#EFAFA6", '<path d="M8.6 11.8l4.4 2.1m10.4-2.1L19 13.9" stroke-width="1.9"/><path d="M11 15.7v.7m10-.7v.7" stroke-width="2.3"/><path d="M12.3 21.4q3.7-3.6 7.4 0"/>'],
  sadness: ["#B9D5E9", '<path d="M9 12.9l4-1.7m6 0 4 1.7"/><path d="M11 15.7v.7m10-.7v.7" stroke-width="2.2"/><path d="M13 21.3q3-3 6 0"/><path d="M9.2 17.4q-2.4 3.6 0 3.9q2.4-.3 0-3.9z" fill="#629BC8" stroke="none"/>'],
  disappointment: ["#D7C4B5", '<path d="M8.8 13.2q2.1-.7 4.4 0m5.6 0q2.3-.7 4.4 0"/><path d="M8.7 16q2.3 1.5 4.6 0m5.4 0q2.3 1.5 4.6 0"/><path d="M13.4 21q2.6-1.8 5.2 0"/>'],
  disgust: ["#C8D7A5", '<path d="M8.7 13.1l4.3 1.8-3.9 1.8m14.2-3.6L19 14.9l3.9 1.8"/><path d="M14.5 18.1q1.5-1.1 3 0"/><path d="M12.5 21.4q3.8-2.9 7.1-1.1"/>'],
  loneliness: ["#D7C6E3", '<path d="M9.5 13q1.5-1 3.4 0m6.2 0q1.9-1 3.4 0"/><path d="M10 16.4h.4m9.5 0h.4" stroke-width="2.5"/><ellipse cx="16" cy="21" rx="1.5" ry=".9"/>'],
  boredom: ["#D3D4D9", '<path d="M8.5 14.4h5m5 0h5"/><path d="M11 15.7v.8m10-.8v.8" stroke-width="2.1"/><path d="M13 21h6"/>'],
  neutral: ["#DCCCB9", '<path d="M11 15.3v.8m10-.8v.8" stroke-width="2.3"/><path d="M13.5 20h5"/>'],
};

function appendEmotionAnimal(parent, key) {
  const art = LIFE_ANIMAL_FACES[key] || LIFE_ANIMAL_FACES.neutral;
  const [tone, expression] = art;
  const face = parent.createSpan({ cls: "time-list-emotion-animal", attr: { "data-face": key, "aria-hidden": "true" } });
  face.innerHTML = `<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="#604A44" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">
    <circle cx="8" cy="7" r="4.5" fill="${tone}"/><circle cx="24" cy="7" r="4.5" fill="${tone}"/>
    <ellipse cx="16" cy="17.5" rx="12.6" ry="11.4" fill="${tone}"/>
    <ellipse cx="16" cy="20.4" rx="5.6" ry="4.1" fill="#FFF8ED" stroke="none" opacity=".42"/>
    <ellipse cx="7.8" cy="19" rx="2" ry="1" fill="#F1A39C" stroke="none" opacity=".48"/><ellipse cx="24.2" cy="19" rx="2" ry="1" fill="#F1A39C" stroke="none" opacity=".48"/>
    ${expression}
  </svg>`;
  return face;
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

// BEGIN GENERATED RECORDS PANEL
const exerciseConfig = (() => {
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
      const [name, type, unit = "", scope = "本次"] = field[2].split("|").map((part) => part.trim());
      if (!name || !["计数", "数值"].includes(type) || !["本次", "按内容"].includes(scope)) throw new Error(`${section}的字段格式应为：名称 | 计数或数值 | 单位 | 本次或按内容`);
      if (preset.fields.some((item) => item.name === name && item.scope === scope)) throw new Error(`${section}的字段重复：${name}`);
      preset.fields.push({ name, type, unit, scope });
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
    const preset = config.presets[name];
    // Older configuration files may use 部位 instead of 内容. Keep the explicit list.
    if (!explicitContent.has(name) && preset.parts?.length) preset.tags = [...preset.parts];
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

return { parse, openAt };

})();

const exerciseOptions = (() => {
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
return { COMMON_PROJECTS, CUSTOM_PROJECTS, PRESETS, preset, configuredProjects, numeric, extras, validate, template, MOVEMENTS };

})();

const exerciseActivity = (() => {
"use strict";
const options = exerciseOptions;
const START = "<!-- daily-life-log:activity:start -->";
const END = "<!-- daily-life-log:activity:end -->";
function locate(markdown) {
  let offset = 0, fence = null;
  const starts = [], ends = [];
  for (const line of markdown.split(/(?<=\n)/)) {
    const text = line.trim();
    const match = /^(`{3,}|~{3,})/.exec(text);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
    } else if (!fence) {
      if (text === START) starts.push(offset);
      if (text === END) ends.push(offset + line.trimEnd().length);
    }
    offset += line.length;
  }
  if (!starts.length && !ends.length) return null;
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) throw new Error("全天活动区块重复或不完整，请先核对日记");
  return { start: starts[0], end: ends[0] };
}
function normalize(draft) {
  const result = {};
  for (const key of ["steps", "calories"]) {
    const value = options.numeric(draft?.[key], key === "steps" ? "全天步数" : "全天活动热量", key === "steps");
    if (value !== undefined) result[key] = value;
  }
  return result;
}
function read(markdown) {
  const range = locate(markdown);
  if (!range) return {};
  const result = {};
  for (const line of markdown.slice(range.start, range.end).split(/\r?\n/)) {
    if ([START, END, "> [!time-list-exercise] 当天活动数据", ">", ""].includes(line.trim())) continue;
    const match = /^> - 全天(步数|活动热量)：(.*?)\s*(步|kcal)\s*$/.exec(line);
    if (!match || (match[1] === "步数" ? match[3] !== "步" : match[3] !== "kcal")) throw new Error("全天活动正文格式无法识别，请核对日记");
    const key = match[1] === "步数" ? "steps" : "calories";
    if (Object.hasOwn(result, key)) throw new Error("全天活动指标重复，请核对日记");
    result[key] = match[2];
  }
  return normalize(result);
}
function write(markdown, draft, base) {
  const current = read(markdown);
  if (JSON.stringify(current) !== JSON.stringify(normalize(base))) throw new Error("全天活动数据已被外部修改，请刷新核对；草稿已保留");
  const next = normalize(draft);
  const range = locate(markdown);
  const lines = [START, "> [!time-list-exercise] 当天活动数据", ">"];
  if (next.steps !== undefined) lines.push(`> - 全天步数：${next.steps} 步`);
  if (next.calories !== undefined) lines.push(`> - 全天活动热量：${next.calories} kcal`);
  lines.push(END);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const block = Object.keys(next).length ? lines.join(newline) : "";
  if (range) return markdown.slice(0, range.start) + block + markdown.slice(range.end);
  return block ? markdown + (markdown.endsWith("\n") ? newline : newline + newline) + block + newline : markdown;
}
function sync(day, value = {}, error = "") {
  if (day.activitySaving) return;
  day.activity = value;
  day.activityError = error;
  if (!day.activityDirty) { day.activityDraft = { ...value }; day.activityBase = { ...value }; }
}
function render(parent, plugin, day, date) {
  const folder = plugin.settings.dailyFolder;
  const details = parent.createEl("details", { cls: "time-list-exercise-details" });
  details.open = Boolean(day.activityDirty || day.activitySaving || day.activityError);
  details.createEl("summary", { text: "全天步数 / 活动热量（手表数据，选填）" });
  details.createEl("p", { text: "独立记录当天累计值，与单次运动分开保存，不相加。" });
  const form = details.createEl("form");
  for (const [key, label] of [["steps", "全天步数（步）"], ["calories", "全天活动热量（kcal）"]]) {
    const field = form.createEl("label", { cls: "time-list-exercise-field" });
    field.createSpan({ text: label });
    const input = field.createEl("input", { attr: { type: "number", min: "0", step: key === "steps" ? "1" : "any", placeholder: "选填", "aria-label": label } });
    input.value = day.activityDraft?.[key] ?? "";
    input.disabled = Boolean(day.activitySaving);
    input.addEventListener("input", () => { (day.activityDraft ||= {})[key] = input.value; day.activityDirty = true; });
  }
  const submit = form.createEl("button", { text: day.activitySaving ? "正在保存…" : "保存全天数据", attr: { type: "submit" } });
  submit.disabled = Boolean(day.activitySaving || day.activityError);
  const reset = form.createEl("button", { text: "还原为日记数据", attr: { type: "button" } });
  reset.disabled = Boolean(day.activitySaving);
  reset.addEventListener("click", () => {
    day.activityDraft = { ...(day.activity || {}) }; day.activityBase = { ...(day.activity || {}) };
    day.activityDirty = false; day.activityMessage = ""; plugin.render();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (day.activitySaving) return;
    try {
      if (folder !== plugin.settings.dailyFolder) throw new Error("日记文件夹设置已改变，请重新打开面板");
      const next = normalize(day.activityDraft);
      const base = day.activityBase || {};
      day.activitySaving = true; day.activityMessage = "";
      plugin.render();
      await plugin.mutateDailyNote(date, (markdown) => write(markdown, next, base), true);
      day.activity = next; day.activityBase = { ...next }; day.activityDraft = { ...next }; day.activityDirty = false;
      day.activityMessage = "全天活动数据已保存";
    } catch (error) { day.activityMessage = error.message; }
    finally { day.activitySaving = false; plugin.render(); }
  });
  if (day.activityError || day.activityMessage) details.createEl("p", { text: day.activityError || day.activityMessage, attr: { role: "status" } });
}
function metadataRanges(markdown) {
  try {
    read(markdown);
    const range = locate(markdown);
    if (!range) return [];
    return [{ from: range.start, to: range.start + START.length }, { from: range.end - END.length, to: range.end }];
  } catch { return []; }
}
return { read, write, normalize, sync, render, metadataRanges };

})();

const exerciseModel = (() => {
"use strict";
const options = exerciseOptions;

const START = "<!-- daily-life-log:exercise:start -->";
const END = "<!-- daily-life-log:exercise:end -->";
const PROJECTS = options.configuredProjects();
function projectColor(project) {
  const colors = ["#5b8def", "#e17baf", "#9b80d6", "#43a68d", "#d4943a", "#548cb5"];
  let hash = 0;
  for (const char of project) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return colors[hash % colors.length];
}
function validateRecord(record) {
  if (!record || typeof record.id !== "string" || !record.id || typeof record.project !== "string" || !record.project.trim()) throw new Error("运动项目不能为空");
  if (!Number.isFinite(record.minutes) || record.minutes <= 0) throw new Error("训练时长必须大于 0 分钟");
  for (const key of ["content", "details"]) if (typeof record[key] !== "string") throw new Error("训练内容格式不正确");
  options.validate(record);
  return record;
}
function locate(markdown) {
  // Ignore marker examples inside fenced code blocks.
  let fence = null;
  let offset = 0;
  const starts = [], ends = [];
  for (const line of markdown.split(/(?<=\n)/)) {
    const trimmed = line.trim();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
    } else if (!fence) {
      if (trimmed === START) starts.push(offset);
      if (trimmed === END) ends.push(offset + line.trimEnd().length);
    }
    offset += line.length;
  }
  if (!starts.length && !ends.length) return null;
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) throw new Error("运动记录区块重复或不完整，请先核对日记");
  return { start: starts[0], end: ends[0] };
}
function decodeMetadata(block) {
  const hidden = /<!-- daily-life-log:exercise:data (.*?) -->/g;
  const metadata = [...block.matchAll(hidden)];
  if (metadata.length > 1) throw new Error("运动记录数据重复，请先核对日记");
  const match = metadata[0] || /```json\r?\n([\s\S]*?)\r?\n```/.exec(block);
  if (!match) throw new Error("运动记录数据损坏，请先核对日记");
  let data;
  try { data = JSON.parse(match[1]); } catch { throw new Error("运动记录数据无法读取，请先核对日记"); }
  if (!data || data.version !== (metadata.length ? 2 : 1) || !Array.isArray(data.records)) throw new Error("运动记录版本或格式不支持");
  data.records.forEach(validateRecord);
  if (new Set(data.records.map((r) => r.id)).size !== data.records.length) throw new Error("运动记录 ID 重复");
  return { data, match, hasVisible: metadata.length > 0 };
}
function readRecords(markdown) {
  const range = locate(markdown);
  if (!range) return [];
  const block = markdown.slice(range.start, range.end);
  const { data, match, hasVisible } = decodeMetadata(block);
  if (hasVisible) {
    const visible = block.slice(START.length, match.index).replace(/\r\n/g, "\n").trim();
    return parseVisible(visible, data.records);
  }
  return data.records;
}
function unescapeText(text) {
  return text.replace(/\\([\\`*_{}\[\]()#+.!|~-])/g, "$1")
    .replace(/&#8203;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function parseVisible(visible, previous) {
  const records = [];
  let current = null;
  let field = null;
  for (const rawLine of visible.split("\n")) {
    const line = rawLine.replace(/^> ?/, "");
    if (/^\[!time-list-exercise\] 运动记录\s*$/.test(line)) continue;
    if (!line.trim() || /^###\s+运动记录\s*$/.test(line)) continue;
    // Obsidian inserts an empty list item when Enter is pressed on a list row.
    if (/^\s*[-+*]\s*$/.test(line)) { field = null; continue; }
    const header = /^- \*\*(.*?)\*\*\s*·\s*(\d+(?:\.\d+)?)\s*分钟(?:\s|&nbsp;|&#x20;)*$/.exec(line);
    if (header) {
      current = { id: "", project: unescapeText(header[1]), minutes: Number(header[2]), content: "", details: "" };
      records.push(current); field = null; continue;
    }
    if (current) {
      const measurement = /^  - 指标 (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line) || /^  - 指标 (.*?)：([^ ]+)(?: (.*))?$/.exec(line);
      if (measurement) {
        const value = options.numeric(measurement[2], "指标");
        (current.measurements ||= []).push({ name: unescapeText(measurement[1]), unit: unescapeText(measurement[3] || ""), value });
        field = null; continue;
      }
      const tagLine = /^  - 训练选项：(.*)$/.exec(line);
      if (tagLine) { current.tags = tagLine[1].split(" / ").map(unescapeText); field = null; continue; }
      const partLine = /^  - 训练部位：(.*)$/.exec(line);
      if (partLine) { (current.segments ||= []).push({ name: unescapeText(partLine[1]) }); field = null; continue; }
      const partValue = /^    - (组数|动作|重量|次数)：(.*)$/.exec(line);
      if (partValue && current.segments?.length) {
        const part = current.segments[current.segments.length - 1];
        const key = { 组数: "sets", 动作: "movement", 重量: "weight", 次数: "reps" }[partValue[1]];
        if (key === "movement") part[key] = unescapeText(partValue[2]);
        else {
          const text = partValue[2].replace(/\s*(组|kg|次)$/, "").trim();
          const value = options.numeric(text, partValue[1], key !== "weight", key === "weight" ? 0 : 1);
          if (value !== undefined) part[key] = value;
        }
        continue;
      }
      const metricLine = /^  - 本次(步数|距离|活动热量)：(.*)$/.exec(line);
      if (metricLine) {
        const key = { 步数: "steps", 距离: "distance", 活动热量: "calories" }[metricLine[1]];
        const text = metricLine[2].replace(/\s*(步|km|kcal)$/, "").trim();
        const value = options.numeric(text, metricLine[1], key === "steps");
        if (value !== undefined) (current.metrics ||= {})[key] = value;
        field = null; continue;
      }
    }
    const detail = /^  - (文字备注|训练内容|训练细节)：(.*)$/.exec(line);
    if (detail && current) {
      field = detail[1] === "训练细节" ? "details" : "content";
      current[field] = unescapeText(detail[2]); continue;
    }
    if (line.startsWith("    ") && current && field) {
      current[field] += "\n" + unescapeText(line.slice(4)); continue;
    }
    throw new Error("运动正文格式暂无法识别，请检查项目和分钟数；未覆盖日记内容");
  }
  // Visible deletion wins over stale metadata. Match unchanged rows first so
  // deleting one of several sessions does not transfer its ID to another row.
  const used = new Set();
  const same = (a, b) => ["project", "minutes", "content", "details"].every((key) => a[key] === b[key]) && JSON.stringify(options.extras(a)) === JSON.stringify(options.extras(b));
  const assign = (record, index) => { if (index >= 0) { record.id = previous[index].id; used.add(index); } };
  for (const record of records) assign(record, previous.findIndex((old, i) => !used.has(i) && same(record, old)));
  for (const record of records.filter((row) => !row.id)) assign(record, previous.findIndex((old, i) => !used.has(i) && old.project === record.project && old.minutes === record.minutes));
  for (const record of records.filter((row) => !row.id)) assign(record, previous.findIndex((old, i) => !used.has(i) && old.project === record.project));
  records.forEach((record, index) => {
    if (!record.id && records.length === previous.length && !used.has(index)) assign(record, index);
    if (!record.id) {
      const signature = JSON.stringify([record.project, record.minutes, record.content, record.details, index]);
      let hash = 0;
      for (const char of signature) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
      record.id = `exercise-note-${hash.toString(36)}-${index}`;
    }
    validateRecord(record);
  });
  return records;
}
function escapeText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/([\\`*_{}\[\]()#+.!|~-])/g, "\\$1");
}
function renderVisible(records) {
  const lines = ["### 运动记录", ""];
  for (const record of records) {
    lines.push(`- **${escapeText(record.project).replace(/\r?\n/g, " ")}** · ${record.minutes} 分钟`);
    for (const [key, label] of [["content", "文字备注"], ["details", "训练细节"]]) {
      if (!record[key]) continue;
      const content = record[key].split(/\r?\n/).map(escapeText);
      lines.push(`  - ${label}：${content[0]}`);
      for (const line of content.slice(1)) lines.push(`    ${line || "&#8203;"}`);
    }
    if (record.tags?.length) lines.push(`  - 训练选项：${record.tags.map(escapeText).join(" / ")}`);
    for (const item of record.measurements || []) lines.push(`  - 指标 ${escapeText(item.name)}：${item.value}${item.unit ? ` ${escapeText(item.unit)}` : ""}`);
    for (const part of record.segments || []) {
      lines.push(`  - 训练部位：${escapeText(part.name)}`);
      if (part.sets !== undefined) lines.push(`    - 组数：${part.sets} 组`);
      if (part.movement) lines.push(`    - 动作：${escapeText(part.movement)}`);
      if (part.weight !== undefined) lines.push(`    - 重量：${part.weight} kg`);
      if (part.reps !== undefined) lines.push(`    - 次数：${part.reps} 次`);
    }
    for (const [key, label, unit] of [["steps", "步数", "步"], ["distance", "距离", "km"], ["calories", "活动热量", "kcal"]]) {
      if (record.metrics?.[key] !== undefined) lines.push(`  - 本次${label}：${record.metrics[key]} ${unit}`);
    }
  }
  return lines.join("\n");
}
function writeRecords(markdown, records) {
  readRecords(markdown); // Refuse to overwrite damaged or duplicate blocks.
  records.forEach(validateRecord);
  const range = locate(markdown);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.stringify({ version: 2, records }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/-/g, "\\u002d");
  const callout = ["> [!time-list-exercise] 运动记录", ...renderVisible(records).split("\n").slice(2).map((line) => `> ${line}`)].join("\n");
  const block = records.length ? [START, callout, "", `<!-- daily-life-log:exercise:data ${json} -->`, END].join("\n").replace(/\n/g, newline) : "";
  if (range) return markdown.slice(0, range.start) + block + markdown.slice(range.end);
  const separator = !markdown || /\r?\n\r?\n$/.test(markdown) ? "" : markdown.endsWith("\n") ? newline : newline + newline;
  return block ? markdown + separator + block + newline : markdown;
}
function changeRecord(markdown, record, base, remove = false) {
  const records = readRecords(markdown);
  const index = records.findIndex((r) => r.id === record.id);
  const fingerprint = (value) => JSON.stringify([value.id, value.project, value.minutes, value.content, value.details, options.extras(value)]);
  if (base && (index < 0 || fingerprint(records[index]) !== fingerprint(base))) throw new Error("这条训练已被外部修改或删除，请刷新记录后核对；草稿已保留");
  if (!base && index >= 0) throw new Error("这条训练已存在，请刷新后核对");
  if (remove) records.splice(index, 1);
  else if (index >= 0) records[index] = validateRecord(record);
  else records.push(validateRecord(record));
  return writeRecords(markdown, records);
}
function metadataRanges(markdown) {
  try {
    const range = locate(markdown);
    if (!range) return [];
    const block = markdown.slice(range.start, range.end);
    // Validate the hidden data independently. Incomplete visible edits must not
    // expose valid comments or alter the editor's layout.
    const { hasVisible } = decodeMetadata(block);
    const lines = [];
    let offset = range.start;
    for (const line of block.split("\n")) {
      lines.push({ text: line, from: offset, to: offset + line.length });
      offset += line.length + 1;
    }
    const first = lines[0];
    const last = lines[lines.length - 1];
    const ranges = [{ from: first.from, to: first.to, block: true }];
    if (!hasVisible) return [...ranges, { from: last.from, to: last.to, block: true }];
    const dataIndex = lines.findIndex((line) => /^<!-- daily-life-log:exercise:data .* -->\r?$/.test(line.text));
    if (dataIndex < 0) return [];
    let footerStart = dataIndex;
    while (footerStart > 1 && !lines[footerStart - 1].text.trim()) footerStart -= 1;
    const footerOnly = lines.slice(dataIndex + 1, -1).every((line) => !line.text.trim());
    if (footerOnly) ranges.push({ from: lines[footerStart].from, to: last.to, block: true });
    else {
      ranges.push({ from: lines[footerStart].from, to: lines[dataIndex].to, block: true });
      ranges.push({ from: last.from, to: last.to, block: true });
    }
    return ranges;
  } catch { return []; }
}
return { PROJECTS, projectColor, validateRecord, readRecords, writeRecords, changeRecord, metadataRanges };

})();

const exerciseGeneratedFields = (() => {
"use strict";

function fieldName(spec, tag = "") {
  return tag ? `${tag} · ${spec.name}` : spec.name;
}

function configuredFields(preset, tags) {
  return (preset.fields || []).flatMap((spec) => {
    const selections = spec.scope === "按内容" ? tags : [""];
    return selections.map((tag) => ({ ...spec, tag, name: fieldName(spec, tag) }));
  });
}

function reconcileDraft(day, config) {
  if (day.base || !day.draft.project) return;
  const draft = day.draft;
  const preset = config.presets?.[draft.project] || { tags: [], fields: [] };
  // Saved shortcuts from the previous form must not supply hidden data to a new session.
  draft.tags = (draft.tags || []).filter((tag) => (preset.tags || []).includes(tag));
  delete draft.segments;
  delete draft.metrics;
  const allowed = new Map(configuredFields(preset, draft.tags).map((spec) => [spec.name, spec]));
  draft.measurements = (draft.measurements || []).filter((item) => {
    const spec = allowed.get(item.name);
    return spec && item.unit === spec.unit;
  }).map((item) => ({ ...item, integer: allowed.get(item.name).type === "计数" }));
}

function render(parent, day, preset, rerender, editContent) {
  const draft = day.draft;
  const host = parent.createDiv({ cls: "time-list-exercise-extra" });
  const heading = host.createDiv({ cls: "time-list-exercise-content-heading" });
  heading.createEl("strong", { text: "训练内容" });
  const button = (container, text, handler, active, title) => {
    const element = container.createEl("button", { text, attr: { type: "button", ...(active === undefined ? {} : { "aria-pressed": String(active) }), ...(title ? { "aria-label": title, title } : {}) } });
    element.disabled = Boolean(day.saving);
    element.addEventListener("click", handler);
    return element;
  };
  if (editContent) button(heading, "+", editContent).setAttribute("aria-label", "编辑训练内容配置");
  const chips = host.createDiv({ cls: "time-list-exercise-chips" });
  const availableTags = [...new Set(preset.tags || [])];
  for (const tag of availableTags) {
    const active = Boolean(draft.tags?.includes(tag));
    button(chips, tag, () => {
      draft.tags = active ? draft.tags.filter((item) => item !== tag) : [...(draft.tags || []), tag];
      if (active) {
        const removedFields = new Set(preset.fields.filter((spec) => spec.scope === "按内容").map((spec) => fieldName(spec, tag)));
        draft.measurements = (draft.measurements || []).filter((item) => !removedFields.has(item.name));
      }
      rerender();
    }, active);
  }
  const renderMeasurement = (card, spec, tag = "") => {
    const name = fieldName(spec, tag);
    const isCounter = spec.type === "计数";
    const row = card.createDiv({ cls: "time-list-exercise-measurement" });
    row.createSpan({ cls: "time-list-exercise-measurement-label", text: spec.name });
    const controls = row.createDiv({ cls: `time-list-exercise-measurement-controls${isCounter ? " is-counter" : ""}` });
    const current = () => draft.measurements?.find((item) => item.name === name);
    const update = (value) => {
      draft.measurements = (draft.measurements || []).filter((item) => item.name !== name);
      if (String(value).trim()) draft.measurements.push({ name, unit: spec.unit, value: String(value), integer: isCounter });
    };
    let input;
    const adjust = (delta) => {
      const existing = current()?.value;
      if (delta < 0 && (existing === undefined || existing === "")) return;
      const value = Math.max(0, Math.floor(Number(existing) || 0) + delta);
      update(value);
      input.value = String(value);
    };
    if (isCounter) button(controls, "−", () => adjust(-1), undefined, `减少${name}`);
    input = controls.createEl("input", { attr: {
      type: "number", min: "0", step: isCounter ? "1" : "any", inputmode: isCounter ? "numeric" : "decimal",
      placeholder: "—", "aria-label": name,
    } });
    input.value = current()?.value ?? "";
    input.disabled = Boolean(day.saving);
    input.addEventListener("input", () => update(input.value));
    input.addEventListener("focus", () => input.select?.());
    if (isCounter) button(controls, "+", () => adjust(1), undefined, `增加${name}`);
    if (spec.unit) row.createSpan({ cls: "time-list-exercise-measurement-unit", text: spec.unit });
  };
  const scopedFields = preset.fields.filter((spec) => spec.scope === "按内容");
  if (scopedFields.length) {
    for (const tag of availableTags.filter((item) => draft.tags?.includes(item))) {
      const card = host.createDiv({ cls: "time-list-exercise-measurement-card" });
      card.createEl("strong", { cls: "time-list-exercise-measurement-heading", text: tag });
      for (const spec of scopedFields) renderMeasurement(card, spec, tag);
    }
  }
  const sessionFields = preset.fields.filter((spec) => spec.scope === "本次");
  if (sessionFields.length) {
    const card = host.createDiv({ cls: "time-list-exercise-measurement-card time-list-exercise-session-measurements" });
    for (const spec of sessionFields) renderMeasurement(card, spec);
  }
}

return { render, reconcileDraft };

})();

const exerciseFields = (() => {
"use strict";
const options = exerciseOptions;
const generated = exerciseGeneratedFields;

function selectProject(day, project, templates = {}) {
  const old = day.draft;
  day.projectDrafts = Object.assign(Object.create(null), day.projectDrafts || {});
  if (old.project) day.projectDrafts[old.project] = JSON.parse(JSON.stringify(old));
  const cached = Object.hasOwn(day.projectDrafts, project) ? day.projectDrafts[project] : null;
  const saved = Object.hasOwn(templates, project) ? templates[project] : null;
  day.draft = cached ? JSON.parse(JSON.stringify(cached)) : {
    ...(old.project ? {} : old),
    ...(saved ? JSON.parse(JSON.stringify(saved)) : {}),
    project,
    minutes: saved?.minutes ?? old.minutes ?? "",
  };
  day.message = "";
  day.notesOpen = undefined;
  day.customMinutesOpen = false;
  day.openParts = Object.create(null);
}
function renderExerciseFields(parent, day, rerender, config, editContent) {
  const draft = day.draft;
  if (config) {
    const filePreset = config.presets?.[draft.project];
    const preset = { tags: filePreset?.tags || [], fields: filePreset?.fields || [] };
    return generated.render(parent, day, preset, rerender, editContent);
  }
  const preset = options.preset(draft.project);
  const host = parent.createDiv({ cls: "time-list-exercise-extra" });
  const button = (parent, text, callback, pressed) => {
    const element = parent.createEl("button", { text, attr: { type: "button", ...(pressed !== undefined ? { "aria-pressed": String(pressed) } : {}) } });
    element.disabled = Boolean(day.saving);
    element.addEventListener("click", callback);
    return element;
  };
  const number = (parent, title, value, update, integer = false, minimum = 0) => {
    const label = parent.createEl("label", { cls: "time-list-exercise-field" });
    label.createSpan({ text: title });
    const input = label.createEl("input", { attr: { type: "number", min: String(minimum), step: integer ? "1" : "any", placeholder: "选填", "aria-label": title } });
    input.value = value ?? "";
    input.disabled = Boolean(day.saving);
    input.addEventListener("input", () => update(input.value));
    return input;
  };
  if (preset.parts || draft.segments?.length) {
    host.createEl("strong", { text: "训练部位 · 可多选" });
    const chips = host.createDiv({ cls: "time-list-exercise-chips" });
    for (const name of new Set([...(preset.parts || []), ...(draft.segments || []).map((part) => part.name)])) {
      const active = draft.segments?.some((part) => part.name === name);
      button(chips, name, () => {
        draft.segments = active ? draft.segments.filter((part) => part.name !== name) : [...(draft.segments || []), { name }];
        rerender();
      }, active);
    }
    for (const part of draft.segments || []) {
      const row = host.createDiv({ cls: "time-list-exercise-part" });
      row.createEl("strong", { text: part.name });
      const sets = row.createDiv({ cls: "time-list-exercise-actions" });
      button(sets, "−", () => { part.sets = Number(part.sets) > 1 ? Number(part.sets) - 1 : ""; rerender(); });
      number(sets, `${part.name}组数`, part.sets, (value) => { part.sets = value; }, true, 1);
      button(sets, "+", () => { part.sets = Number(part.sets || 0) + 1; rerender(); });
      for (const count of [3, 4, 5]) button(sets, `${count}组`, () => { part.sets = count; rerender(); });
      const detail = row.createEl("details");
      const openKey = `${draft.project}:${part.name}`;
      detail.open = day.openParts?.[openKey] ?? Boolean(part.movement || part.weight !== undefined || part.reps !== undefined);
      detail.createEl("summary", { text: "动作 / 重量 / 次数（选填）" });
      detail.addEventListener("toggle", () => {
        if (day.openParts?.[openKey] !== detail.open) { (day.openParts ||= {})[openKey] = detail.open; rerender(); }
      });
      if (!detail.open) continue;
      const label = detail.createEl("label", { cls: "time-list-exercise-field" });
      label.createSpan({ text: "动作" });
      const movement = label.createEl("input", { attr: { type: "text", placeholder: "例如：划船", "aria-label": `${part.name}动作` } });
      movement.value = part.movement || "";
      movement.disabled = Boolean(day.saving);
      movement.addEventListener("input", () => { part.movement = movement.value; });
      if (preset.movements?.length || Object.hasOwn(options.MOVEMENTS, part.name)) {
        const movements = detail.createDiv({ cls: "time-list-exercise-chips" });
        for (const value of preset.movements || options.MOVEMENTS[part.name]) button(movements, value, () => { part.movement = value; movement.value = value; }, part.movement === value);
      }
      number(detail, `${part.name}重量（kg）`, part.weight, (value) => { part.weight = value; });
      const reps = number(detail, `${part.name}次数（次/组）`, part.reps, (value) => { part.reps = value; }, true, 1);
      const repChoices = detail.createDiv({ cls: "time-list-exercise-chips" });
      for (const count of [8, 10, 12, 15]) button(repChoices, `${count}次`, () => { part.reps = count; reps.value = String(count); });
    }
  }
  const heading = host.createDiv({ cls: "time-list-exercise-content-heading" });
  heading.createEl("strong", { text: preset.steps ? "走路方式" : "训练内容" });
  if (config && editContent) button(heading, "+", editContent).setAttribute("aria-label", "编辑训练内容配置");
  const tags = host.createDiv({ cls: "time-list-exercise-chips" });
  for (const tag of new Set([...preset.tags, ...(draft.tags || [])])) {
    const active = draft.tags?.includes(tag);
    button(tags, tag, () => { draft.tags = active ? draft.tags.filter((item) => item !== tag) : [...(draft.tags || []), tag]; rerender(); }, active);
  }
  const showMetrics = draft.tags?.length || draft.segments?.length || Object.keys(draft.metrics || {}).length || day.metricsOpen?.[draft.project];
  if (!showMetrics) {
    button(host, "添加步数、距离或热量（选填）", () => { (day.metricsOpen ||= {})[draft.project] = true; rerender(); });
    return;
  }
  const metrics = host.createDiv({ cls: "time-list-exercise-metrics" });
  const metric = (key, title, integer = false) => number(metrics, title, draft.metrics?.[key], (value) => { (draft.metrics ||= {})[key] = value; }, integer);
  if (preset.steps || draft.metrics?.steps !== undefined) metric("steps", "本次步数（步，可选）", true);
  if (preset.distance || draft.metrics?.distance !== undefined) metric("distance", "本次距离（km，可选）");
  metric("calories", "本次活动热量（kcal，可选）");
  host.createEl("small", { text: "步数和热量请按本次实际填写；留空不计入，不估算，也不沿用上次数据。" });
}
return { renderExerciseFields, selectProject };

})();

const exercisePanel = (() => {
"use strict";
const model = exerciseModel;
const options = exerciseOptions;
const fieldsUI = exerciseFields;
const activity = exerciseActivity;
const configFile = exerciseConfig;
const generated = exerciseGeneratedFields;

function combinedRemark(record) {
  return [record.content, record.details].map((text) => String(text || "")).filter((text) => text.trim()).join("\n");
}

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00`);
  return !Number.isNaN(parsed.getTime()) && `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}` === date && date <= localDate();
}
function stateFor(plugin) {
  const folder = plugin.settings.dailyFolder;
  if (!plugin.exerciseUI || plugin.exerciseUI.folder !== folder) plugin.exerciseUI = { folder, date: localDate(), days: new Map() };
  const ui = plugin.exerciseUI;
  if (!ui.days.has(ui.date)) ui.days.set(ui.date, { records: [], draft: {}, loaded: false });
  return { ui, day: ui.days.get(ui.date) };
}
async function load(plugin, ui, day, date) {
  if (day.loading || day.saving) return;
  day.loading = true;
  day.error = "";
  try {
    await plugin.queueFileOperation(async () => {
      const files = plugin.listDailyFolderMarkdownFiles().filter((file) => file.basename === date);
      if (files.length > 1) throw new Error("当天对应多个日记文件，请先核对");
      const file = plugin.findDailyNoteFile(date);
      const markdown = file ? await plugin.app.vault.read(file) : "";
      day.records = model.readRecords(markdown);
      try { activity.sync(day, activity.read(markdown)); }
      catch (error) { activity.sync(day, {}, error.message); }
    });
    day.loaded = true;
  } catch (error) { day.records = []; day.error = error.message; day.loaded = false; }
  finally { day.loading = false; plugin.render(); }
}
async function save(plugin, ui, day, date, remove = false, record = null) {
  if (day.saving || !day.loaded || ui.folder !== plugin.settings.dailyFolder) return;
  try {
    if (!remove && plugin.settings.exerciseConfigFile) {
      if (!plugin.exerciseConfig) throw new Error("请先修正运动配置文件");
      if (!day.base && !plugin.exerciseConfig.common.includes(day.draft.project)) throw new Error("请从配置文件里的常用运动选择项目");
      generated.reconcileDraft(day, plugin.exerciseConfig);
    }
    const draft = day.draft;
    const next = record || {
      id: day.base?.id || `exercise-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      project: String(draft.project || "").trim(), minutes: Number(draft.minutes),
      content: combinedRemark(draft).trim(), details: "",
      ...options.extras(draft),
    };
    model.validateRecord(next);
    day.saving = true;
    day.error = "";
    plugin.render();
    let savedRecords;
    await plugin.mutateDailyNote(date, (markdown) => {
      const nextMarkdown = model.changeRecord(markdown, next, record || day.base, remove);
      savedRecords = model.readRecords(nextMarkdown);
      return nextMarkdown;
    }, !remove);
    day.records = savedRecords;
    let templateWarning = "";
    if (!remove && day.rememberTemplate !== false && typeof plugin.savePluginData === "function") {
      const previous = plugin.settings.exerciseTemplates;
      plugin.settings.exerciseTemplates = { ...(previous || {}), [next.project]: options.template(next) };
      try { await plugin.savePluginData(); }
      catch { plugin.settings.exerciseTemplates = previous; templateWarning = "；但快捷模板未保存，可稍后重试"; }
    }
    if (!remove || day.base?.id === next.id) { day.draft = {}; day.base = null; }
    day.projectDrafts = Object.create(null);
    day.confirmDelete = null;
    day.message = remove ? "已删除训练记录" : `训练已保存到当天日记${templateWarning}`;
  } catch (error) { day.error = error.message; }
  finally { day.saving = false; plugin.render(); }
}
function renderExercisePanel(parent, plugin, iconButton) {
  const { ui, day } = stateFor(plugin);
  const date = ui.date;
  const today = date === localDate();
  const total = Math.round(day.records.reduce((sum, record) => sum + record.minutes, 0) * 100) / 100;
  const configured = plugin.exerciseConfig;
  const fileMode = Boolean(plugin.settings.exerciseConfigFile || configured);
  if (configured) generated.reconcileDraft(day, configured);
  if (plugin.exerciseConfigError) parent.createEl("p", { cls: "time-list-exercise-feedback", text: plugin.exerciseConfigError });
  const dateRow = parent.createDiv({ cls: "time-list-exercise-date-row" });
  const dateTools = dateRow.createDiv({ cls: "time-list-life-date-nav" });
  const selectDate = (value) => { if (validDate(value)) { ui.date = value; plugin.render(); } };
  const shifted = (value, amount) => {
    const parsed = new Date(`${value}T12:00:00`); parsed.setDate(parsed.getDate() + amount);
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  };
  const arrow = (icon, title, callback) => iconButton ? iconButton(dateTools, icon, title, callback) : (() => {
    const button = dateTools.createEl("button", { text: icon === "chevron-left" ? "‹" : "›", cls: "time-list-icon-button", attr: { type: "button", "aria-label": title } });
    button.addEventListener("click", callback); return button;
  })();
  arrow("chevron-left", "前一天训练", () => selectDate(shifted(date, -1)));
  const picker = dateTools.createEl("input", { attr: { type: "date", value: date, max: localDate(), "aria-label": "训练日期" } });
  picker.value = date;
  picker.addEventListener("change", () => { if (validDate(picker.value)) selectDate(picker.value); else picker.value = date; });
  arrow("chevron-right", "后一天训练", () => selectDate(shifted(date, 1))).disabled = today;
  dateTools.createEl("button", { text: "昨天", attr: { type: "button" } }).addEventListener("click", () => selectDate(shifted(localDate(), -1)));
  dateTools.createEl("button", { text: "今天", attr: { type: "button" } }).addEventListener("click", () => selectDate(localDate()));
  if (!day.loaded) {
    parent.createEl("p", { text: day.error || "正在读取运动记录…" });
    if (!day.loading && !day.error) void load(plugin, ui, day, date);
  }
  if (day.loaded && (!fileMode || configured)) {
  const form = parent.createEl("form", { cls: `time-list-exercise-form${configured ? " time-list-exercise-form--configured" : ""}` });
  const fields = [
    ["project", "运动项目", "text", "也可以输入自己的运动项目"],
    ["minutes", "训练时长", "number", "输入分钟数"],
    ["content", "文字备注", "textarea", ""],
  ];
  let notesHost;
  for (const [key, title, type, placeholder] of fields) {
    if (key !== "project" && !day.draft.project?.trim()) continue;
    let host = form;
    if (key === "content") {
      notesHost = form.createEl("details", { cls: "time-list-exercise-details" });
      notesHost.open = day.notesOpen ?? Boolean(day.draft.content || day.draft.details);
      notesHost.createEl("summary", { text: "文字备注" });
      notesHost.addEventListener("toggle", () => {
        if (day.notesOpen !== notesHost.open) { day.notesOpen = notesHost.open; plugin.render(); }
      });
    }
    if (key === "content") { host = notesHost; if (!host?.open) continue; }
    const group = host.createDiv({ cls: `time-list-exercise-group time-list-exercise-group--${key}` });
    let inputHost = group;
    if (key === "project") {
      group.createEl("strong", { text: "常用运动" });
      if (configured) {
        const editConfig = group.createEl("button", { text: "+", cls: "time-list-exercise-config-button", attr: { type: "button", "aria-label": "编辑运动配置文件", title: "编辑运动配置文件" } });
        editConfig.addEventListener("click", async () => {
          try { await configFile.openAt(plugin); }
          catch (error) { day.error = error.message; plugin.render(); }
        });
      } else {
        inputHost = group.createEl("details", { cls: "time-list-exercise-custom-project" });
        inputHost.open = Boolean(day.customProjectOpen || (day.draft.project && !model.PROJECTS.includes(day.draft.project)));
        inputHost.createEl("summary", { text: "+", attr: { "aria-label": "自定义及其他运动项目", title: "自定义及其他运动项目" } });
        inputHost.addEventListener("toggle", () => { day.customProjectOpen = inputHost.open; });
      }
    }
    const label = configured && key === "project" ? null : inputHost.createEl("label", { cls: "time-list-exercise-field" });
    if (key !== "minutes" && key !== "content") label?.createSpan({ text: title });
    const input = label?.createEl(key === "minutes" ? "select" : type === "textarea" ? "textarea" : "input", { attr: { type, placeholder, "aria-label": title } });
    if (key === "minutes") {
      const current = String(day.draft.minutes || "");
      const values = ["", "15", "30", "45", "60", "90", "120"];
      if (current && !values.includes(current)) values.push(current);
      for (const value of values) input.createEl("option", { text: value ? `${value} 分钟` : "选择时长", attr: { value } });
      input.createEl("option", { text: "自定义时长…", attr: { value: "custom" } });
      input.addEventListener("change", () => {
        if (input.value === "custom") { day.customMinutesOpen = true; plugin.render(); }
        else { day.draft.minutes = input.value; day.customMinutesOpen = false; day.message = ""; plugin.render(); }
      });
      if (day.customMinutesOpen) {
        const custom = label.createEl("input", { attr: { type: "number", min: "0.01", step: "any", placeholder: "输入分钟数", "aria-label": "自定义训练分钟数" } });
        custom.value = current;
        custom.required = true;
        custom.disabled = Boolean(day.saving);
        custom.addEventListener("input", () => { day.draft.minutes = custom.value; });
      }
    }
    if (input) input.value = key === "content" ? combinedRemark(day.draft) : day.draft[key] || "";
    if (key === "minutes" && day.customMinutesOpen) input.value = "custom";
    if (input) input.disabled = Boolean(day.saving);
    if (input && (key === "project" || key === "minutes")) input.required = true;
    if (key === "minutes") { input.min = "0.01"; input.step = "any"; }
    const choices = [];
    const syncChoices = () => choices.forEach(({ button, value }) => {
      button.setAttribute("aria-pressed", String(String(day.draft[key]) === String(value)));
    });
    if (key === "project") {
      const chips = group.createDiv({ cls: `time-list-exercise-chips time-list-exercise-chips--${key}` });
      const common = configured?.common || options.COMMON_PROJECTS;
      const values = [...new Set(common)];
      const customValues = [...new Set([...(configured ? [] : options.CUSTOM_PROJECTS), ...Object.keys(plugin.settings.exerciseTemplates || {}), ...day.records.map((r) => r.project)])]
        .filter((value) => !common.includes(value));
      const otherButtons = configured ? null : inputHost.createDiv({ cls: "time-list-exercise-chips" });
      for (const value of [...new Set([...values, ...(configured ? [] : customValues)])]) {
        const button = (common.includes(value) ? chips : otherButtons).createEl("button", {
          text: key === "project" ? value : `${value} 分钟`,
          attr: { type: "button", "aria-pressed": String(String(day.draft[key]) === String(value)) },
        });
        button.disabled = Boolean(day.saving);
        choices.push({ button, value });
        button.addEventListener("click", () => {
          if (key === "project") {
            fieldsUI.selectProject(day, String(value), plugin.settings.exerciseTemplates);
            plugin.render(); return;
          }
          day.draft[key] = String(value); if (input) input.value = String(value); day.message = ""; syncChoices();
        });
      }
    }
    if (input && key !== "minutes") input.addEventListener("input", () => {
      day.draft[key] = input.value;
      if (key === "content") day.draft.details = "";
      day.message = ""; syncChoices();
    });
    if (key === "project" && input) {
      const initialProject = day.draft.project || "";
      input.addEventListener("change", () => {
        const project = input.value.trim();
        day.draft.project = initialProject;
        fieldsUI.selectProject(day, project, plugin.settings.exerciseTemplates);
        plugin.render();
      });
    }
    if (key === "minutes" && day.draft.project) fieldsUI.renderExerciseFields(form, day, () => plugin.render(), configured, () => configFile.openAt(plugin, day.draft.project, "内容").catch((error) => { day.error = error.message; plugin.render(); }));
  }
  if (day.draft.project?.trim()) {
  const actions = form.createDiv({ cls: "time-list-exercise-actions time-list-exercise-submit" });
  const submit = actions.createEl("button", { text: day.saving ? "正在保存…" : day.base ? "保存修改" : "保存训练", cls: "time-list-exercise-save", attr: { type: "submit" } });
  submit.disabled = Boolean(day.saving || day.loading);
  if (day.base) {
    const cancel = actions.createEl("button", { text: "取消编辑", attr: { type: "button" } });
    cancel.disabled = Boolean(day.saving);
    cancel.addEventListener("click", () => { day.draft = {}; day.base = null; plugin.render(); });
  }
  }
  form.addEventListener("submit", (event) => { event.preventDefault(); void save(plugin, ui, day, date); });
  }
  if (fileMode && !configured) {
    const editConfig = parent.createEl("button", { text: "编辑运动配置文件", attr: { type: "button" } });
    editConfig.addEventListener("click", async () => {
      try { await configFile.openAt(plugin); }
      catch (error) { day.error = error.message; plugin.render(); }
    });
  }
  if (day.loaded && (day.error || day.message)) parent.createEl("p", { cls: "time-list-exercise-feedback", text: day.error || day.message, attr: { role: "status" } });
  if (!day.loaded) return;
  const history = parent.createDiv({ cls: "time-list-exercise-history-heading" });
  history.createEl("strong", { text: today ? "今日训练" : "当日训练" });
  history.createSpan({ text: `${day.records.length} 次 · ${total} 分钟` });
  if (!day.records.length) parent.createDiv({ cls: "time-list-exercise-empty", text: "还没有训练记录，完成后记下今天的第一练。" });
  for (const record of day.records) {
    const row = parent.createDiv({ cls: "time-list-exercise-record" });
    const rowHead = row.createDiv({ cls: "time-list-exercise-record-heading" });
    rowHead.createEl("strong", { text: record.project, attr: { style: `color:${model.projectColor(record.project)}` } });
    rowHead.createSpan({ cls: "time-list-exercise-record-duration", text: `${record.minutes} 分钟` });
    const remark = combinedRemark(record);
    if (remark) row.createEl("p", { text: remark });
    if (record.tags?.length) row.createEl("p", { text: record.tags.join(" · ") });
    for (const item of record.measurements || []) row.createEl("p", { text: `${item.name}：${item.value}${item.unit ? ` ${item.unit}` : ""}` });
    for (const part of record.segments || []) row.createEl("p", { text: [part.name, part.sets !== undefined ? `${part.sets} 组` : "", part.movement, part.weight !== undefined ? `${part.weight} kg` : "", part.reps !== undefined ? `${part.reps} 次/组` : ""].filter(Boolean).join(" · ") });
    if (record.metrics) row.createEl("p", { text: [["steps", "步"], ["distance", "km"], ["calories", "kcal"]].filter(([key]) => record.metrics[key] !== undefined).map(([key, unit]) => `${record.metrics[key]} ${unit}`).join(" · ") });
    const buttons = row.createDiv({ cls: "time-list-exercise-actions" });
    const edit = buttons.createEl("button", { text: "编辑", attr: { type: "button" } });
    edit.disabled = Boolean(day.saving);
    edit.addEventListener("click", () => { day.base = JSON.parse(JSON.stringify(record)); day.draft = JSON.parse(JSON.stringify(record)); day.projectDrafts = {}; day.message = ""; day.error = ""; plugin.render(); });
    const remove = buttons.createEl("button", { text: day.confirmDelete === record.id ? "确认删除" : "删除", attr: { type: "button" } });
    remove.disabled = Boolean(day.saving);
    remove.addEventListener("click", () => {
      if (day.confirmDelete === record.id) void save(plugin, ui, day, date, true, record);
      else { day.confirmDelete = record.id; plugin.render(); }
    });
  }
}
function syncFromFiles(plugin, snapshots, failure = "") {
  const ui = plugin.exerciseUI;
  if (!ui || ui.folder !== plugin.settings.dailyFolder) return;
  for (const [date, day] of ui.days) {
    if (day.saving) continue;
    const snapshot = snapshots.get(date);
    day.records = snapshot?.records || [];
    day.error = failure || snapshot?.error || "";
    day.loaded = !day.error;
    day.message = "";
    activity.sync(day, snapshot?.activity, failure || snapshot?.activityError || "");
  }
}
return { renderExercisePanel, syncFromFiles };

})();

const recordsPanel = (() => {
"use strict";
const exercise = exercisePanel;

const SECTIONS = [
  { key: "exercise", label: "运动", description: "记录运动项目、训练时长和训练内容，组数与重量可选。" },
  { key: "meals", label: "饮食", description: "按早餐、午餐、晚餐记录饮食，照片可选。" },
  { key: "expenses", label: "消费", description: "记录金额、类别与备注，支持固定周期支出。" },
];

// Business-specific forms are maintained in their own modules.
function renderRecordsPanel(parent, selectedTab, onSelect, plugin, iconButton) {
  const selected = SECTIONS.find((section) => section.key === selectedTab) || SECTIONS[0];
  const panel = parent.createDiv({ cls: "time-list-records" });
  const tabs = panel.createDiv({ cls: "time-list-records-tabs", attr: { role: "tablist", "aria-label": "记录类型" } });
  SECTIONS.forEach((section) => {
    const active = selected.key === section.key;
    const button = tabs.createEl("button", {
      text: section.label,
      cls: active ? "is-active" : "",
      attr: { type: "button", role: "tab", "aria-selected": String(active) },
    });
    button.addEventListener("click", () => onSelect(section.key));
  });
  const content = panel.createDiv({
    cls: "time-list-records-content",
    attr: { role: "tabpanel", "aria-label": `${selected.label}记录` },
  });
  if (selected.key === "exercise" && plugin) {
    exercise.renderExercisePanel(content, plugin, iconButton);
    return;
  }
  if (selected.key === "meals" && plugin) {
    plugin.renderMealRecords(content);
    return;
  }
  content.createEl("h4", { text: `${selected.label}记录` });
  content.createEl("p", { text: selected.description });
  content.createEl("p", { cls: "time-list-records-status", text: "记录功能待接入，当前仅开放面板切换。" });
}

return { renderRecordsPanel };

})();
// END GENERATED RECORDS PANEL
