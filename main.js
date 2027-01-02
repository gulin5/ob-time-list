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
  summaryVisualStyle: "cats",
  inlineRecordEditor: true,
  friendlyMetadataEnabled: false,
  expenseRules: [],
  expenseConfigFile: "",
  expenseRuleRetired: {},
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
      .setName("固定支出配置文件")
      .setDesc("默认位于日记文件夹下的 daily expense.md，到文档中维护规则。")
      .addText((text) => {
        text.setPlaceholder("留空使用默认文档")
          .setValue(this.plugin.settings.expenseConfigFile || "")
          .onChange(async (value) => {
            this.plugin.settings.expenseConfigFile = normalizeFileInput(value);
            await this.plugin.savePluginData();
            await this.plugin.refreshToday(true);
          });
      });

    new Setting(containerEl)
      .setName("总结页风格")
      .setDesc("只切换总结页的装饰，记录和图表数据不变。")
      .addDropdown(dropdown=>dropdown.addOption("classic","经典").addOption("cats","猫咪").setValue(this.plugin.getSummaryVisualStyle()).onChange(async value=>{
        if(!await this.plugin.setSummaryVisualStyle(value))dropdown.setValue(this.plugin.getSummaryVisualStyle());
      }));

    new Setting(containerEl)
      .setName("日记框内编辑")
      .setDesc("开启后，在实时预览中直接编辑日记记录框；关闭可恢复 Obsidian 原生编辑。源码模式始终可用。")
      .addToggle(toggle => toggle.setValue(this.plugin.settings.inlineRecordEditor !== false).onChange(async value => {
        this.plugin.settings.inlineRecordEditor=value; await this.plugin.savePluginData(); this.plugin.app.workspace.updateOptions?.();
      }));

    new Setting(containerEl)
      .setName("文档附加信息折叠")
      .setDesc("将附加信息统一整理为日记末尾的原生折叠明文，在没有安装本插件的设备上展开也可读。请先更新所有编辑日记的设备；未升级的旧版不识别此显示格式。关闭后已整理的日记保持原样，可用命令恢复兼容格式。")
      .addToggle(toggle=>toggle.setValue(this.plugin.settings.friendlyMetadataEnabled===true).onChange(async value=>{
        this.plugin.settings.friendlyMetadataEnabled=value;
        await this.plugin.savePluginData();
      }))
      .addButton(button=>button.setButtonText("整理已有日记").onClick(()=>this.plugin.confirmFriendlyMetadataMigration()));

    new Setting(containerEl)
      .setName("数据保存")
      .setDesc("任务、生活打卡、日记与计时记录均保存在日记文件中，插件只保存设置。习惯任务通过顶部导入按钮添加。");

  }
}

// Hide our mobile dialogs before Obsidian starts dismissing the keyboard.
function hideMobileInputModal(contentEl) {
  if (!contentEl?.ownerDocument?.body?.classList.contains("is-mobile")) return;
  const modal = contentEl.closest(".modal");
  modal?.classList.add("time-list-input-modal-closing");
  modal?.closest?.(".modal-container")?.classList.add("time-list-input-modal-closing");
}

class InputModal extends Modal {
  // Obsidian 1.16 animates mobile modals in JavaScript, not only via CSS.
  canAnimate() { return false; }
  close() { hideMobileInputModal(this.contentEl); return super.close(); }
}

class TaskTextModal extends InputModal {
  constructor(app, title, placeholder, onSubmit, initialText = "", actionsAtTop = false) {
    super(app);
    this.titleText = title;
    this.placeholder = placeholder;
    this.onSubmit = onSubmit;
    this.initialText = initialText;
    this.actionsAtTop = actionsAtTop;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle(this.titleText);
    this.inputModalOpen = true;
    const closeWhenSaved = () => { if (this.inputModalOpen) this.close(); };

    const textarea = contentEl.createEl("textarea", {
      cls: "time-list-modal-textarea",
      attr: { placeholder: this.placeholder },
    });
    textarea.value = this.initialText;

    const footer = contentEl.createDiv({ cls: "time-list-modal-actions" });
    const cancelButton = footer.createEl("button", { text: "取消" });
    const submitButton = footer.createEl("button", {
      text: "确定",
      cls: "mod-cta",
    });

    cancelButton.addEventListener("click", () => this.close());
    submitButton.addEventListener("click", async () => {
      const value = String(textarea.value || "");
      submitButton.disabled=true;
      try { if (await this.onSubmit(value, closeWhenSaved) !== false) closeWhenSaved(); }
      finally { if (this.inputModalOpen) submitButton.disabled=false; }
    });

    this.cleanupInputLayout = setupInputModalLayout(contentEl, textarea);
    if (this.actionsAtTop && !contentEl.ownerDocument?.body?.classList.contains("is-mobile")) {
      footer.addClass("time-list-modal-actions-top");contentEl.insertBefore(footer,contentEl.firstChild);
    }
  }

  onClose() {
    this.inputModalOpen = false;
    this.cleanupInputLayout?.();
    this.contentEl.empty();
  }
}

class AppendTimeModal extends InputModal {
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

class FinishTaskModal extends InputModal {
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
  const mobile = doc.body?.classList.contains("is-mobile");
  const initialHeight = Math.max(viewport?.height || 0, win.innerHeight);
  modal?.classList.remove("time-list-input-modal-closing");
  modal?.classList.add("time-list-input-modal");
  const container = modal?.closest?.(".modal-container");
  const closeButton = modal?.querySelector?.(".modal-header-button:not(.mod-start):not(.mod-cta), .modal-close-button");
  const hideOnCloseClick = () => hideMobileInputModal(contentEl);
  const keepInputFocus = (event) => {
    if (event.pointerType === "touch" && event.target?.closest?.("button, .modal-header-button, .modal-close-button")) event.preventDefault();
  };
  if (mobile) {
    container?.classList.remove("time-list-input-modal-closing");
    container?.classList.add("time-list-input-modal-container");
    closeButton?.addEventListener("click", hideOnCloseClick, true);
    modal?.addEventListener?.("pointerdown", keepInputFocus, true);
  }
  const fields = Array.from(contentEl.children).filter((child) => !child.classList.contains("time-list-modal-actions"));
  const body = contentEl.createDiv({ cls: "time-list-modal-body" });
  contentEl.insertBefore(body, contentEl.firstChild);
  fields.forEach((field) => body.appendChild(field));
  // The footer stays beneath the scrollable body, inside the keyboard-safe region.
  const update = () => {
    const height=Math.min(viewport?.height||win.innerHeight,win.innerHeight);
    const width=Math.min(viewport?.width||win.innerWidth,win.innerWidth);
    modal?.style.setProperty("--time-list-visible-height",height+"px");
    if (mobile) {
      const keyboardSafeHeight = Math.min(height, Math.round(initialHeight * 0.52));
      modal?.style.setProperty("--time-list-keyboard-safe-height",keyboardSafeHeight+"px");
    }
    modal?.style.setProperty("--time-list-visible-width",width+"px");
    modal?.style.setProperty("--time-list-visible-top",Math.max(0,viewport?.offsetTop||0)+"px");
    modal?.style.setProperty("--time-list-visible-left",Math.max(0,viewport?.offsetLeft||0)+"px");
  };
  update();
  viewport?.addEventListener("resize", update);
  viewport?.addEventListener("scroll", update);
  win.addEventListener("resize", update);
  const focusHandle = win.setTimeout(() => { if(doc.body?.classList.contains("is-mobile"))initialInput.focus({preventScroll:true});else initialInput.focus(); }, 0);
  return () => {
    win.clearTimeout(focusHandle);
    viewport?.removeEventListener("resize", update);
    viewport?.removeEventListener("scroll", update);
    win.removeEventListener("resize", update);
    closeButton?.removeEventListener("click", hideOnCloseClick, true);
    modal?.removeEventListener?.("pointerdown", keepInputFocus, true);
    if (contentEl.contains(doc.activeElement)) doc.activeElement.blur();
    modal?.classList.remove("time-list-input-modal");
    for(const name of ["height","width","top","left"])modal?.style.removeProperty("--time-list-visible-"+name);
    modal?.style.removeProperty("--time-list-keyboard-safe-height");
  };
}

class DailyTimeListPlugin extends Plugin {
  async onload() {
    await this.loadPluginData();

    this.currentTab = "tasks";
    this.taskDate = "";
    this.summaryMonth = monthKey(todayKey());
    this.analysisMonth = monthKey(todayKey());
    this.lifeMonth = monthKey(todayKey());
    this.lifeDate = "";
    this.diaryDate = todayKey();
    this.diaryDrafts = new Map();
    this.lifeDrafts = new Map();
    this.summaryFocusDate = todayKey();
    this.calendarPanelMode = "month";
    this.calendarMetric = "study";
    this.calendarNoteCache = new Map();
    this.calendarLoadedDates = new Set();
    this.calendarLoadingDates = new Set();
    this.timerHandle = null;
    this.view = null;
    this.lastDailyNoteSyncAt = 0;
    try { await this.reloadFileState(); } catch (error) { notice(`读取笔记失败：${error.message}`); }
    this.expenseRunDate = todayKey();

    this.registerView(VIEW_TYPE_TIME_LIST, (leaf) => new TimeListView(leaf, this));
    this.registerEditorExtension(createTaskMetadataEditorExtension(() => this.settings.inlineRecordEditor !== false));
    this.addSettingTab(new TimeListSettingTab(this.app, this));

    this.addRibbonIcon("clock", "Daily Time List", () => this.activateView());

    this.addCommand({
      id: "open-time-list",
      name: "打开 Daily Time List 侧栏",
      callback: () => this.activateView(),
    });

    this.addCommand({id:"fold-note-metadata",name:"整理日记附加信息（所有设备更新后）",callback:()=>this.confirmFriendlyMetadataMigration()});
    this.addCommand({id:"unfold-note-metadata",name:"恢复日记附加信息兼容格式",callback:()=>this.confirmFriendlyMetadataMigration(true)});

    this.addCommand({ id: "add-expense", name: "记一笔消费", callback: async () => {
      this.currentTab = "records"; this.recordsTab = "expenses";
      if (this.expenseUI) this.expenseUI.date = todayKey();
      await this.activateView(); this.render();
      this.view?.contentEl.querySelector(".time-list-expense-amount input")?.focus();
    } });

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
    // Mobile sync providers may finish while the app is suspended.
    if (typeof document !== "undefined" && this.registerDomEvent) {
      this.registerDomEvent(document, "visibilitychange", () => {
        if (!document.hidden && this.view) void this.pollSyncedDocuments(true);
      });
      this.registerDomEvent(window, "focus", () => {
        if (!document.hidden && this.view) void this.pollSyncedDocuments(true);
      });
    }

    this.app.workspace.onLayoutReady(() => {
      this.startTicker();
      this.render();
      void this.generateRecurringExpenses();
    });
  }

  async onunload() {
    this.unloading = true;
    this.stopTicker();
    if (this.fileRefreshHandle) window.clearTimeout(this.fileRefreshHandle);
    await Promise.allSettled([...this.lifeDrafts.values()].map((draft) => draft.pending));
    this.recordNotice?.hide?.();
    await this.syncPollPromise?.catch(() => undefined);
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

  invalidateDailyNoteCache(path) {
    this.dailyNoteCacheEpoch = (this.dailyNoteCacheEpoch || 0) + 1;
    if (path) this.dailyNoteContentCache?.delete(path);
    else this.dailyNoteContentCache?.clear();
  }

  async readDailyNoteForSnapshot(file, reuseCache) {
    const cache = this.dailyNoteContentCache ||= new Map();
    const signature = Number.isFinite(file.stat?.mtime) && Number.isFinite(file.stat?.size) ? file.stat.mtime + ":" + file.stat.size : null;
    const previous = cache.get(file.path);
    if (reuseCache && signature !== null && previous?.signature === signature) return friendlyMetadata.unpack(previous.content).text;
    const epoch = this.dailyNoteCacheEpoch || 0;
    const content = await this.app.vault.read(file);
    // Never cache a read invalidated while the file was being read. Only reuse stable file stats.
    if (signature !== null && epoch === (this.dailyNoteCacheEpoch || 0)) cache.set(file.path, { signature, content });
    else cache.delete(file.path);
    return friendlyMetadata.unpack(content).text;
  }

  confirmFriendlyMetadataMigration(restore = false) {
    const modal=new Modal(this.app);
    modal.setTitle(restore?"恢复兼容格式":"整理日记附加信息");
    modal.contentEl.createEl("p",{text:restore?"仅恢复内部标记的原始 Markdown 格式，不会删除日记记录。":"请先确认所有使用 Daily Life Log 编辑这份日记库的设备均已更新。旧版插件无法识别折叠后的附加信息。此操作仅整理标记显示，不改变实际运动、消费或计时记录。"});
    const buttons=modal.contentEl.createDiv({cls:"time-list-modal-actions"});
    buttons.createEl("button",{text:"取消"}).addEventListener("click",()=>modal.close());
    const confirm=buttons.createEl("button",{text:restore?"恢复":"已全部更新，开始整理",cls:"mod-cta"});
    confirm.addEventListener("click",async()=>{
      confirm.disabled=true;
      try{const result=await this.convertFriendlyMetadata(restore);notice(`附加信息已${restore?"恢复":"整理"}：${result.changed} 篇；未改动 ${result.skipped} 篇${result.failed?`；需核对 ${result.failed} 篇`:""}`);modal.close();}
      catch(error){notice(error.message);confirm.disabled=false;}
    });
    modal.open();
  }

  async convertFriendlyMetadata(restore = false) {
    const folder=normalizeFolderInput(this.settings.dailyFolder);
    if(!folder)throw Error("请先设置日记文件夹");
    return this.queueFileOperation(async()=>{
      const files=this.listDailyFolderMarkdownFiles(folder).filter(file=>inferDateKeyFromFile(file));
      const seen=new Set(),duplicates=new Set();
      for(const file of files){const date=inferDateKeyFromFile(file);if(seen.has(date))duplicates.add(date);seen.add(date);}
      let changed=0,skipped=0,failed=0;
      for(const file of files){
        if(folder!==normalizeFolderInput(this.settings.dailyFolder))throw Error("日记文件夹已改变，已停止整理");
        if(duplicates.has(inferDateKeyFromFile(file))){failed++;continue;}
        try{
          let didChange=false;
          await this.app.vault.process(file,content=>{
            const canonical=friendlyMetadata.unpack(content).text;
            const next=restore?canonical:friendlyMetadata.fold(content);
            if(!friendlyMetadata.equivalent(content,next))throw Error("补充信息验证失败，保留原文件");
            didChange=next!==content;return next;
          });
          if(didChange){changed++;this.invalidateDailyNoteCache(file.path);}else skipped++;
        }catch(error){failed++;console.warn("整理日记附加信息失败",file.path,error);}
      }
      this.settings.friendlyMetadataEnabled=!restore;
      await this.savePluginData();
      try{await this.reloadFileState(true);}catch(error){notice(`日记读取失败：${error.message}`);}
      this.render();return {changed,skipped,failed};
    });
  }

  // The metadata-only fingerprint is cheap to check even for a large vault;
  // readDailyNoteForSnapshot rereads only paths whose file stats changed.
  captureSyncFileSignature() {
    if (!this.app?.vault?.getMarkdownFiles || !this.settings) return null;
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    const tracked = new Map();
    const stat = file => [file.stat?.mtime ?? null, file.stat?.size ?? null];
    if (folder) {
      for (const file of this.listDailyFolderMarkdownFiles(folder)) {
        if (inferDateKeyFromFile(file)) tracked.set(file.path, stat(file));
      }
    }
    for (const path of [normalizeFileInput(this.settings.lifeCheckinFile), normalizeFileInput(this.settings.exerciseConfigFile), this.getExpenseConfigPath(), this.getFoodNutritionPath()].filter(Boolean)) {
      const file = this.app.vault.getAbstractFileByPath?.(path);
      tracked.set(path, file ? stat(file) : null);
    }
    return JSON.stringify([folder, [...tracked].sort(([a], [b]) => a.localeCompare(b))]);
  }

  pollSyncedDocuments(resumed = false) {
    this.lastSyncPollAt = Date.now();
    if (this.unloading) return Promise.resolve(false);
    if (this.syncPollPromise) return this.syncPollPromise;
    if (this.fileRefreshHandle) return Promise.resolve(false); // normal vault event already scheduled
    let signature;
    try { signature = this.captureSyncFileSignature(); }
    catch (error) {
      console.warn("Document sync metadata temporarily unavailable", error);
      return Promise.resolve(false);
    }
    if (signature === null || (!resumed && signature === this.observedSyncFileSignature)) return Promise.resolve(false);
    const pending = this.refreshToday(true, true).finally(() => {
      if (this.syncPollPromise === pending) this.syncPollPromise = null;
    });
    this.syncPollPromise = pending;
    return pending;
  }

  async reloadFileState(reuseCache = false) {
    // Capture before reading: if sync writes during the reload, the next poll
    // notices that the observed fingerprint is older than the current files.
    let observedSignature = null;
    try { observedSignature = this.captureSyncFileSignature(); }
    catch (error) { console.warn("Document sync metadata temporarily unavailable", error); }
    await this.loadLifeCheckinOptions();
    await this.loadExerciseConfig();
    await this.loadExpenseConfig();
    await this.loadFoodNutrition(reuseCache);
    const exerciseSnapshots = new Map();
    const expenseSnapshots = new Map();
    const happinessSnapshots = new Map();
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
        const content = await this.readDailyNoteForSnapshot(file, reuseCache);
        if (content.includes("daily-life-log:expenses:") || content.includes("[!time-list-expenses] 消费记录")) {
          try { const expense = expenseModel.read(content); if (expense.exists) expenseSnapshots.set(date, expense); }
          catch (error) { expenseSnapshots.set(date, { records: [], error: error.message, exists: false }); }
        }
        if (this.exerciseUI || date === todayKey() || content.includes("daily-life-log:exercise:") || content.includes("daily-life-log:activity:") || content.includes("[!time-list-exercise]")) {
          try { exerciseSnapshots.set(date, { records: exerciseModel.readRecords(content) }); }
          catch (error) { exerciseSnapshots.set(date, { records: [], error: error.message }); }
          try { exerciseSnapshots.get(date).activity = exerciseActivity.read(content); }
          catch (error) { exerciseSnapshots.get(date).activityError = error.message; }
        }
        const records = parseDailyNoteTasks(content, date);
        tasks.push(...records);
        cache.set(date, dedupeTasks([...(cache.get(date) || []), ...records]));
        if (content.includes("幸福时刻")) {
          try { const records = parseHappinessRecordBlock(content,date); if (records.length) happinessSnapshots.set(date,{records}); }
          catch (error) { happinessSnapshots.set(date,{records:[],error:error.message}); }
        }
        const life = parseLifeRecordBlock(content, date);
        if (life) lifeRecords[date] = life;
        const runtime = parseDailyRuntime(content);
        dismissedHabitTasks[date] = runtime.dismissedHabitTasks;
        if (runtime.activePomodoro) activeSessions.push({ ...runtime.activePomodoro, date });
      }
      // Prune deleted or moved notes; only immutable note text is cached, never writable state.
      const livePaths = new Set(dateFiles.values());
      for (const path of this.dailyNoteContentCache?.keys() || []) if (!livePaths.has(path)) this.dailyNoteContentCache.delete(path);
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
      this.expenseSnapshots = expenseSnapshots;
      this.happinessSnapshots = happinessSnapshots;
      this.exerciseSnapshots = exerciseSnapshots;
      exercisePanel.syncFromFiles(this, exerciseSnapshots);
      this.observedSyncFileSignature = observedSignature;
    } catch (error) {
      this.invalidateDailyNoteCache();
      this.state = clone(DEFAULT_STATE);
      this.calendarNoteCache = new Map();
      this.calendarLoadedDates = new Set();
      this.fileReadError = error.message;
      this.summaryExercise = null;
      this.expenseSnapshots = new Map();
      this.exerciseSnapshots = new Map();
      this.happinessSnapshots = new Map();
      exercisePanel.syncFromFiles(this, new Map(), error.message);
      throw error;
    }
  }



  getFoodNutritionPath() {
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    return folder ? normalizePath((folder === "/" ? "" : folder + "/") + "daily nutrition.md") : "";
  }

  async loadFoodNutrition(reuseCache = false) {
    const path = this.getFoodNutritionPath();
    const epoch = this.foodNutritionEpoch || 0;
    this.foodNutritionRows = foodNutrition.defaults();
    this.foodNutritionError = "";
    try {
      const file = path && this.app.vault.getAbstractFileByPath?.(path);
      if (!file) { this.foodNutritionCache = null; return; }
      if (file.extension !== "md") throw new Error("营养库必须是 Markdown 文件");
      if (file.stat?.size > 1024 * 1024) throw new Error("营养库过大，请缩小至 1 MB 以内");
      const signature = Number.isFinite(file.stat?.mtime) && Number.isFinite(file.stat?.size) ? file.stat.mtime + ":" + file.stat.size : null;
      const cached = this.foodNutritionCache;
      if (reuseCache && signature !== null && cached?.path === path && cached.signature === signature) {
        this.foodNutritionRows = cached.rows;
        return;
      }
      const text = await this.app.vault.read(file);
      if (path !== this.getFoodNutritionPath()) return;
      this.foodNutritionRows = foodNutrition.parse(text);
      // Routine diary saves must not reread the unchanged nutrition document.
      if (signature !== null && epoch === (this.foodNutritionEpoch || 0)) this.foodNutritionCache = { path, signature, rows: this.foodNutritionRows };
      else this.foodNutritionCache = null;
    } catch (error) {
      this.foodNutritionCache = null;
      this.foodNutritionError = error.message;
    }
  }

  async openFoodNutrition() {
    try {
      const path = this.getFoodNutritionPath();
      if (!path) throw new Error("请先设置日记文件夹");
      const file = await this.queueFileOperation(async () => {
        if (path !== this.getFoodNutritionPath()) throw new Error("日记文件夹已改变，请重新打开页面");
        let file = this.app.vault.getAbstractFileByPath(path);
        if (!file) {
          const folder = path.split("/").slice(0, -1).join("/");
          if (folder) await this.ensureFolderExists(folder);
          // Only create the editable copy on an explicit click. Never replace an existing note.
          file = await this.app.vault.create(path, foodNutrition.template());
        }
        if (file.extension !== "md") throw new Error("营养库必须是 Markdown 文件");
        return file;
      });
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) { notice(error.message); }
  }

  getExpenseConfigPath() {
    const explicit = normalizeFileInput(this.settings.expenseConfigFile);
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    return explicit || (folder ? normalizePath((folder === "/" ? "" : folder + "/") + "daily expense.md") : "");
  }

  async loadExpenseConfig() {
    const path = this.getExpenseConfigPath();
    this.expenseBudgets={};this.expenseBudgetError="";
    if (!path) { this.expenseConfigError = "请先设置日记文件夹"; return; }
    try {
      let file = this.app.vault.getAbstractFileByPath(path);
      const legacy = !this.settings.expenseConfigSourcePath && Array.isArray(this.settings.expenseRules) ? this.settings.expenseRules : [];
      // Migrate legacy in-plugin rules exactly once. A subsequently missing file must not revive rules.
      if (!file && legacy.length) {
        const folder = path.split("/").slice(0, -1).join("/");
        if (folder) await this.ensureFolderExists(folder);
        file = await this.app.vault.create(path, expenseConfig.template(legacy));
      }
      if (!file || file.extension !== "md") { this.expenseConfigError = "固定支出文档未找到，点击编辑图标创建"; return; }
      const content=await this.app.vault.read(file);
      if (path !== this.getExpenseConfigPath()) return;
      try{this.expenseBudgets=expenseConfig.parseBudgets(content);}catch(error){this.expenseBudgetError=error.message;}
      const parsed = expenseConfig.parse(content);
      const sameSource = !this.settings.expenseConfigSourcePath || this.settings.expenseConfigSourcePath === path;
      const oldRules = sameSource && Array.isArray(this.settings.expenseRules) ? this.settings.expenseRules : [];
      const oldRetired = sameSource ? this.settings.expenseRuleRetired || {} : {};
      const next = expenseConfig.reconcile(parsed, oldRules, oldRetired, todayKey());
      const changed = !sameSource || !this.settings.expenseConfigSourcePath || JSON.stringify(next.rules) !== JSON.stringify(this.settings.expenseRules || []) || JSON.stringify(next.retired) !== JSON.stringify(this.settings.expenseRuleRetired || {});
      this.expenseConfigError = "";
      if (changed) {
        this.settings.expenseRules = next.rules;
        this.settings.expenseRuleRetired = next.retired;
        this.settings.expenseConfigSourcePath = path;
        await this.savePluginData();
        this.expenseConfigNeedsGeneration = true;
      }
    } catch (error) {
      this.expenseConfigError = error.message;
    }
  }

  getMonthlyExpenseBudget(month){
    const value=this.expenseBudgets?.[month];
    return !this.expenseBudgetError&&Number.isSafeInteger(value)&&value>0?value:null;
  }

  async setMonthlyExpenseBudget(month,raw,base){
    const cents=String(raw??"").trim()?expenseModel.amountToCents(raw):null;
    const path=this.getExpenseConfigPath();
    if(!path)throw Error("请先设置日记文件夹");
    await this.queueFileOperation(async()=>{
      if(path!==this.getExpenseConfigPath())throw Error("消费配置文件已改变");
      let file=this.app.vault.getAbstractFileByPath(path);
      if(!file){
        if(cents===null)return;
        const folder=path.split("/").slice(0,-1).join("/");if(folder)await this.ensureFolderExists(folder);
        const legacy=!this.settings.expenseConfigSourcePath&&Array.isArray(this.settings.expenseRules)?this.settings.expenseRules:[];
        file=await this.app.vault.create(path,expenseConfig.template(legacy));
      }
      if(file.extension!=="md")throw Error("消费配置不是 Markdown 文件");
      await this.app.vault.process(file,content=>{
        const current=expenseConfig.parseBudgets(content)[month]??null;
        if(current!==base&&current!==cents)throw Error("该月预算已在文档中修改，请刷新");
        return expenseConfig.writeBudget(content,month,cents);
      });
      await this.loadExpenseConfig();
      this.render();
    });
  }

  renderExpenseBudget(parent,month,total,editing=false){
    const cents=this.getMonthlyExpenseBudget(month),days=getDatesInMonth(month).length,limit=recordAnalysis.dailyBudget(cents,days);
    if(!editing&&limit===null)return;
    const box=parent.createDiv({cls:"time-list-expense-budget"});
    if(editing){
      const top=box.createDiv({cls:"time-list-expense-budget-top"});
      top.createSpan({text:"本月预算"});
      const field=top.createEl("input",{cls:"time-list-expense-budget-input",attr:{type:"text",inputmode:"decimal",placeholder:"未设置",title:"输入金额后回车或点击其他位置保存；清空可取消预算","aria-label":"本月消费预算"}});
      field.value=cents===null?"":expenseModel.formatCents(cents);
      field.disabled=!!this.expenseBudgetError;
      const save=async()=>{try{await this.setMonthlyExpenseBudget(month,field.value,cents);}catch(error){notice(error.message);field.value=cents===null?"":expenseModel.formatCents(cents);}};
      field.addEventListener("change",save);
      field.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();field.blur?.();}});
    }
    if(this.expenseBudgetError)box.createDiv({cls:"time-list-record-analysis-note",text:this.expenseBudgetError});
    if(limit===null)return;
    const daily=box.createDiv({cls:"time-list-expense-budget-daily"});
    daily.createSpan({text:"每日预算 ¥"+expenseModel.formatCents(limit)});
    if(editing&&Number.isSafeInteger(total)&&total>=0){
      daily.createSpan({text:"已用 "+formatPercent(total,cents)});
      box.createDiv({cls:"time-list-review-track"}).createDiv({cls:"time-list-review-fill"+(total>cents?" is-over-budget":""),attr:{style:"width:"+Math.min(100,total/cents*100)+"%"}});
    }
  }

  async openExpenseConfig() {
    try {
      const path = this.getExpenseConfigPath();
      if (!path) throw new Error("请先设置日记文件夹");
      let file = this.app.vault.getAbstractFileByPath(path);
      if (!file) {
        const folder = path.split("/").slice(0, -1).join("/");
        if (folder) await this.ensureFolderExists(folder);
        file = await this.app.vault.create(path, expenseConfig.template());
      }
      if (file.extension !== "md") throw new Error("固定支出配置不是 Markdown 文件");
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) { notice(error.message); }
  }

  async generateRecurringExpenses() {
    if (this.expenseGenerationPromise) return this.expenseGenerationPromise;
    const folder = normalizeFolderInput(this.settings.dailyFolder);
    this.expenseConfigNeedsGeneration = false;
    if (this.expenseConfigError || !folder || !Array.isArray(this.settings.expenseRules) || !this.settings.expenseRules.length) return;
    const operation = this.queueFileOperation(async () => {
      const today = todayKey();
      let changed = false, processed = false;
      this.expenseGenerationError = "";
      try {
        const rules = this.settings.expenseRules.map(expenseModel.normalizeRule);
        const jobs = new Map();
        for (const rule of rules) {
          for (const date of expenseModel.dueDates(rule, today)) {
            if (!jobs.has(date)) jobs.set(date, []);
            jobs.get(date).push(rule);
          }
        }
        for (const [date, scheduled] of [...jobs].sort(([a], [b]) => a.localeCompare(b))) {
          if (folder !== normalizeFolderInput(this.settings.dailyFolder)) throw new Error("日记文件夹已改变，请刷新后重试固定支出");
          const matches = this.listDailyFolderMarkdownFiles(folder).filter((file) => inferDateKeyFromFile(file) === date);
          if (matches.length > 1) throw new Error(date + " 对应多个日记文件，请核对固定支出");
          const file = matches[0] || await this.ensureDailyNoteFile(date);
          if (!file) throw new Error("无法创建固定支出日记");
          const records = scheduled.map((rule) => ({ id: expenseModel.recurringId(rule.id, date), cents: rule.cents, category: rule.category, note: rule.note }));
          this.invalidateDailyNoteCache(file.path);
          await this.app.vault.process(file, (content) => friendlyMetadata.update(content, raw=>{ const next=expenseModel.ensureRecurring(raw, records); return next===raw?raw:normalizeRecordCalloutSpacing(next); },this.settings.friendlyMetadataEnabled===true));
          processed = true;
          for (const rule of scheduled) {
            rule.through = date;
            const current = this.settings.expenseRules.find((item) => item.id === rule.id);
            if (current) { current.through = date; changed = true; }
          }
        }
      } catch (error) {
        this.expenseGenerationError = error.message;
      } finally {
        if (changed) {
          try { await this.savePluginData(); }
          catch (error) { this.expenseGenerationError = "固定支出已写入日记，但进度保存失败：" + error.message; }
        }
        if (processed) {
          try { await this.reloadFileState(true); }
          catch (error) { this.expenseGenerationError = "固定支出读取失败：" + error.message; }
        }
        if (processed || this.expenseGenerationError) this.render();
      }
    });
    this.expenseGenerationPromise = operation;
    try { await operation; }
    finally { if (this.expenseGenerationPromise === operation) this.expenseGenerationPromise = null; }
  }

  getDailyExpenseTotal(date) {
    const snapshot = this.expenseSnapshots?.get(date);
    return snapshot && !snapshot.error && snapshot.exists ? expenseModel.total(snapshot.records) / 100 : null;
  }

  async mutateDailyNote(date, update, create = false, onWritten = null) {
    const folder = this.settings.dailyFolder;
    return this.queueFileOperation(async () => {
      if (folder !== this.settings.dailyFolder) throw new Error("日记文件夹设置已改变，请重新打开页面后保存。");
      const matching = this.listDailyFolderMarkdownFiles().filter((file) => inferDateKeyFromFile(file) === date);
      if (matching.length > 1) throw new Error(`${date} 对应多个日记文件，请先核对文件。`);
      const file = create ? await this.ensureDailyNoteFile(date) : this.findDailyNoteFile(date);
      if (!file) throw new Error("日记文件不存在，请检查日记文件夹或刷新列表。");
      this.invalidateDailyNoteCache(file.path);
      await this.app.vault.process(file, (content) => friendlyMetadata.update(content,raw=>normalizeRecordCalloutSpacing(update(raw)),this.settings.friendlyMetadataEnabled===true));
      // The disk write is complete; the input modal need not wait for all history to reload.
      try { onWritten?.(); } catch (error) { console.warn("Task write completed but UI confirmation failed", error); }
      try {
        await this.reloadFileState(true);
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
    void this.pollSyncedDocuments();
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
      // Mobile sync can update the note without a timely vault modify event.
      // Recheck just the small configuration while the life page is visible.
      if (this.currentTab === "life" && this.view && !this.view.contentEl?.ownerDocument?.hidden &&
          Date.now() - (this.lastLifeCheckinRefreshAt || 0) >= 5000) {
        void this.refreshLifeCheckinOptions();
      }
      if (this.view && !this.view.contentEl?.ownerDocument?.hidden &&
          Date.now() - (this.lastSyncPollAt || 0) >= 10000) {
        void this.pollSyncedDocuments();
      }
      if (this.expenseRunDate !== todayKey()) { this.expenseRunDate = todayKey(); void this.generateRecurringExpenses(); }
      if (this.state.activePomodoro) {
        if (this.currentTab === "life" || this.currentTab === "diary" || this.currentTab === "records" || this.currentTab === "summary") {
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
    if (this.unloading || !file) return;
    const isFolder = file.extension === undefined;
    if (isFolder || [file.path, oldPath].includes(this.getFoodNutritionPath())) {
      this.foodNutritionEpoch = (this.foodNutritionEpoch || 0) + 1;
      this.foodNutritionCache = null;
    }
    if (isFolder) this.invalidateDailyNoteCache();
    else { this.invalidateDailyNoteCache(file.path); if (oldPath) this.invalidateDailyNoteCache(oldPath); }
    const checkinPath = normalizeFileInput(this.settings.lifeCheckinFile);
    const isCheckinFile = checkinPath && [file.path, oldPath].includes(checkinPath);
    if (isCheckinFile) void this.refreshLifeCheckinOptions();
    const configPath = normalizeFileInput(this.settings.exerciseConfigFile);
    const isConfigFile = configPath && [file.path, oldPath].includes(configPath);
    const expensePath = this.getExpenseConfigPath();
    const isExpenseConfig = expensePath && [file.path, oldPath].includes(expensePath);
    if (isCheckinFile && !isConfigFile && !isExpenseConfig &&
        !(this.getFoodNutritionPath() && [file.path, oldPath].includes(this.getFoodNutritionPath())) &&
        !inferDateKeyFromFile(file) && !inferDateKeyFromFile({ path: oldPath })) return;
    if (!isFolder && !isCheckinFile && !isConfigFile && !isExpenseConfig && !this.isDailyNoteScopedFile(file) && !this.isDailyNoteScopedFile({ path: oldPath })) return;
    for (const [key, draft] of this.diaryDrafts || []) {
      if (!draft.dirty && !draft.saving && !draft.loading && !draft.happinessSaving && !this.isVisibleDiaryDraft(key, draft)) this.diaryDrafts.delete(key);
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
    // Obsidian mobile can scroll an outer drawer rather than contentEl.
    // Keep the scroll position for same-page refreshes, not navigation.
    const page = [this.currentTab, this.currentTab === "records" ? this.recordsTab || "exercise" : this.currentTab === "life" ? this.lifePage || "checkin" : this.currentTab === "calendar" ? this.calendarMetric + ":" + this.calendarPanelMode : ""].join(":");
    const samePage = this.renderedScrollPage?.root === root && this.renderedScrollPage.page === page;
    const scrollPositions = [];
    if (samePage) {
      for (let el = root; el && el !== root.ownerDocument?.body && el !== root.ownerDocument?.documentElement; el = el.parentElement) {
        if (Number.isFinite(el.scrollTop) && (el === root || el.scrollTop > 0 || el.scrollHeight > el.clientHeight)) scrollPositions.push([el, Math.max(0, el.scrollTop)]);
      }
    }
    const restoreScroll = () => {
      for (const [el, top] of scrollPositions) if (el.isConnected !== false && el.scrollTop !== top) el.scrollTop = top;
    };
    this.renderedScrollPage = { root, page };
    if (this.currentTab === "diary" && this.diaryView?.context === this.diaryViewContext(this.diaryDate) && root.contains?.(this.diaryView.section) && this.diaryView.sync()) {
      restoreScroll();
      return;
    }
    this.diaryView = null;
    if (this.currentTab === "records" && this.recordsTab === "expenses" && this.expenseUI?.folder === this.settings.dailyFolder && this.expenseView?.context === this.mealViewContext(this.expenseUI?.date || todayKey()) && root.contains?.(this.expenseView.section)) {
      this.expenseView.sync();
      restoreScroll();
      return;
    }
    this.expenseView = null;
    if (this.currentTab === "records" && this.recordsTab === "meals" && this.mealView?.context === this.mealViewContext(this.mealDate || todayKey()) && root.contains?.(this.mealView.section)) {
      this.mealView.sync();
      restoreScroll();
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
        date: this.currentTab === "tasks" ? this.getTaskDate() : todayKey(),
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
      void this.refreshLifeCheckinOptions();
    }, this.currentTab === "life" ? "is-active" : "");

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
    restoreScroll();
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
    const row = parent.createDiv({ cls: "time-list-create-row time-list-task-date-row" });
    const date = this.getTaskDate();
    const button = row.createEl("button", {
      cls: "time-list-create-button mod-cta",
      attr: {
        type: "button",
        "aria-label": "新建任务",
      },
    });
    appendInlineIcon(button, "plus");
    button.createEl("strong", { text: "新建任务" });
    button.addEventListener("click", () => this.openCreateTaskModal(date));
    const choices = row.createDiv({ cls: "time-list-task-date-switch", attr: { role: "group", "aria-label": "任务日期" } });
    for (const [key, label] of [[shiftDateKey(todayKey(), -1), "昨天"], [todayKey(), "今天"]]) {
      const choice = choices.createEl("button", { text: label, cls: "time-list-task-date-choice" + (date === key ? " is-active" : ""), attr: { type: "button", "aria-pressed": String(date === key) } });
      choice.addEventListener("click", () => this.selectTaskDate(key));
    }
  }

  renderTasks(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-tasks-section" });
    this.renderCreateRow(section);

    const date = this.getTaskDate();
    const today = date === todayKey();
    const tasks = sortTasks(this.state.tasks.filter((task) => task.date === date));
    if (tasks.length === 0) {
      section.createDiv({
        cls: "time-list-empty",
        text: today ? "今天还没有任务。" : "昨天还没有任务。",
      });
      return;
    }

    tasks.forEach((task) => {
      const status = task.status || "pending";
      const item = section.createDiv({
        cls: `time-list-task time-list-task--${status}`,
        attr:{"data-trajectory-target":"task:"+task.id},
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
        addIconButton(actions, "timer", today ? "番茄" : "昨天的任务只能补时长", () => this.startPomodoro(task.id), !today || this.state.activePomodoro ? "is-disabled" : "");
        addIconButton(actions, "check", "结束", () => this.openFinishTaskModal(task.id), "mod-cta");
        addIconButton(actions, "x", "放弃", () => this.abandonTask(task.id));
      } else {
        if (!today && status === "completed") addIconButton(actions, "plus", "补时长", () => this.openAppendTimeModal(task.id));
        addIconButton(actions, "undo-2", "恢复", () => this.reopenTask(task.id));
        addIconButton(actions, "trash-2", "删除", () => this.deleteTask(task.id));
      }
    });
  }


  getSummaryVisualStyle() {
    return ["classic","cats"].includes(this.settings?.summaryVisualStyle)?this.settings.summaryVisualStyle:"cats";
  }

  async setSummaryVisualStyle(value) {
    if(!["classic","cats"].includes(value))return false;
    const previous=this.settings.summaryVisualStyle;
    if(previous===value)return true;
    this.settings.summaryVisualStyle=value;
    try{await this.savePluginData();this.render();return true;}
    catch(error){this.settings.summaryVisualStyle=previous;notice("风格保存失败："+error.message);this.render();return false;}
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
    const review = section.createDiv({ cls: "time-list-daily-review" });
    const header = review.createDiv({ cls: "time-list-review-header" });
    const dateBlock = header.createDiv();
    dateBlock.createDiv({ cls: "time-list-review-eyebrow", text: "DAILY REVIEW / 每日总结" });
    dateBlock.createEl("strong", { cls: "time-list-review-date", text: date.replaceAll("-", ".") });

    const right = header.createDiv({ cls: "time-list-review-header-right" });
    const controls = right.createDiv({ cls: "time-list-review-controls", attr: { role: "group", "aria-label": "学习图表样式" } });
    for (const [key, title] of [["ring", "环形图"], ["bars", "进度条"]]) {
      if(key==="bars")controls.createSpan({cls:"time-list-review-switch-divider",text:"/",attr:{"aria-hidden":"true"}});
      const button = controls.createEl("button", { cls: mode === key ? "is-active" : "", text: title, attr: { type: "button", "aria-pressed": String(mode === key), "aria-label":title } });
      button.addEventListener("click", async () => {
        if (this.settings.summaryChartMode === key) return;
        const old = this.settings.summaryChartMode;
        this.settings.summaryChartMode = key;
        this.render();
        try { await this.savePluginData(); } catch (error) { this.settings.summaryChartMode = old; this.render(); notice(error.message); }
      });
    }
    right.createSpan({ cls: "time-list-review-weekday", text: "星期" + ["日", "一", "二", "三", "四", "五", "六"][parseDateKey(date).getDay()] });
    this.renderSummaryChart(review, chartTasks, totalCompleted, mode);
    const life = this.getLifeRecord(date);
    this.renderSummaryExercise(review, life, this.summaryExercise?.date === date ? this.summaryExercise : null);
    this.renderSummaryMeals(review, life);
    this.renderSummaryExpense(review, this.getDailyExpenseTotal(date), this.expenseSnapshots?.get(date)?.error || this.fileReadError);
  }

  renderReviewHeader(parent, title, icon) {
    const head = parent.createDiv({ cls: "time-list-review-head" });
    const label = head.createDiv({ cls: "time-list-review-label" });
    const cat = {学习:"study",运动:"exercise",饮食:"meals"}[title];
    if(cat&&this.getSummaryVisualStyle()==="cats")label.createSpan({cls:"time-list-review-cat is-"+cat,attr:{"aria-hidden":"true"}});
    else appendInlineIcon(label, icon);
    label.createEl("strong", { text: title });
    return head;
  }

  renderSummaryExercise(parent, life, snapshot) {
    if (snapshot?.error) {
      const warning=parent.createDiv({cls:"time-list-review-section time-list-review-exercise"});
      this.renderReviewHeader(warning,"运动","dumbbell");
      warning.createDiv({cls:"time-list-review-empty",text:"记录读取失败"});
      return;
    }
    const records = snapshot?.records || [];
    const rows = records.length ? records : life.exercise.minutes > 0
      ? [{ project: life.exercise.type || "运动", minutes: life.exercise.minutes }] : [];
    const activity = snapshot?.activity || {};
    if (!rows.length && activity.steps === undefined && activity.calories === undefined && !snapshot?.activityError) return;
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
      const details = exerciseModel.detailLines(record, this.exerciseConfig?.presets?.[record.project]);
      if (details.length) copy.createDiv({ cls: "time-list-review-exercise-detail", text: details.join("；") });
      row.createSpan({ cls: "time-list-review-row-value", text: formatMinutes(record.minutes) });
    }
    const daily = [activity.steps === undefined ? "" : "全天步数 " + activity.steps + " 步", activity.calories === undefined ? "" : "全天活动热量 " + activity.calories + " kcal"].filter(Boolean);
    if (daily.length) box.createDiv({ cls: "time-list-review-exercise-detail time-list-review-activity", text: daily.join(" · ") });
    if(snapshot?.activityError)box.createDiv({cls:"time-list-review-empty",text:"全天活动读取失败"});
  }

  renderSummaryMeals(parent, life) {
    const meals = LIFE_MEALS.filter(([key]) => life.meals[key].source);
    if (!meals.length) return;
    const box = parent.createDiv({ cls: "time-list-review-section time-list-review-meals" });
    this.renderReviewHeader(box, "饮食", "utensils");
    const nutritionRows = this.foodNutritionRows || foodNutrition.defaults();
    for (const [key, label] of meals) {
      const meal = life.meals[key];
      const hasCalories = meal.calories !== undefined;
      const row = box.createDiv({ cls: "time-list-review-meal-row" + (hasCalories ? " has-calories" : "") });
      row.createSpan({ cls: "time-list-review-muted", text: label });
      row.createSpan({ cls: "time-list-review-meal-source", text: lifeMealSourceText(meal.source) });
      const right = row.createDiv({ cls: "time-list-review-meal-right" });
      if (meal.source !== "skip" && meal.food) {
        const food = foodClassification.aggregateFood([meal.food]);
        const reference = foodNutrition.sourceSummary(nutritionRows, food.words, [meal.food]);
        if (reference.sources.length) {
          const chips = right.createDiv({ cls: "time-list-review-nutrient-chips" });
          for (const item of reference.sources) {
            const name = ({维生素C:"维C",维生素A:"维A",维生素D:"维D",膳食纤维:"纤维"})[item.name] || item.name;
            chips.createSpan({ text: name, attr: { title: item.name + "的食物来源参考，不代表实际摄入量", "aria-label": item.name + "来源参考" } });
          }
        }
      }
      right.createSpan({ cls: "time-list-review-meal-quality", text: lifeMealQualityText(meal.quality) });
      if (hasCalories) row.createSpan({ cls: "time-list-review-row-value", text: meal.calories + " kcal", attr: { title: "已记录热量" } });
    }
  }

  renderSummaryExpense(parent, total, error = "") {
    const box = parent.createDiv({ cls: "time-list-review-section time-list-review-expense" });
    const head = this.renderReviewHeader(box, "今日消费", "wallet");
    head.createEl("strong", { cls: "time-list-review-total", text: error ? "读取失败" : typeof total === "number" && Number.isFinite(total) && total >= 0 ? "¥" + total.toFixed(2) : "—", attr: { title: error ? "消费记录无法读取" : total == null ? "当天尚无消费记录" : "今日消费合计" } });
  }

  renderCalendar(wrapper) {
    const section = wrapper.createDiv({ cls: "time-list-section time-list-calendar-section" });
    const metric = this.getCalendarMetric();
    const tabs = section.createDiv({ cls: "time-list-calendar-metric-tabs", attr: { role: "group", "aria-label": "月历类型" } });
    for (const [key, label] of [["study", "学习"], ["exercise", "运动"], ["expenses", "消费"]]) {
      const button = tabs.createEl("button", { text: label, cls: metric === key ? "is-active" : "", attr: { type: "button", "aria-pressed": String(metric === key) } });
      button.addEventListener("click", () => { if (this.getCalendarMetric() === key) return; this.calendarMetric = key; this.render(); });
    }
    if (metric === "study") this.ensureCalendarDataForCurrentView();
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

  diaryViewContext(date) {
    return JSON.stringify([this.diaryDraftKey(date), todayKey(), this.settings.habitFile, this.fileReadError, this.state?.activePomodoro?.taskId, this.state?.activePomodoro?.startedAt]);
  }

  isVisibleDiaryDraft(key, draft) {
    return this.currentTab === "diary" && this.diaryDate && this.diaryDraftKey(this.diaryDate) === key && this.diaryView?.key === key && this.diaryView.draft === draft && this.view?.contentEl?.contains?.(this.diaryView.section);
  }

  renderDiary(wrapper) {
    const date = this.diaryDate;
    const section = wrapper.createDiv({ cls: "time-list-section time-list-diary-section" });
    const card = section.createDiv({ cls: "time-list-summary-card time-list-diary-card" });
    recordDate.render(card,date,"日记",(value)=>{
      if(!isValidLifeDate(value)||value>todayKey())return false;
      this.diaryDate=value;this.render();return true;
    },addIconButton);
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
    const diaryHeading=card.createDiv({cls:"time-list-diary-heading"});
    this.renderDiaryHappiness(card,diaryHeading,date,key,draft);
    const save = diaryHeading.createEl("button", { text: "保存日记", cls: "time-list-diary-action is-save", attr:{type:"button","aria-label":"保存日记"} });
    appendInlineIcon(save,"save");
    const editor = card.createEl("textarea", {
      cls: "time-list-diary-editor",
      attr: { "aria-label": `${date} 日记内容`, placeholder: "记录今天发生的事、感受与想法…" },
    });
    editor.value = draft.text;
    editor.disabled = false;
    const status = card.createDiv({ cls: "time-list-life-hint time-list-diary-error", text: draft.message || "" });
    editor.addEventListener("input", () => {
      draft.text = editor.value;
      draft.dirty = draft.text !== draft.base;
      draft.message = "";
      status.setText("");
    });
    save.disabled = Boolean(draft.saving);
    // Touching save must not blur the textarea while the software keyboard is open.
    save.addEventListener("pointerdown", event => { if (event.pointerType === "touch" && !save.disabled) event.preventDefault(); });
    save.addEventListener("click", async () => {
      if (draft.saving) return;
      const textToSave = draft.text;
      const base = draft.base;
      draft.saving = true;
      save.disabled = true;
      try {
        await this.mutateDailyNote(date, (current) => {
          const currentDiary = parseDiaryRecordBlock(current, date);
          if (currentDiary !== base && currentDiary !== textToSave) {
            throw new Error("日记块已有其他修改，草稿已保留。请打开日记文件核对并合并内容。");
          }
          return replaceDiaryRecordBlock(current, textToSave, date);
        }, true);
        draft.base = textToSave;
        draft.dirty = draft.text !== textToSave;
        draft.message = "";
        status.setText("");
        this.notifyRecord("日记已保存");
      } catch (error) {
        draft.message = `保存失败：${error.message}`;
        status.setText(`保存失败：${error.message}`);
        notice(`日记保存失败：${error.message}`);
      } finally {
        draft.saving = false;
        save.disabled = false;
        if (this.currentTab === "diary" && this.diaryDraftKey(this.diaryDate) === key) this.render();
      }
    });
    // Reuse the exact textarea across normal saves and file refreshes.
    const happinessSignature = () => JSON.stringify([draft.happiness, draft.happinessError, draft.happinessSaving || false]);
    const initialHappiness = happinessSignature();
    this.diaryView = { section, key, draft, context: this.diaryViewContext(date), sync: () => {
      if (this.diaryDrafts.get(key) !== draft || draft.loading || draft.error || happinessSignature() !== initialHappiness) return false;
      if (editor.value !== draft.text) editor.value = draft.text;
      save.disabled = Boolean(draft.saving);
      status.setText(draft.message || "");
      return true;
    } };
  }

  renderDiaryHappiness(parent,heading,date,key,draft) {
    const add=heading.createEl("button",{cls:"time-list-diary-action is-happiness",text:"幸福时刻",attr:{type:"button","aria-label":"记录幸福时刻"}});
    appendInlineIcon(add,"sparkles");
    add.addEventListener("click",()=>{
      new TaskTextModal(this.app,"幸福时刻","记下此刻让你开心的小事…",(value)=>this.saveHappinessMoment(date,key,draft,value),"",true).open();
    });
    add.disabled=!!(draft.happinessSaving||draft.happinessError);
    if(!draft.happinessError&&!draft.happiness?.length)return;
    const card=parent.createDiv({cls:"time-list-happiness-card",attr:{"data-trajectory-target":"happiness"}});
    if(draft.happinessError){card.createDiv({cls:"time-list-life-error",text:draft.happinessError});return;}
    for(const [index,moment] of (draft.happiness||[]).entries()){
      const row=card.createDiv({cls:"time-list-happiness-row"});
      if(moment.time)row.createSpan({cls:"time-list-happiness-time",text:moment.time});
      const item=row.createEl("button",{cls:"time-list-happiness-text",text:moment.text,attr:{type:"button","aria-label":"编辑幸福时刻 "+(index+1),title:"点击编辑，清空可删除"}});
      item.disabled=!!draft.happinessSaving;
      const base=JSON.stringify(draft.happiness);
      item.addEventListener("click",()=>new TaskTextModal(this.app,"编辑幸福时刻（清空可删除）","记下此刻…",value=>this.saveHappinessMoment(date,key,draft,value,index,base),moment.text,true).open());
    }
  }

  async saveHappinessMoment(date,key,draft,value,index=null,base="") {
    const text=String(value||"").replace(/[\r\n]+/g," ").trim();
    if(index===null&&!text)return true;
    if(draft.happinessSaving||key!==this.diaryDraftKey(date))return false;
    draft.happinessSaving=true;
    try {
      let result;
      await this.mutateDailyNote(date,markdown=>{
        const current=parseHappinessRecordBlock(markdown,date);
        if(index===null)current.push({time:dailyEntryTime(date),text});
        else{
          if(JSON.stringify(current)!==base||!current[index])throw Error("幸福时刻已被外部修改，请重新打开日期核对");
          if(text)current[index]={...current[index],text};else current.splice(index,1);
        }
        result=current;
        return replaceHappinessRecordBlock(markdown,current,date);
      },true);
      draft.happiness=result;
      this.notifyRecord(text?"已记录":"已删除");
      return true;
    }catch(error){notice("幸福时刻未保存："+error.message);return false;}
    finally{draft.happinessSaving=false;if(this.currentTab==="diary"&&this.diaryDraftKey(this.diaryDate)===key)this.render();}
  }

  async loadDiaryDraft(date, key, existing = null) {
    if (existing && (existing.dirty || existing.saving || existing.loading || existing.happinessSaving)) return;
    const previousBase = existing?.base;
    const previousHappiness = JSON.stringify(existing?.happiness);
    const canUpdateExisting = () => this.diaryDrafts.get(key) === existing && !existing.dirty && !existing.saving && !existing.happinessSaving && existing.base === previousBase && JSON.stringify(existing.happiness) === previousHappiness;
    try {
      const file = this.findDailyNoteFile(date);
      const markdown = file ? await this.app.vault.read(file) : "";
      const text = parseDiaryRecordBlock(markdown,date);
      let happiness=[],happinessError="";
      try{happiness=parseHappinessRecordBlock(markdown,date);}catch(error){happinessError=error.message;}
      const next = { text, base: text, dirty: false, happiness, happinessError };
      if (existing) { if (canUpdateExisting()) Object.assign(existing, next, { error: "" }); }
      else this.diaryDrafts.set(key, next);
    } catch (error) {
      if (existing) { if (canUpdateExisting()) existing.error = error.message; }
      else this.diaryDrafts.set(key, { error: error.message });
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
      tab.addEventListener("click", () => { this.lifePage = key; this.render(); void this.refreshLifeCheckinOptions(); });
    }
    const checkinPage = section.createDiv({ cls: `time-list-life-page time-list-life-page--checkin${activePage === "checkin" ? " is-active" : ""}` });
    const checkin = checkinPage.createDiv({ cls: "time-list-summary-card time-list-life-checkin" });
    this.renderLifeEntryHeader(checkin, date, draft, (value) => this.selectLifeDate(value));
    const update = (change) => this.updateLifeCheckin(date, change);
    const stateSection = checkin.createDiv({ cls: "time-list-life-state-section" });
    const stateHead = stateSection.createDiv({ cls: "time-list-life-subhead" });
    stateHead.createEl("strong", { text: "作息与状态" });
    const periodButton = stateHead.createEl("button", { cls: "time-list-life-period-toggle" + (record.menstruating ? " is-active" : ""), attr: { type: "button", "aria-label": "经期中", "aria-pressed": String(record.menstruating), title: record.menstruating ? "经期中 · 点击取消" : "点击记录经期" } });
    appendInlineIcon(periodButton, "droplet");
    periodButton.addEventListener("click", () => update((next) => { next.menstruating = !next.menstruating; }));
    const states = stateSection.createDiv({ cls: "time-list-life-states" });
    this.renderSleepCheckin(states, date, record);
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
    const add = habitActions.createEl("button", { cls: checkinFile ? "time-list-life-add time-list-life-edit-file" : "time-list-life-add", attr: { type: "button", "aria-label": checkinFile ? "编辑打卡文件" : "添加打卡项" } });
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

  sleepRecordForDate(date) {
    return this.lifeDrafts.get(this.diaryDraftKey(date)) || this.getLifeRecord(date);
  }

  recordSleepTap(kind, now = new Date()) {
    const date = toDateKey(now);
    const time = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    const target = kind === "sleepTime" ? sleepCheckinDate(now) : date;
    const record = this.sleepRecordForDate(target);
    const nextTime = record[kind] ? "" : time;
    if (kind === "sleepTime" && nextTime && target === date && record.wakeTime && time > record.wakeTime) {
      notice("今天已经记录起床，下一晚睡觉请在今晚记录。");
      return;
    }
    if (kind === "wakeTime" && nextTime && record.sleepTime && timeToMinutes(record.sleepTime) < 12 * 60 && time < record.sleepTime) {
      notice("起床时间不能早于当天睡觉时间，请核对记录。");
      return;
    }
    return this.updateLifeCheckin(target, (next) => {
      next[kind] = nextTime;
      // Explicit legacy flags are retained unless the user replaces that exact record.
      next[kind === "sleepTime" ? "lateNight" : "earlyRise"] = null;
    });
  }

  renderSleepCheckin(states, date, record) {
    const live = date === todayKey();
    const target = live ? sleepCheckinDate(new Date()) : date;
    const sleepRecord = target === date ? record : this.sleepRecordForDate(target);
    const row = states.createDiv({ cls: "time-list-life-choice-row time-list-life-sleep-checkin", attr: { role: "group", "aria-label": "睡眠记录","data-trajectory-target":"sleep" } });
    const heading = row.createDiv({ cls: "time-list-life-sleep-heading" });
    heading.createSpan({ cls: "time-list-life-choice-label", text: "睡眠" });
    const duration = getSleepMinutes(record.sleepTime, record.wakeTime);
    if (duration) heading.createSpan({ cls: "time-list-life-sleep-duration", text: formatCompactMinutes(duration), attr: { title: "睡觉与起床两次记录之间的时长" } });
    const buttons = row.createDiv({ cls: "time-list-life-sleep-buttons" });
    for (const [kind, label, icon, value] of [["sleepTime", "睡觉", "moon", sleepRecord.sleepTime], ["wakeTime", "起床", "sunrise", record.wakeTime]]) {
      const day = kind === "sleepTime" ? target : date;
      const button = buttons.createEl("button", { cls: "time-list-life-chip" + (value ? " is-active" : ""), attr: { type: "button", "aria-label": label, title: live ? (value ? "点击撤销记录" : "点击记录当前时间") : "点击补记或修改时间" } });
      appendInlineIcon(button, icon);
      button.createSpan({ text: label + (value ? " " + value : "") });
      button.addEventListener("click", () => {
        if (live) return this.recordSleepTap(kind);
        new TaskTextModal(this.app, "补记" + label + "时间", (value ? "已记录 " + value + "；" : "") + "输入 HH:mm，留空清除", async (raw) => {
          const time = raw.trim();
          if (time && !normalizeEntryTime(time)) { notice("请输入 24 小时制时间，如 22:30"); return; }
          await this.updateLifeCheckin(day, (next) => { if (time || next[kind]) { next[kind] = time; next[kind === "sleepTime" ? "lateNight" : "earlyRise"] = null; } });
        }).open();
      });
    }
    if (target !== date && record.sleepTime) row.createSpan({ cls: "time-list-life-sleep-note", text: "昨晚 " + record.sleepTime + (record.wakeTime ? " – " + record.wakeTime : "") });
    if (target !== date) {
      const pending = this.lifeDrafts.get(this.diaryDraftKey(target));
      if (pending?.error) {
        const retry = row.createEl("button", { cls: "time-list-life-sleep-retry", text: "睡觉时间未保存 · 重试", attr: { type: "button", title: pending.error } });
        retry.addEventListener("click", () => this.saveLifeCheckin(target, this.diaryDraftKey(target), pending));
      }
    }
  }

  renderLifeEntryHeader(checkin, date, draft, selectDate, kind = "打卡") {
    const today = todayKey();
    const lifeKey = this.diaryDraftKey(date);
    const head = checkin.createDiv({ cls: "time-list-life-heading" });
    if (kind !== "饮食" && draft?.error) {
      const status = head.createDiv({ cls: "time-list-life-save-status is-error", attr: { role: "status", "aria-live": "polite" } });
      appendInlineIcon(status, "circle-alert");
      status.createSpan({ text: "未保存" });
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
    const dateHeader = recordDate.render(section, date, "饮食", (value) => {
      if (!isValidLifeDate(value) || value > todayKey()) return false;
      this.mealDate = value === todayKey() ? "" : value;
      this.render();
      return true;
    }, addIconButton);
    const head = dateHeader.createDiv({ cls: "time-list-meal-date-status" });
    const checkin = section.createDiv({ cls: "time-list-summary-card time-list-life-checkin" });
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
    const hourPicker=recordHourPicker.create(section,appendInlineIcon);
    for (const [key, label] of LIFE_MEALS) {
      const row = meals.createDiv({ cls: "time-list-life-meal time-list-meal-fixed", attr: { role: "group", "aria-label": label,"data-trajectory-target":key } });
      const heading = row.createDiv({ cls: "time-list-meal-heading" });
      heading.createEl("strong", { text: label });
      const repeat = heading.createEl("button", { cls: "time-list-meal-repeat", text: "同上次", attr: { type: "button", "aria-label": label + "同上次" } });
      repeat.addEventListener("click", () => {
        const previous = this.getPreviousMeal(date, key);
        if (previous) return update((next) => {
          const current = next.meals[key];
          next.meals[key] = {source:previous.source,quality:previous.quality,...(previous.food?{food:previous.food}:{}),...(current.hour?{hour:current.hour}:{}),...(current.calories!==undefined?{calories:current.calories}:{})};
        });
      });
      const group = (name, options, field, onChange) => {
        const line = row.createDiv({ cls: "time-list-meal-choice-line"+(field==="quality"?" time-list-meal-quality-choices":""), attr: { role: "group", "aria-label": name } });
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
        if (!meal.source || meal.source === "skip") { meal.quality = ""; delete meal.calories; delete meal.food; delete meal.hour; }
      }));
      const qualityButtons = group(label + "感受", LIFE_MEAL_QUALITIES, "quality", (value) => {
        const meal = getRecord().meals[key];
        if (!meal.source || meal.source === "skip") return;
        return update((next) => { next.meals[key].quality = next.meals[key].quality === value ? "" : value; });
      });
      const optional = row.createDiv({ cls: "time-list-meal-optional" });
      const food = optional.createEl("input", { attr: { type: "text", placeholder: "吃了什么（选填）", "aria-label": label + "内容" } });
      const hour = hourPicker(optional,label+"时间","约"+({breakfast:"08",lunch:"12",dinner:"18"}[key])+"时",value=>{
        if (!getRecord().meals[key].source || getRecord().meals[key].source === "skip") return;
        return update(next=>{if(value)next.meals[key].hour=value;else delete next.meals[key].hour;});
      });
      food.addEventListener("change", () => {
        const value = normalizeMealFood(food.value);
        if (!getRecord().meals[key].source || getRecord().meals[key].source === "skip") return;
        return update((next) => { if (value) next.meals[key].food = value; else delete next.meals[key].food; });
      });
      controls.push({ key, repeat, sourceButtons, qualityButtons, food, hour });
    }
    const snacks = meals.createDiv({cls:"time-list-life-meal time-list-meal-fixed time-list-snacks",attr:{role:"group","aria-label":"加餐","data-trajectory-target":"snacks"}});
    const snackHead=snacks.createDiv({cls:"time-list-meal-heading"});
    snackHead.createEl("strong",{text:"加餐"});
    const snackForm=snacks.createDiv({cls:"time-list-snack-form"});
    const snackFood=snackForm.createEl("input",{attr:{type:"text",placeholder:"水果、零食…", "aria-label":"加餐内容"}});
    const snackHour=hourPicker(snackForm,"加餐时间");
    const currentHour=new Date().getHours();
    snackHour.setValue(date===todayKey()&&currentHour>=7&&currentHour<=21?pad2(currentHour):"");
    const snackAdd=snackForm.createEl("button",{cls:"time-list-snack-add",attr:{type:"button","aria-label":"添加加餐"}});
    appendInlineIcon(snackAdd,"plus");
    const addSnack=()=>{
      const food=normalizeMealFood(snackFood.value),hour=normalizeMealHour(snackHour.value);
      if(!food)return;
      snackFood.value="";
      return update(next=>next.snacks.push({food,hour}));
    };
    snackAdd.addEventListener("click",addSnack);
    snackFood.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.isComposing){event.preventDefault();addSnack();}});
    const snackList=snacks.createDiv({cls:"time-list-snack-list"});
    let snackSignature="";

    const health = checkin.createDiv({ cls: "time-list-meal-health" });
    const water = health.createDiv({ cls: "time-list-meal-health-card", attr: { role: "group", "aria-label": "喝水","data-trajectory-target":"water" } });
    const waterHead = water.createDiv({ cls: "time-list-meal-heading" });
    waterHead.createEl("strong", { text: "喝水" });
    const waterTotal = waterHead.createSpan({ cls: "time-list-meal-health-total" });
    const waterActions = water.createDiv({ cls: "time-list-meal-health-actions" });
    for (const ml of [150, 350, 550]) {
      waterActions.createEl("button", { cls: "time-list-meal-health-button", text: "+" + ml + " mL", attr: { type: "button", "aria-label": "喝水 " + ml + " mL" } }).addEventListener("click", () => update((next) => {
        next.waterEntries.push({ ml, time: dailyEntryTime(date) });
      }));
    }
    const undoWater = waterActions.createEl("button", { cls: "time-list-meal-health-undo", attr: { type: "button", "aria-label": "撤销上次喝水" } });
    appendInlineIcon(undoWater, "undo-2");
    undoWater.addEventListener("click", () => { if (getRecord().waterEntries.length) return update((next) => { next.waterEntries.pop(); }); });
    const bowel = health.createDiv({ cls: "time-list-meal-health-card", attr: { role: "group", "aria-label": "排便","data-trajectory-target":"bowel" } });
    const bowelHead = bowel.createDiv({ cls: "time-list-meal-heading" });
    bowelHead.createEl("strong", { text: "排便" });
    const bowelTotal = bowelHead.createSpan({ cls: "time-list-meal-health-total" });
    const bowelActions = bowel.createDiv({ cls: "time-list-meal-health-actions" });
    bowelActions.createEl("button", { cls: "time-list-meal-health-button", text: "记录一次", attr: { type: "button", "aria-label": "记录一次排便" } }).addEventListener("click", () => update((next) => { next.bowelTimes.push(dailyEntryTime(date)); }));
    const undoBowel = bowelActions.createEl("button", { cls: "time-list-meal-health-undo", attr: { type: "button", "aria-label": "撤销上次排便" } });
    appendInlineIcon(undoBowel, "undo-2");
    undoBowel.addEventListener("click", () => { if (getRecord().bowelTimes.length) return update((next) => { next.bowelTimes.pop(); }); });

    const sync = () => {
      const record = getRecord();
      const draft = this.lifeDrafts.get(lifeKey);
      waterTotal.setText(record.waterEntries.reduce((sum, item) => sum + item.ml, 0) + " mL");
      bowelTotal.setText(record.bowelTimes.length + " 次");
      undoWater.disabled = !record.waterEntries.length;
      undoBowel.disabled = !record.bowelTimes.length;
      status.setText(draft?.error ? "未保存" : "");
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
        item.repeat.setAttribute?.("title", previous ? [lifeMealSourceText(previous.source), lifeMealQualityText(previous.quality), previous.food].filter(Boolean).join(" · ") : "暂无可沿用的历史记录");
        item.food.disabled = item.hour.button.disabled = !enabled;
        if(!enabled)item.hour.close();
        // Never overwrite a field while the user is typing. The native change event saves it on blur.
        if (item.food.ownerDocument?.activeElement !== item.food) item.food.value = meal.food || "";
        item.hour.setValue(meal.hour || "");
      }
      const signature=JSON.stringify(record.snacks);
      if(signature!==snackSignature){
        snackSignature=signature;snackList.empty();
        record.snacks.forEach((snack,index)=>{
          const row=snackList.createDiv({cls:"time-list-snack-row"});
          row.createSpan({cls:"time-list-snack-time",text:snack.hour?snack.hour+"时":""});
          row.createSpan({cls:"time-list-snack-food",text:snack.food});
          const remove=row.createEl("button",{cls:"time-list-snack-remove",attr:{type:"button","aria-label":"删除加餐 "+(index+1)}});
          appendInlineIcon(remove,"trash-2");
          remove.addEventListener("click",()=>{if(JSON.stringify(getRecord().snacks)===signature)return update(next=>next.snacks.splice(index,1));});
        });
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
    this.renderLifeCombinedTrend(quickStats, days);
    const lateSleepDates = new Set(summary.lateSleepDates);
    const panel = parent.createDiv({ cls: "time-list-life-chart-panel time-list-life-chart-panel--checkins", attr: { role: "group", "aria-label": "打卡图表" } });
    const calendar = panel.createDiv({ cls: "time-list-life-calendar-chart" });
    const head = calendar.createDiv({ cls: "time-list-life-subhead" });
    head.createEl("strong", { text: "打卡日历" });
    head.createSpan({ cls: "time-list-life-chart-note time-list-life-calendar-streak", text: `连续记录 ${streak} 天` });
    const grid = calendar.createDiv({ cls: "time-list-life-calendar-grid", attr: { role: "group", "aria-label": "点击日期查看或补记" } });
    for (const weekday of WEEKDAY_SHORT) grid.createSpan({ cls: "time-list-life-weekday", text: weekday, attr: { "aria-hidden": "true" } });
    const offset = (parseDateKey(days[0].date).getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) grid.createSpan({ attr: { "aria-hidden": "true" } });
    for (const day of days) {
      const selectedEmotion = LIFE_EMOTION_OPTIONS.find(([key]) => key === day.emotions[0]);
      const legacyLabel = lifeMoodText(day.legacyMood);
      const legacyIcon = { high: "joy", calm: "satisfaction", medium: "neutral", anxious: "anxiety", irritable: "anger", sad: "sadness", low: "disappointment" }[day.legacyMood];
      const icon = selectedEmotion?.[0] || legacyIcon;
      const lateNight = !day.future && lateSleepDates.has(day.date);
      const label = `${day.date}，${day.future ? "尚未到来" : day.hasRecord ? "有记录，点击查看" : "未记录，点击补记"}${lateNight ? "，熬夜" : ""}`;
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
      button.createSpan({ cls: "time-list-life-calendar-number" + (lateNight ? " is-late-night" : ""), text: String(Number(day.date.slice(8))) });
      button.disabled = day.future;
      button.addEventListener("click", () => this.selectLifeDate(day.date, true));
    }
    // The current-month checklist must follow the same configured options as
    // the daily check-in panel, rather than showing retired built-in habits.
    // Historical months still show actual recorded legacy counts.
    const currentMonth = this.lifeMonth === monthKey(today);
    const configured = normalizeDailyCheckins(this.getLifeCheckinOptions());
    const history = currentMonth ? [] : Object.keys(summary.checkinCounts);
    const rows = normalizeDailyCheckins([...configured, ...history])
      .map(label => ({ label, count: summary.checkinCounts[label] || 0 }));
    if (!currentMonth) {
      const shown = new Set(rows.map(row=>row.label));
      const legacy = [
        { label:"运动", count:summary.exerciseDays },
        { label:"泡脚", count:summary.footBathDays },
      ];
      for(const row of legacy)if(row.count>0&&!shown.has(row.label))rows.push(row);
    }
    const ranking = panel.createDiv({ cls: "time-list-life-bar-chart" });
    ranking.createEl("strong", { text: "打卡天数" });
    const elapsedDays = days.filter(day => !day.future).length;
    const maximum = Math.max(1, elapsedDays);
    for (const row of rows) {
      const bar = ranking.createDiv({ cls: `time-list-life-chart-bar-row${row.warning ? " is-warning" : ""}` });
      bar.createSpan({ cls: "time-list-life-chart-bar-label", text: row.label });
      const track = bar.createDiv({ cls: "time-list-life-chart-bar-track", attr: { role: "img", "aria-label": `${row.label} ${row.count} 天`, title: `${row.count} / ${elapsedDays} 天` } });
      track.createDiv({ cls: "time-list-life-chart-bar-fill", attr: { style: `width:${Math.min(100, row.count / maximum * 100)}%` } });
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

  renderLifeCombinedTrend(parent, days) {
    const chart = parent.createDiv({ cls: "time-list-life-combined-trend" });
    const heading = chart.createDiv({ cls: "time-list-life-combined-heading" });
    heading.createEl("strong", { text: "作息与精力" });
    const legend = heading.createDiv({ cls: "time-list-life-combined-legend" });
    for (const [key, label] of [["sleep", "昨晚入睡"], ["wake", "起床"], ["energy", "精力"]]) {
      const item = legend.createSpan({ cls: "time-list-life-combined-key time-list-life-combined-" + key });
      item.createSpan({ cls: "time-list-life-combined-swatch", attr: { "aria-hidden": "true" } });
      item.createSpan({ text: label });
    }
    if (!days.some(day => day.sleepTime || day.wakeTime || day.energy !== null)) {
      chart.createDiv({ cls: "time-list-life-chart-empty", text: "本月还没有作息与精力记录" });
      return;
    }
    chart.createDiv({ cls: "time-list-life-combined-svg" }).innerHTML = renderLifeCombinedTrendSvg(days);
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

  refreshLifeCheckinOptions() {
    this.lastLifeCheckinRefreshAt = Date.now();
    if (!normalizeFileInput(this.settings.lifeCheckinFile)) return Promise.resolve();
    this.lifeCheckinRefreshRequested = true;
    if (this.lifeCheckinRefreshPromise) return this.lifeCheckinRefreshPromise;
    const operation = this.queueFileOperation(async () => {
      while (this.lifeCheckinRefreshRequested) {
        this.lifeCheckinRefreshRequested = false;
        const before = JSON.stringify([this.lifeCheckinSourcePath, this.fileDailyCheckins, this.lifeCheckinFileError]);
        await this.loadLifeCheckinOptions();
        const after = JSON.stringify([this.lifeCheckinSourcePath, this.fileDailyCheckins, this.lifeCheckinFileError]);
        if (before !== after && this.currentTab === "life") this.render();
      }
    });
    const pending = operation.catch(error => console.warn("Life check-in configuration refresh failed", error)).finally(() => {
      if (this.lifeCheckinRefreshPromise === pending) this.lifeCheckinRefreshPromise = null;
    });
    this.lifeCheckinRefreshPromise = pending;
    return pending;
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
        this.notifyRecord("已记录");
      } catch (error) {
        draft.error = error.message;
      } finally {
        draft.saving = false;
        this.render();
      }
    })();
    return draft.pending;
  }

  notifyRecord(message) {
    this.recordNotice?.hide?.();
    this.recordNotice = new Notice(message, 1600);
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
    if (mode === "bars" && chartTasks.length) head.createEl("strong", { cls: "time-list-review-total", text: formatCompactMinutes(totalCompleted) });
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

  getCalendarMetric() {
    return ["exercise", "expenses"].includes(this.calendarMetric) ? this.calendarMetric : "study";
  }

  renderSummaryCalendar(parent) {
    const metric = this.getCalendarMetric();
    const card = parent.createDiv({ cls: "time-list-summary-card time-list-calendar-card" });
    const isTimelineView = metric === "study" && this.calendarPanelMode === "timeline";
    const isAnalysisView = metric !== "study" && this.recordCalendarModes?.[metric] === "analysis";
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
    appendInlineIcon(title, isTimelineView ? "history" : isAnalysisView ? "chart-column" : "calendar");
    title.createEl("strong", {
      text: isTimelineView ? formatCalendarDetailTitle(this.summaryFocusDate) : formatMonthTitle(this.summaryMonth),
    });
    const right = toolbar.createDiv({ cls: "time-list-inline-actions" });
    if (metric === "study") addIconButton(
      right,
      isTimelineView ? "calendar" : "history",
      isTimelineView ? "切换到日历" : "切换到今日轨迹",
      () => {
        this.calendarPanelMode = isTimelineView ? "month" : "timeline";
        this.render();
      }
    );
    if(metric!=="study")addIconButton(right,isAnalysisView?"calendar":"chart-column",isAnalysisView?"切换到月历":"切换到分析",()=>{
      (this.recordCalendarModes ||= {})[metric]=isAnalysisView?"month":"analysis";this.render();
    });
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

    if (metric !== "study") {
      if(isAnalysisView)this.renderRecordAnalysis(card,metric);else this.renderRecordMonth(card, metric);
      return;
    }

    const weekHead = card.createDiv({ cls: "time-list-calendar-weekhead" });
    WEEKDAY_SHORT.forEach((day) => {
      weekHead.createDiv({ cls: "time-list-calendar-weekday", text: day });
    });

    const grid = card.createDiv({ cls: "time-list-calendar-grid" });
    const dates = getDatesInMonth(this.summaryMonth);
    renderMonthLeadingBlanks(grid,dates);
    const summaries = summarizeTasksByDate(this.getCalendarTasksForDates(dates));
    const maxMinutes = Math.max(0, ...dates.map((date) => summaries.get(date)?.trackedMinutes || 0));

    dates.forEach((date) => {
      const summary = summaries.get(date) || buildEmptyDateSummary();
      const cell = grid.createDiv({
        cls: [
          "time-list-calendar-cell",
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

  renderRecordAnalysis(parent,metric){
    const dates=getDatesInMonth(this.summaryMonth).filter(date=>date<=todayKey());
    const body=parent.createDiv({cls:"time-list-record-analysis"});
    const money=cents=>"¥"+expenseModel.formatCents(cents);
    const decimal=value=>String(Math.round(value*10)/10);
    const section=(title,icon,value="")=>{const box=body.createDiv({cls:"time-list-record-analysis-section"});const head=this.renderReviewHeader(box,title,icon);if(value)head.createEl("strong",{cls:"time-list-record-analysis-head-value",text:value});return box;};
    const note=(box,text)=>box.createDiv({cls:"time-list-record-analysis-note",text});
    const mini=(box,rows)=>{
      if(!rows.length)return;
      const grid=box.createDiv({cls:"time-list-record-analysis-mini"});
      for(const [label,value] of rows){const item=grid.createDiv();item.createEl("strong",{text:value});item.createSpan({text:label});}
    };
    const color=(row,i,colors)=>colors?colors(row,i):PIE_COLORS[i%PIE_COLORS.length];
    const ring=(box,rows,total,center,caption,formatter,colors,changes)=>{
      if(!rows.length||total<=0){note(box,"暂无记录");return;}
      const layout=box.createDiv({cls:"time-list-record-analysis-ring-layout"});
      let offset=0;
      const stops=rows.map((row,i)=>{const from=offset;offset+=total>0?row.value/total*100:0;return color(row,i,colors)+" "+from+"% "+offset+"%";});
      const graphic=layout.createDiv({cls:"time-list-record-analysis-ring",attr:{role:"img","aria-label":rows.map(row=>row.label+" "+formatter(row)).join("，")}});
      graphic.createDiv({cls:"time-list-record-analysis-ring-disc",attr:{style:"background:conic-gradient("+stops.join(",")+")"}});
      const middle=graphic.createDiv({cls:"time-list-record-analysis-ring-center"});
      middle.createEl("strong",{text:center});middle.createSpan({text:caption});
      const list=layout.createDiv({cls:"time-list-record-analysis-ring-legend"});
      rows.forEach((row,i)=>{
        const item=list.createDiv({cls:"time-list-record-analysis-legend-row"});
        item.createSpan({cls:"time-list-record-analysis-dot",attr:{style:"background:"+color(row,i,colors)}});
        item.createSpan({cls:"time-list-record-analysis-legend-label",text:row.label});
        const value=item.createDiv({cls:"time-list-record-analysis-legend-value"});
        value.createEl("strong",{text:formatter(row)+" · "+formatPercent(row.value,total)});
        if(changes?.has(row.label)){
          const delta=changes.get(row.label);
          value.createSpan({cls:"time-list-expense-category-change"+(delta>0?" is-up":delta<0?" is-down":""),text:(delta>0?"+":delta<0?"−":"")+money(Math.abs(delta)),attr:{title:"与上月同期已记金额比较"}});
        }
      });
    };
    const trend=(box,daily,peak,formatter,stacked=false)=>{
      if(!daily.some(day=>day.amount!==null)){note(box,"暂无记录");return;}
      const detail=note(box,"点击日期查看记录");
      const plot=box.createDiv({cls:"time-list-record-analysis-trend",attr:{style:"--day-count:"+daily.length}});
      daily.forEach((day,i)=>{
        const label=day.date+" · "+(day.error?"读取失败":day.amount===null?"无记录":formatter(day.amount));
        const item=plot.createEl("button",{cls:"time-list-record-analysis-day"+(day.error?" is-error":day.amount===null?" is-missing":""),attr:{type:"button",title:label,"aria-label":label}});
        const barBox=item.createDiv({cls:"time-list-record-analysis-day-track"});
        if(day.amount!==null){
          const fill=barBox.createDiv({cls:"time-list-record-analysis-day-fill",attr:{style:"height:"+(peak?day.amount/peak*100:0)+"%"}});
          if(day.amount>0){
            if(stacked){fill.createDiv({cls:"is-variable",attr:{style:"flex:"+day.variable}});fill.createDiv({cls:"is-fixed",attr:{style:"flex:"+day.fixed}});}
            else fill.createDiv({cls:"is-variable",attr:{style:"flex:1"}});
          }else fill.addClass("is-zero");
        }else if(day.error)barBox.createSpan({text:"!"});
        item.createSpan({text:i===0||((i+1)%5===0&&daily.length-i>2)||i===daily.length-1?String(i+1):""});
        item.addEventListener("click",()=>detail.setText(label+(stacked&&day.amount!==null?" · 固定 "+money(day.fixed):"")));
      });
    };
    // Full-month vertical columns with a readable duration scale on the right.
    const sportBars=(box,daily)=>{
      const points=daily.map((day,index)=>({index,date:day.date,value:day.minutes})).filter(day=>Number.isFinite(day.value)&&day.value>0);
      const max=Math.max(0,...points.map(day=>day.value));
      const interval=[5,10,15,20,30,45,60,90,120,180,240,360,480].find(value=>value>=max/3)||Math.ceil(max/180)*60;
      const peak=interval*3;
      if(!points.length)note(box,"暂无运动记录");
      const left=8,right=288,top=22,bottom=125,width=330;
      const cell=(right-left)/Math.max(1,daily.length),barWidth=Math.max(2,cell*.72);
      const x=index=>left+(index+.5)*cell,y=value=>bottom-(bottom-top)*value/peak,n=value=>Number(value.toFixed(2));
      const axis=[0,interval,interval*2,peak].map(value=>'<line class="time-list-sport-grid" x1="'+left+'" x2="'+right+'" y1="'+n(y(value))+'" y2="'+n(y(value))+'"/><text class="time-list-sport-axis-text" x="'+(right+6)+'" y="'+n(y(value)+3)+'">'+(value?formatCompactMinutes(value):"0")+'</text>').join("");
      const dates=daily.map((_,i)=>i===0||(i+1)%5===0&&daily.length-i>2||i===daily.length-1?'<text class="time-list-sport-axis-text" text-anchor="middle" x="'+n(x(i))+'" y="141">'+(i+1)+'</text>':"").join("");
      const bars=points.map(point=>{const h=bottom-y(point.value),label=point.date+" · "+formatCompactMinutes(point.value);return '<rect class="time-list-sport-column" data-sport-index="'+point.index+'" role="button" tabindex="0" aria-pressed="false" aria-label="'+label+'" x="'+n(x(point.index)-barWidth/2)+'" y="'+n(y(point.value))+'" width="'+n(barWidth)+'" height="'+n(h)+'" rx="'+n(Math.min(barWidth/2,h/2))+'"><title>'+label+'</title></rect>';}).join("");
      const chart=box.createDiv({cls:"time-list-record-analysis-sport-chart"});
      chart.innerHTML='<svg viewBox="0 0 '+width+' 149" role="img" aria-label="整月每日运动时长柱状图">'+axis+bars+dates+'<text class="time-list-sport-selected-label" visibility="hidden" text-anchor="middle"></text></svg>';
      const selected=chart.querySelector?.(".time-list-sport-selected-label"),columns=chart.querySelectorAll?.("[data-sport-index]")||[];
      for(const bar of columns){
        const index=Number(bar.getAttribute("data-sport-index")),point=points.find(p=>p.index===index);
        const select=()=>{
          if(!point||!selected)return;
          for(const item of columns){item.classList?.toggle("is-selected",item===bar);item.setAttribute("aria-pressed",String(item===bar));}
          selected.textContent=formatCompactMinutes(point.value);
          selected.setAttribute("x",String(n(Math.max(16,Math.min(right-10,x(point.index))))));
          selected.setAttribute("y",String(n(y(point.value)-5)));
          selected.setAttribute("visibility","visible");
        };
        bar.addEventListener("click",select);bar.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();select();}});
      }
    };
    // Plot recorded water amounts on their real calendar dates. Dashed links
    // merely connect separated observations; missing days never receive points.
    const waterLine=(box,daily)=>{
      const points=daily.map((day,index)=>({index,date:day.date,value:day.amount})).filter(day=>Number.isFinite(day.value)&&day.value>=0);
      const last=points.at(-1);
      const detail=note(box,last?last.date+" · "+last.value+" mL":"暂无饮水记录");
      const max=Math.max(0,...points.map(p=>p.value)),step=max<=500?100:max<=2000?250:500,peak=Math.max(step,Math.ceil(max/step)*step);
      const left=34,right=320,top=11,bottom=105,width=330;
      const x=i=>left+(right-left)*i/Math.max(1,daily.length-1),y=v=>bottom-(bottom-top)*v/peak;
      const n=value=>Number(value.toFixed(2));
      const axis=[0,peak/2,peak].map(v=>'<line class="time-list-water-grid" x1="'+left+'" x2="'+right+'" y1="'+n(y(v))+'" y2="'+n(y(v))+'"/><text class="time-list-water-axis-text" x="'+(left-5)+'" y="'+n(y(v)+3)+'" text-anchor="end">'+Math.round(v)+'</text>').join("");
      const dates=daily.map((_,i)=>i===0||((i+1)%5===0&&daily.length-i>2)||i===daily.length-1?'<text class="time-list-water-axis-text" text-anchor="middle" x="'+n(x(i))+'" y="121">'+(i+1)+'</text>':"").join("");
      const links=points.slice(1).map((point,i)=>{const prev=points[i];return '<line class="time-list-water-line'+(point.index-prev.index>1?' is-gap':'')+'" x1="'+n(x(prev.index))+'" y1="'+n(y(prev.value))+'" x2="'+n(x(point.index))+'" y2="'+n(y(point.value))+'"/>';}).join("");
      const dots=points.map(p=>'<circle class="time-list-water-point" data-water-index="'+p.index+'" tabindex="0" role="button" aria-label="'+p.date+' · '+p.value+' mL" cx="'+n(x(p.index))+'" cy="'+n(y(p.value))+'" r="3.2"><title>'+p.date+' · '+p.value+' mL</title></circle>').join("");
      const chart=box.createDiv({cls:"time-list-record-analysis-water-line"});
      chart.innerHTML='<svg viewBox="0 0 '+width+' 128" role="img" aria-label="整月饮水量折线图，缺失日期没有数据点">'+axis+dates+links+dots+'</svg>';
      for(const dot of chart.querySelectorAll?.("[data-water-index]")||[]){
        const index=Number(dot.getAttribute("data-water-index")),point=points.find(p=>p.index===index);
        const select=()=>{if(point)detail.setText(point.date+" · "+point.value+" mL");};
        dot.addEventListener("click",select);dot.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();select();}});
      }
    };
    const cumulative=(box,comparison)=>{
      if(!comparison.days){note(box,"暂无可对比日期");return;}
      const legend=box.createDiv({cls:"time-list-expense-compare-legend"});
      for(const [key,label,result] of [["current","本月",comparison.current],["previous","上月",comparison.previous]]){
        const chip=legend.createDiv({cls:"is-"+key});
        chip.createSpan({text:label});
        chip.createEl("strong",{text:result.days?money(result.total):"—"});
      }
      if(comparison.comparable){
        const change=comparison.delta;
        note(box,"1—"+comparison.days+" 日已记消费 · "+(change>0?"多 "+money(change):change<0?"少 "+money(-change):"持平"));
      }else note(box,"1—"+comparison.days+" 日 · "+(comparison.current.errors||comparison.previous.errors?"有记录读取失败，暂不比较":"记录不足，暂不比较"));
      const all=[...comparison.currentSeries,...comparison.previousSeries].filter(point=>Number.isFinite(point.amount));
      if(!all.length)return;
      const peak=Math.max(0,...all.map(point=>point.amount));
      const target=Math.max(100,peak/3),magnitude=10**Math.floor(Math.log10(target));
      const step=([1,2,2.5,5,10].find(v=>v*magnitude>=target)||10)*magnitude,ceiling=step*3;
      const left=39,right=320,top=10,bottom=110,width=330;
      const x=i=>left+(right-left)*i/Math.max(1,comparison.days-1),y=v=>bottom-(bottom-top)*v/ceiling,n=v=>Number(v.toFixed(2));
      const axis=[0,step,step*2,ceiling].map(v=>'<line class="time-list-water-grid" x1="'+left+'" x2="'+right+'" y1="'+n(y(v))+'" y2="'+n(y(v))+'"/><text class="time-list-water-axis-text" x="'+(left-5)+'" y="'+n(y(v)+3)+'" text-anchor="end">'+(v>=1000000?(Math.round(v/10000)/100)+"万":Math.round(v/100))+'</text>').join("");
      const ticks=Array.from({length:comparison.days},(_,i)=>i===0||((i+1)%5===0&&comparison.days-i>2)||i===comparison.days-1?'<text class="time-list-water-axis-text" text-anchor="middle" x="'+n(x(i))+'" y="127">'+(i+1)+'</text>':"").join("");
      const series=(points,key)=>{
        const valid=points.filter(p=>Number.isFinite(p.amount));
        const links=valid.slice(1).map((point,i)=>{const prev=valid[i];return '<line class="time-list-expense-compare-line is-'+key+(point.index-prev.index>1?' is-gap':'')+'" x1="'+n(x(prev.index))+'" y1="'+n(y(prev.amount))+'" x2="'+n(x(point.index))+'" y2="'+n(y(point.amount))+'"/>';}).join("");
        const dots=valid.map(p=>'<circle class="time-list-expense-compare-dot is-'+key+'" cx="'+n(x(p.index))+'" cy="'+n(y(p.amount))+'" r="2.6"><title>'+p.date+' · '+money(p.amount)+'</title></circle>').join("");
        return links+dots;
      };
      const chart=box.createDiv({cls:"time-list-expense-cumulative-chart"});
      chart.innerHTML='<svg viewBox="0 0 '+width+' 134" role="img" aria-label="本月与上月同期累计已记录消费，未记录日期不绘制点">'+axis+ticks+series(comparison.previousSeries,"previous")+series(comparison.currentSeries,"current")+'</svg>';
      const hasGap=series=>{const valid=series.filter(point=>point.amount!==null);return valid.some((point,i)=>i>0&&point.index-valid[i-1].index>1);};
      if(hasGap(comparison.currentSeries)||hasGap(comparison.previousSeries))box.createDiv({cls:"time-list-record-analysis-note",text:"虚线为未记录日期间隔"});
    };
    if(this.fileReadError){note(body,"日记读取失败，请先刷新核对。");return;}
    if(metric==="expenses"){
      const data=recordAnalysis.expenses(dates,this.expenseSnapshots);
      const previousDates=getDatesInMonth(shiftMonthKey(this.summaryMonth,-1));
      const comparison=recordAnalysis.expenseComparison(dates,previousDates,this.expenseSnapshots);
      const changes=new Map(comparison.changes.map(row=>[row.label,row.delta]));
      const budget=section("消费预算","wallet");
      this.renderExpenseBudget(budget,this.summaryMonth,data.days?data.total:null,true);
      const category=section("消费分类","chart-pie");
      ring(category,data.categories,data.total,money(data.total),"已记消费",row=>money(row.value),undefined,changes);
      if(comparison.comparable){
        const absent=comparison.changes.filter(row=>!data.categories.some(category=>category.label===row.label)&&row.delta<0);
        if(absent.length){
          const list=category.createDiv({cls:"time-list-expense-compare-absent"});
          for(const row of absent){const line=list.createDiv();line.createSpan({text:row.label});line.createSpan({text:"−"+money(-row.delta),cls:"time-list-expense-category-change is-down"});}
        }
        if(comparison.changes.length)note(category,"增减为 1—"+comparison.days+" 日同期已记金额");
      }

      if(data.days&&!data.categories.length)mini(category,[["已记消费",money(data.total)]]);
      if(data.errors)note(category,data.errors+" 天读取失败，合计不完整");
      const daily=section("每日消费趋势","chart-column");
      trend(daily,data.daily,data.peak,money,true);
      if(data.days){
        const key=daily.createDiv({cls:"time-list-record-analysis-trend-key"});
        key.createSpan({cls:"is-variable",text:"其他 "+money(data.variable)});
        key.createSpan({cls:"is-fixed",text:"固定 "+money(data.fixed)});
        mini(daily,[["记录日均",money(Math.round(data.total/data.days))],["消费笔数",data.transactions+" 笔"],["记录天数",data.days+" 天"]]);
      }
      const compare=section("同期累计消费","chart-no-axes-combined");
      cumulative(compare,comparison);
      return;
    }
    const data=recordAnalysis.exerciseDiet(dates,this.exerciseSnapshots,date=>this.getLifeRecord(date));
    const sport=section("运动概览","dumbbell",data.sessions?formatCompactMinutes(data.minutes):"");
    if(data.exerciseErrors||data.activityErrors)note(sport,"部分运动记录读取失败，合计不完整");
    const sportByDate=new Map(data.daily.map(day=>[day.date,day]));
    const sportMonth=getDatesInMonth(this.summaryMonth).map(date=>sportByDate.get(date)||{date,minutes:null});
    sportBars(sport,sportMonth);
    if(data.stepDays)mini(sport,[["日均步数 · "+data.stepDays+" 天",Math.round(data.steps/data.stepDays)+" 步"]]);
    const diet=body.createDiv({cls:"time-list-record-analysis-section"});
    const dietHead=this.renderReviewHeader(diet,"饮食概览","utensils");
    const actions=dietHead.createDiv({cls:"time-list-record-analysis-diet-actions"});
    const dominant=data.qualities[0],tied=dominant&&data.qualities[1]?.value===dominant.value;
    const renderQualityFace=parent=>{
      if(!dominant)return;
      const key=tied?"mixed":dominant.label;
      const face={balanced:"smile",heavy:"flame",quick:"sandwich",mixed:"meh"}[key]||"meh";
      const description=tied?"多种饮食评价并列":lifeMealQualityText(key)+" "+formatPercent(dominant.value,data.rated);
      const badge=parent.createSpan({cls:"time-list-food-quality-face is-"+key,attr:{role:"img",title:description,"aria-label":description}});
      appendInlineIcon(badge,face);
    };
    const foods=data.food.categories;
    if(!foods.length)renderQualityFace(actions);
    const editNutrition=addIconButton(actions,"pencil","编辑营养库",()=>this.openFoodNutrition(),"time-list-nutrition-edit");
    editNutrition.setAttribute("title",this.foodNutritionError ? "营养库文档有误，点击核对："+this.foodNutritionError : "编辑食物营养参考（每 100g）");
    ring(diet,data.sources.map(row=>({...row,label:lifeMealSourceText(row.label)})),data.meals,data.meals+" 餐","已记录",row=>row.value+" 餐");
    if(foods.length){
      const categoryHead=diet.createDiv({cls:"time-list-food-category-heading"});
      categoryHead.createSpan({cls:"time-list-record-analysis-subtitle time-list-food-category-title",text:"频次占比"});
      renderQualityFace(categoryHead);
      const shares=foodClassification.categoryShares(foods);
      const list=diet.createDiv({cls:"time-list-food-category-list",attr:{title:"按已识别食物类别出现次数占比计算，不代表食物重量或营养摄入量"}});
      for(const row of shares){
        const item=list.createDiv({cls:"time-list-food-category-row"});
        item.createSpan({text:row.label,cls:"time-list-food-category-label"});
        const track=item.createDiv({cls:"time-list-review-track",attr:{role:"progressbar","aria-label":row.label,"aria-valuemin":"0","aria-valuemax":"100","aria-valuenow":String(row.percent)}});
        track.createDiv({cls:"time-list-review-fill",attr:{style:"width:"+row.percent+"%;background:"+row.color}});
        item.createSpan({cls:"time-list-food-category-percent",text:row.percent+"%"});
      }
    }
    const calories=[];
    if(data.calorieMeals)calories.push(["已记热量 · "+data.calorieMeals+" 餐",decimal(data.calories)+" kcal"]);
    if(data.fullDays)calories.push(["完整三餐日均 · "+data.fullDays+" 天",decimal(data.fullCalories/data.fullDays)+" kcal"]);
    mini(diet,calories);
    const water=section("每日饮水量","droplets","mL");
    const waterByDate=new Map(data.waterDaily.map(day=>[day.date,day]));
    const waterMonth=getDatesInMonth(this.summaryMonth).map(date=>waterByDate.get(date)||{date,amount:null,future:date>todayKey()});
    waterLine(water,waterMonth);
  }

  getCalendarRecordDay(date, metric) {
    if (metric === "expenses") {
      const snapshot = this.expenseSnapshots?.get(date);
      if (snapshot?.error) return { error: snapshot.error };
      try {
        return { amount: snapshot?.exists ? expenseModel.total(snapshot.records) : null, regret: snapshot?.exists ? expenseModel.total(snapshot.records.filter(record=>record.review==="regret")) : 0, worth: snapshot?.exists ? expenseModel.total(snapshot.records.filter(record=>record.review==="worth")) : 0 };
      } catch (error) { return { error: error.message }; }
    }
    const snapshot = this.exerciseSnapshots?.get(date);
    if (snapshot?.error) return { error: snapshot.error };
    const legacy = this.getLifeRecord(date).exercise;
    const records = snapshot?.records?.length ? snapshot.records : legacy.minutes > 0 ? [{ project: legacy.type || "运动", minutes: legacy.minutes }] : [];
    const projects = new Map();
    for (const record of records) projects.set(record.project, (projects.get(record.project) || 0) + record.minutes);
    return { minutes: Math.round(records.reduce((sum, record) => sum + record.minutes, 0) * 100) / 100, projects: [...projects].map(([name, minutes]) => ({ name, minutes })) };
  }

  renderRecordMonth(card, metric) {
    const isExpense = metric === "expenses";
    const dates = getDatesInMonth(this.summaryMonth);
    const data = new Map(dates.map((date) => [date, this.getCalendarRecordDay(date, metric)]));
    const currentDays = [...data.values()];
    const errors = currentDays.filter((day) => day.error).length;
    const valid = currentDays.filter((day) => !day.error && (isExpense ? day.amount !== null : day.minutes > 0));
    const total = valid.reduce((sum, day) => sum + (isExpense ? day.amount : day.minutes), 0);
    const money = (cents) => "¥" + expenseModel.formatCents(cents);
    const renderAmount = (parent, value) => {
      const [whole, fraction] = value.split(".");
      // Conservative width budget in em, including the reduced decimal suffix.
      // The calendar cell itself is the inline-size container.
      const units = (whole.length * .76 + (fraction === undefined ? 0 : .72 * (fraction.length * .76 + .45))).toFixed(2);
      const amount = parent.createSpan({ cls: "time-list-calendar-money", attr: { title: value, style: "--money-width:" + units }, ...(fraction === undefined ? { text: whole } : {}) });
      if (fraction !== undefined) {
        amount.createSpan({ cls: "time-list-calendar-money-whole", text: whole });
        amount.createSpan({ cls: "time-list-calendar-money-fraction", text: "." + fraction });
      }
      return amount;
    };
    const amountInvalid = isExpense && !Number.isSafeInteger(total);
    const header = card.createDiv({ cls: "time-list-record-month-total" });
    header.createSpan({ text: isExpense ? "本月消费" : "本月运动" });
    header.createEl("strong", { text: amountInvalid ? "金额过大" : valid.length ? (isExpense ? money(total) : formatCompactMinutes(Math.round(total * 100) / 100)) : "—" });
    if (errors) header.createSpan({ cls: "time-list-record-month-warning", text: errors + "天记录无法读取，合计不完整" });
    if(isExpense)this.renderExpenseBudget(card,this.summaryMonth,total,false);
    const weekHead = card.createDiv({ cls: "time-list-calendar-weekhead" });
    WEEKDAY_SHORT.forEach((day) => weekHead.createDiv({ cls: "time-list-calendar-weekday", text: day }));
    const grid = card.createDiv({ cls: "time-list-calendar-grid time-list-record-month-grid " + (isExpense ? "is-expense" : "is-exercise") });
    renderMonthLeadingBlanks(grid,dates);
    for (const date of dates) {
      const day = data.get(date);
      const value = day.error ? "读取失败" : isExpense ? (day.amount === null ? "" : money(day.amount)) : day.minutes > 0 ? formatCompactMinutes(day.minutes) : "";
      const projects = day.projects || [];
      const life = isExpense ? null : this.getLifeRecord(date);
      const bowelCount = life?.bowelTimes?.length || 0;
      const menstruating = Boolean(life?.menstruating);
      const budget=isExpense&&!day.error&&date<=todayKey()?recordAnalysis.budgetStatus(day.amount,this.getMonthlyExpenseBudget(this.summaryMonth),dates.length):null;
      const description = (day.error || [value || "无运动/消费记录", ...projects.map((project) => project.name + " " + formatCompactMinutes(project.minutes))].join(" · ")) + (bowelCount ? " · 排便 " + bowelCount + " 次" : "") + (menstruating ? " · 经期" : "") + (isExpense && day.worth > 0 ? " · 值得 "+money(day.worth) : "") + (isExpense && day.regret > 0 ? " · 不值得 "+money(day.regret) : "") + (budget?" · "+(budget.over?"超预算 ¥"+expenseModel.formatCents(budget.difference):"预算内"):"");
      const cell = grid.createDiv({ cls: ["time-list-calendar-cell", "time-list-record-month-cell", date === todayKey() ? "is-today" : "", menstruating ? "is-menstruating" : ""].filter(Boolean).join(" "), attr: { title: date + " · " + description, "aria-label": date + " " + description, "data-date": date } });
      const dateLabel=cell.createDiv({ cls: "time-list-calendar-date"+(budget?" time-list-calendar-date-with-icon":""), text: String(Number(date.slice(8))) });
      if(budget){const status=dateLabel.createSpan({cls:"time-list-calendar-budget-icon"+(budget.over?" is-over":""),attr:{title:budget.over?"超预算 ¥"+expenseModel.formatCents(budget.difference):"预算内","aria-label":budget.over?"超预算":"预算内"}});appendInlineIcon(status,budget.over?"frown":"piggy-bank");}
      if (value && isExpense && !day.error) {
        const price = cell.createDiv({ cls: "time-list-record-month-value is-money" });
        renderAmount(price, value);
      } else if (value && !day.error) {
        cell.createDiv({ cls: "time-list-record-month-value is-duration", text: value, attr: { style: "--duration-width:" + (value.length * .82).toFixed(2), title: value } });
      } else if (value) cell.createDiv({ cls: "time-list-record-month-value is-error", text: value });
      if(isExpense && date<=todayKey()){
        for(const [review,label,icon] of [["worth","值得","heart"],["regret","不值得","heart-crack"]]){
          if(!(day[review]>0))continue;
          const amount=money(day[review]).replace(/\.00$/,"");
          const button=cell.createEl("button",{cls:"time-list-calendar-review is-"+review,attr:{type:"button",title:label+" "+money(day[review])+" · 点击查看当天消费","aria-label":"查看 "+date+" "+label+"的消费 "+money(day[review])}});
          appendInlineIcon(button,icon);
          renderAmount(button, amount);
          button.addEventListener("click",()=>{
            const folder=this.settings.dailyFolder;
            if(!this.expenseUI||this.expenseUI.folder!==folder)this.expenseUI={folder,date,days:new Map()};
            else this.expenseUI.date=date;
            this.currentTab="records";this.recordsTab="expenses";this.render();
          });
        }
      }
      for (const project of projects) {
        cell.createDiv({ cls: "time-list-calendar-project-tag", text: project.name, attr: { style: "--project-color:" + exerciseModel.projectColor(project.name), title: project.name + " · " + formatCompactMinutes(project.minutes) } });
      }
      // Keep the bowel indicators in flow, after all training details.
      if(bowelCount){const group=cell.createDiv({cls:"time-list-calendar-bowel-group",attr:{title:"排便 "+bowelCount+" 次","aria-label":"排便 "+bowelCount+" 次"}});for(let i=0;i<bowelCount;i++)group.createSpan({cls:"time-list-calendar-bowel-icon",text:"💩",attr:{"aria-hidden":"true"}});}
    }
  }
  buildDailyTrajectory(focusDate) {
    const life = this.getLifeRecord(focusDate);
    const nextLife = this.getLifeRecord(shiftDateKey(focusDate, 1));
    const timed = [], untimed = [], warnings = [];
    const add = (kind, title, detail, time = "", estimate = false, target = "") => {
      const event = {kind, title, detail, time:normalizeEntryTime(time), estimate,target,date:focusDate};
      (event.time ? timed : untimed).push(event);
    };
    const todaySleep = getLifeSleepDate({...life,date:focusDate}) === focusDate;
    if (todaySleep && normalizeEntryTime(life.sleepTime)) add("sleep","睡觉","",life.sleepTime);
    if (normalizeEntryTime(life.wakeTime)) {
      const duration = getSleepMinutes(life.sleepTime,life.wakeTime);
      add("wake","起床",duration ? "睡眠记录 "+formatCompactMinutes(duration) : "",life.wakeTime);
    }
    for (const task of sortTasks(this.getCalendarTasksForDate(focusDate))) {
      const manual = normalizeManualEntries(task.manualEntries);
      const sessions = normalizePomodoros(task.pomodoros);
      const known = manual.reduce((sum,item)=>sum+item.minutes,0)+sessions.reduce((sum,item)=>sum+item.minutes,0);
      let other = Math.max(0,(Number(task.actualMinutes)||0)-known);
      for (const item of manual) {
        const recordedAt = normalizeTimestamp(item.recordedAt);
        if (isTimestampOnDate(recordedAt,focusDate)) add("study",task.title,formatCompactMinutes(item.minutes),formatTimeOfDay(recordedAt),false,task.id);
        else other += item.minutes;
      }
      for (const item of sessions) {
        const start = normalizeTimestamp(item.startedAt), end = normalizeTimestamp(item.endedAt);
        const startToday = isTimestampOnDate(start,focusDate), endToday = isTimestampOnDate(end,focusDate);
        if (!startToday && !endToday) { other += item.minutes; continue; }
        const time = formatTimeOfDay(startToday ? start : end);
        let detail = formatCompactMinutes(item.minutes);
        if (startToday && endToday) detail += " · 至 "+formatTimeOfDay(end);
        else if (startToday && end) detail += " · 跨日计时";
        else if (endToday && start) detail += " · 跨日结束";
        else detail += startToday ? " · 开始" : " · 结束";
        add("study",task.title,detail,time,false,task.id);
      }
      if (other > 0) add("study",task.title,formatCompactMinutes(other),"",false,task.id);
    }
    for (const [key,label] of LIFE_MEALS) {
      const meal = life.meals[key];
      if (meal?.source) {
        const source = LIFE_MEAL_SOURCES.find(([value])=>value===meal.source)?.[1] || "";
        const referenceTime = meal.hour?meal.hour+":00":{breakfast:"08:00",lunch:"12:00",dinner:"18:00"}[key];
        add("meal",label,[source,meal.food].filter(Boolean).join(" · "),referenceTime,true,key);
      }
    }
    for(const snack of life.snacks)add("meal","加餐",snack.food,snack.hour?snack.hour+":00":"",Boolean(snack.hour),"snacks");
    const exercise = this.getCalendarRecordDay(focusDate,"exercise");
    if (exercise.error) warnings.push("运动记录读取失败");
    else {
      const records=this.exerciseSnapshots?.get(focusDate)?.records;
      if(records?.length){for(const record of records)add("exercise",record.project,formatCompactMinutes(record.minutes),record.hour?record.hour+":00":"",Boolean(record.hour),record.id||"");}
      else for(const project of exercise.projects||[])add("exercise",project.name,formatCompactMinutes(project.minutes));
    }
    for (const water of life.waterEntries) add("water","喝水",water.ml+" mL",water.time);
    for (const time of life.bowelTimes) add("bowel","排便","",time);
    const happiness = this.happinessSnapshots?.get(focusDate);
    if (happiness?.error) warnings.push("幸福时刻读取失败");
    else for (const moment of happiness?.records || []) add("happy","幸福时刻",moment.text,moment.time);
    if (getLifeSleepDate({...nextLife,date:shiftDateKey(focusDate,1)}) === focusDate && normalizeEntryTime(nextLife.sleepTime)) {
      add("sleep","睡觉","",nextLife.sleepTime);timed[timed.length-1].date=shiftDateKey(focusDate,1);
    }
    timed.sort((a,b)=>a.time.localeCompare(b.time)||Number(a.estimate)-Number(b.estimate));
    return {timed,untimed,warnings};
  }

  async openTrajectoryRecord(event, focusDate) {
    const date=event.date||focusDate,today=todayKey();
    if(!isValidLifeDate(date))return false;
    let target="";
    switch(event.kind) {
      case "study":
        if(date!==today&&date!==shiftDateKey(today,-1)){
          try{const file=this.findDailyNoteFile(date);if(!file)throw Error("当天日记文件不存在");await this.app.workspace.getLeaf("tab").openFile(file);return true;}
          catch(error){notice(error.message);return false;}
        }
        this.currentTab="tasks";this.taskDate=date===today?"":date;target=event.target?"task:"+event.target:"";break;
      case "sleep":case "wake":
        this.currentTab="life";this.lifeDate=date>=today?"":date;this.lifeMonth=monthKey(date>today?today:date);target="sleep";break;
      case "meal":case "water":case "bowel":
        this.currentTab="records";this.recordsTab="meals";this.mealDate=date===today?"":date;target=event.kind==="meal"?event.target:event.kind;break;
      case "exercise":
        this.currentTab="records";this.recordsTab="exercise";
        if(!this.exerciseUI||this.exerciseUI.folder!==this.settings.dailyFolder)this.exerciseUI={folder:this.settings.dailyFolder,date,days:new Map()};
        else this.exerciseUI.date=date;
        target=event.target?"exercise:"+event.target:"";break;
      case "happy":
        this.currentTab="diary";this.diaryDate=date;target="happiness";break;
      default:return false;
    }
    this.render();
    if(target){
      const element=[...(this.view?.contentEl?.querySelectorAll?.("[data-trajectory-target]")||[])].find(el=>el.getAttribute("data-trajectory-target")===target);
      element?.scrollIntoView?.({block:"nearest"});
    }
    return true;
  }

  renderSummaryTimeline(parent, focusDate, options = {}) {
    const card = options.embedded
      ? parent.createDiv({ cls: "time-list-calendar-detail time-list-calendar-detail--embedded time-list-trajectory" })
      : parent.createDiv({ cls: "time-list-summary-card time-list-calendar-detail time-list-trajectory" });
    const head = card.createDiv({ cls: "time-list-card-head" });
    appendInlineIcon(head, "history");
    head.createEl("strong", { text: "今日轨迹" });
    if (!options.embedded) head.createSpan({cls:"time-list-trajectory-date",text:focusDate});
    if (this.fileReadError) { card.createDiv({cls:"time-list-empty",text:"日记读取失败"}); return; }
    const {timed,untimed,warnings} = this.buildDailyTrajectory(focusDate);
    const icons = {study:"book-open",sleep:"moon",wake:"sunrise",meal:"utensils",exercise:"dumbbell",water:"droplet",bowel:"circle",happy:"heart"};
    const show = (parent,event) => {
      const content = parent.createEl("button",{cls:"time-list-trajectory-event is-"+event.kind,attr:{type:"button","aria-label":"查看 "+event.title+" "+focusDate}});
      content.addEventListener("click",()=>this.openTrajectoryRecord(event,focusDate));
      const icon = content.createSpan({cls:"time-list-trajectory-icon"});
      appendInlineIcon(icon,icons[event.kind]);
      const body = content.createDiv({cls:"time-list-trajectory-event-body"});
      body.createEl("strong",{text:event.title});
      if(event.detail)body.createSpan({text:event.detail});
    };
    if (timed.length || untimed.length) {
      const timeline = card.createDiv({cls:"time-list-trajectory-timeline"});
      const createRow = (time,unknown=false,estimate=false) => {
        const row = timeline.createDiv({cls:"time-list-trajectory-row"+(unknown?" is-untimed":estimate?" is-estimate":"")});
        row.createSpan({cls:"time-list-trajectory-time",text:estimate?"约"+time:time,attr:unknown?{"aria-label":"未标时间"}:estimate?{"aria-label":"参考时段 "+time}:{}});
        row.createDiv({cls:"time-list-trajectory-node",attr:{"aria-hidden":"true"}});
        return row.createDiv({cls:"time-list-trajectory-events"});
      };
      let last = "", group;
      for (const event of timed) {
        const key = event.time+(event.estimate?"-estimate":"");
        if (key !== last) {
          last = key;
          group = createRow(event.time,false,event.estimate);
        }
        show(group,event);
      }
      for (const event of untimed) show(createRow("",true),event);
    }
    if (!timed.length && !untimed.length && !warnings.length) card.createDiv({cls:"time-list-empty",text:"这一天还没有记录。"});
    for (const warning of warnings) card.createDiv({cls:"time-list-empty",text:warning});
  }

  renderMiniMetric(parent, label, value) {
    const item = parent.createDiv({ cls: "time-list-calendar-mini-metric" });
    item.createSpan({ text: label });
    item.createEl("strong", { text: value });
  }

  ensureCalendarDataForCurrentView() {
    const dates = this.calendarPanelMode === "timeline"
      ? [this.summaryFocusDate]
      : getDatesInMonth(this.summaryMonth);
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

  getTaskDate() {
    return this.taskDate === shiftDateKey(todayKey(), -1) ? this.taskDate : todayKey();
  }

  selectTaskDate(date) {
    if (date !== todayKey() && date !== shiftDateKey(todayKey(), -1)) return false;
    this.taskDate = date === todayKey() ? "" : date;
    this.render();
    return true;
  }

  openCreateTaskModal(date = this.getTaskDate()) {
    new TaskTextModal(
      this.app,
      date === todayKey() ? "新建任务" : "补记任务 · " + date,
      "一行一个任务名",
      async (value, closeWhenSaved) => this.addTasks(value, date, closeWhenSaved)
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

  async addTasks(rawText, date = this.getTaskDate(), onWritten = null) {
    const titles = parseTaskTitles(rawText);
    if (!titles.length) { notice("先写任务名称，一行一个。"); return false; }
    if (date !== todayKey() && date !== shiftDateKey(todayKey(), -1)) { notice("只能创建今天或昨天的任务。"); return false; }
    try {
      const tasks = titles.map((title) => normalizeTask({ title, date }));
      const count = await this.addTaskRecordsToFile(date, tasks, true, onWritten);
      notice(count ? `已创建 ${count} 个任务并写入日记` : "当天已经有同名任务了。");
      return true;
    } catch (error) {
      notice(`创建失败，任务尚未保存：${error.message}`);
      return false;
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
      task.manualEntries.push({ id: createId(), minutes, recordedAt: task.date === todayKey() ? new Date().toISOString() : "", note: String(payload.note || "").trim() });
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
      task.completedAt = task.date === todayKey() ? new Date().toISOString() : "";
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
      task.abandonedAt = task.date === todayKey() ? new Date().toISOString() : "";
    });
  }

  async deleteTask(taskId) {
    return this.runTaskAction(taskId, () => {}, "已从日记删除任务。", true);
  }

  async startPomodoro(taskId) {
    if (this.state.activePomodoro) { notice("已经有一个进行中的番茄。"); return false; }
    return this.runTaskAction(taskId, (task, runtime) => {
      if (task.date !== todayKey()) throw new Error("昨天的任务请使用补时长。");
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

  async refreshToday(silent = false, quietError = false) {
    try {
      await this.queueFileOperation(() => this.reloadFileState(silent));
      for (const [key, draft] of this.diaryDrafts || []) {
        if (this.isVisibleDiaryDraft(key, draft)) { await this.loadDiaryDraft(this.diaryDate, key, draft); }
        else if (!draft.dirty && !draft.saving && !draft.loading && !draft.happinessSaving) this.diaryDrafts.delete(key);
      }
      this.render();
      if (!silent || this.expenseConfigNeedsGeneration) await this.generateRecurringExpenses();
      if (!silent) notice("已从笔记文件刷新全部记录。");
      return true;
    } catch (error) {
      this.render();
      if (!quietError) notice(`读取笔记失败：${error.message}`);
      return false;
    }
  }

  async importHabitTasks(options = {}) {
    const silent = typeof options === "boolean" ? options : Boolean(options.silent);
    const includeDismissed = typeof options === "boolean" ? false : Boolean(options.includeDismissed);
    const date = typeof options === "object" && options.date ? options.date : todayKey();
    if (date !== todayKey() && date !== shiftDateKey(todayKey(), -1)) return 0;
    try {
      const habitPath = normalizeFileInput(this.settings.habitFile);
      if (!habitPath) return 0;
      const file = this.app.vault.getAbstractFileByPath(habitPath);
      if (!file) throw new Error("没有找到习惯文件。");
      const titles = parseHabitTitles(await this.app.vault.read(file));
      const tasks = titles.map((title) => normalizeTask({ title, date, source: "habit", sourceFile: habitPath }));
      const count = await this.addTaskRecordsToFile(date, tasks, includeDismissed);
      if (!silent) notice(count ? `已导入 ${count} 个习惯任务并写入日记` : "没有需要导入的习惯任务。");
      return count;
    } catch (error) {
      notice(`习惯任务导入失败：${error.message}`);
      return 0;
    }
  }

  async addTaskRecordsToFile(date, additions, includeDismissed = true, onWritten = null) {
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
    }, true, onWritten);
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
    const expectedDetails = metadata?.v === 2 ? renderTaskDetailLines(metadata) : Array.isArray(metadata?.detailDisplay) ? metadata.detailDisplay : null;
    const exactDetails = expectedDetails !== null && JSON.stringify(expectedDetails) === JSON.stringify(lines.slice(index + 1, nextIndex));
    // Exact timestamps/IDs live in the file; visible edits or deletion override old metadata.
    if (exactDetails) {
      record.pomodoros = normalizePomodoros(metadata.pomodoros);
      record.manualEntries = normalizeManualEntries(metadata.manualEntries);
    } else if (expectedDetails !== null || nextIndex > index + 1) {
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
  const detailsAuthoritative = metadata?.v === 2 || Array.isArray(metadata?.detailDisplay);
  const visiblePomodoros = detailsAuthoritative ? [] : normalizePomodoros(metadata?.pomodoros);
  const visibleManualEntries = detailsAuthoritative ? [] : normalizeManualEntries(metadata?.manualEntries);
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
  const normalized = normalizeTask(task);
  const metadata = { v: 2, uid: normalized.uid, createdAt: normalized.createdAt };
  for (const key of ["source", "sourceFile", "completedAt", "abandonedAt"]) if (normalized[key]) metadata[key] = normalized[key];
  if (normalized.summary && normalized.summary !== normalized.summary.replace(/\s+/g, " ").trim()) metadata.summary = normalized.summary;
  if (normalized.pomodoros.length) metadata.pomodoros = normalized.pomodoros;
  if (normalized.manualEntries.length) metadata.manualEntries = normalized.manualEntries;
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
  const known = [...ranges, ...exerciseModel.metadataRanges(String(markdown)), ...exerciseActivity.metadataRanges(String(markdown)), ...expenseModel.metadataRanges(String(markdown))];
  // Well-formed structural markers must stay hidden even during incomplete edits.
  let position = 0;
  const unmasked = maskNonTaskLines(lines);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let validHidden = /^\s*<!-- (?:time-list:(?:start|end)|daily-life-log:(?:exercise|activity|expenses):(?:start|end)) -->\s*$/.test(line);
    if (unmasked[i] && !validHidden) {
      const exercise = /^\s*<!-- daily-life-log:exercise:data (.*?) -->\s*$/.exec(line);
      const skipped = /^\s*<!-- daily-life-log:expenses:skipped (.*?) -->\s*$/.exec(line);
      try {
        if (exercise) { const data = JSON.parse(exercise[1]); validHidden = data.version === 2 && Array.isArray(data.records) && data.records.every(record => Boolean(exerciseModel.validateRecord(record))); }
        if (skipped) { const data = JSON.parse(skipped[1]); validHidden = Array.isArray(data) && data.every(id => typeof id === "string" && expenseModel.isRecurring(id)); }
      } catch { /* Damaged data remains visible for manual repair. */ }
    }
    if (unmasked[i] && validHidden) {
      const candidate = { from: position, to: position + line.replace(/\r$/, "").length, block: true };
      if (!known.some((range) => range.from < candidate.to && range.to > candidate.from)) known.push(candidate);
    }
    // Exact structural comments and expense IDs may be joined to visible
    // text or one another during editing. Hide them independently of parsing.
    if (unmasked[i] && !validHidden) {
      const matches = [...line.matchAll(/<!-- (?:time-list:(?:start|end)|daily-life-log:(?:exercise|activity|expenses):(?:start|end)|daily-life-log:expense:id [A-Za-z0-9_-]+|daily-life-log:exercise:data [^\r\n]*?|daily-life-log:expenses:skipped [^\r\n]*?) -->/g)];
      const valid=matches.filter(match=>{
        try{
          if(match[0].includes("exercise:data ")){const value=JSON.parse(match[0].slice("<!-- daily-life-log:exercise:data ".length,-4));return value.version===2&&Array.isArray(value.records)&&value.records.every(record=>Boolean(exerciseModel.validateRecord(record)));}
          if(match[0].includes("expenses:skipped ")){const value=JSON.parse(match[0].slice("<!-- daily-life-log:expenses:skipped ".length,-4));return Array.isArray(value)&&value.every(id=>typeof id==="string"&&expenseModel.isRecurring(id));}
          return true;
        }catch{return false;}
      });
      const invisibleLine=valid.length&&valid.reduceRight((value,match)=>value.slice(0,match.index)+value.slice(match.index+match[0].length),line).trim().replace(/^>\s*/,"")==="";
      const candidates=invisibleLine?[{from:position,to:position+line.replace(/\r$/,"").length,block:true}]:valid.map(match=>({from:position+match.index,to:position+match.index+match[0].length}));
      for(const candidate of candidates){
        if(!known.some(range=>range.from<candidate.to&&range.to>candidate.from))known.push(candidate);
        else if(invisibleLine){const overlaps=known.filter(range=>range.from>=candidate.from&&range.to<=candidate.to);if(overlaps.length&&!known.some(range=>range.from<candidate.to&&range.to>candidate.from&&!overlaps.includes(range))){for(const range of overlaps)known.splice(known.indexOf(range),1);known.push(candidate);}}
      }
    }
    position += line.length + 1;
  }
  const folded=friendlyMetadata.ranges(String(markdown));
  return [...known.filter(range=>!folded.some(wrapper=>wrapper.from<range.to&&wrapper.to>range.from)),...folded].sort((a,b)=>a.from-b.from);
}

// Strip exactly the hidden ranges from a copied selection, not the document.
// Only spaces between adjacent plugin-generated callouts are layout gaps.
// Ordinary note prose, code fences and blank lines inside a record stay editable.
function getRecordCalloutGaps(markdown, hidden = getTaskMetadataEditorRanges(markdown)) {
  const lines = String(markdown).split("\n");
  const eligible = maskNonTaskLines(lines);
  const offsets = []; let at = 0;
  for (const line of lines) { offsets.push(at); at += line.length + 1; }
  const header = /^> \[!time-list-(?:life|exercise|expenses)\] (?:日记|幸福时刻|生活打卡|任务清单|运动记录|当天活动数据|消费记录)(?: · \d{4}-\d{2}-\d{2})?\s*$/;
  const headings = eligible.flatMap((line, i) => header.test(line) ? [i] : []);
  const gaps = [];
  for (let n = 1; n < headings.length; n++) {
    const before = headings[n-1], next = headings[n];
    let last = before;
    while (last+1 < next && /^>/.test(eligible[last+1]) && !/^>\s*\[!/.test(eligible[last+1])) last++;
    const first = last+1;
    const markerLines = []; let safe = true;
    for (let i = first; i < next; i++) {
      if (!lines[i].trim()) continue;
      const from = offsets[i], to = from + lines[i].replace(/\r$/, "").length;
      if (eligible[i] && /^\s*<!--/.test(lines[i]) && hidden.some((range) => range.from <= from && range.to >= to)) markerLines.push(i);
      else { safe = false; break; }
    }
    if (safe) gaps.push({ first, next, markerLines, from: offsets[first], to: offsets[next] - 1 });
  }
  return gaps;
}

function normalizeRecordCalloutSpacing(markdown) {
  const text = String(markdown);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const gaps = getRecordCalloutGaps(text);
  for (const gap of gaps.reverse()) {
    const markers = gap.markerLines.map(i => lines[i]);
    // Keep blank Markdown boundaries on both sides of invisible HTML comments.
    // Otherwise Obsidian can treat the next callout as a lazy continuation.
    const replacement = markers.length ? ["", ...markers, ""] : [""];
    lines.splice(gap.first, gap.next-gap.first, ...replacement);
  }
  return lines.join(newline);
}

function missingRecordSeparators(markdown){
  const lines=String(markdown).split("\n"),offsets=[];let pos=0;
  for(const line of lines){offsets.push(pos);pos+=line.length+1;}
  const inserts=new Set();
  for(const gap of getRecordCalloutGaps(markdown)){
    if(gap.first===gap.next){inserts.add(offsets[gap.next]);continue;}
    if(lines[gap.first].trim())inserts.add(offsets[gap.first]);
    if(lines[gap.next-1].trim())inserts.add(offsets[gap.next]);
  }
  // A terminal footer also needs a blank before the invisible comment.
  // Without it Obsidian treats metadata as a lazy quote continuation,
  // drawing an extra quote line under the last editable card.
  const hidden=getTaskMetadataEditorRanges(markdown);
  for(const footer of recordFooterRanges(markdown,hidden)){
    if(footer.first===footer.marker)inserts.add(offsets[footer.marker]);
  }
  return [...inserts].sort((a,b)=>a-b).map(from=>({from,insert:"\n"}));
}
// Only recognize a validated, managed footer directly after a record.
function recordFooterRanges(markdown,hidden=getTaskMetadataEditorRanges(markdown)){
  const lines=String(markdown).split("\n"),offsets=[];let pos=0;
  for(const line of lines){offsets.push(pos);pos+=line.length+1;}
  const eligible=maskNonTaskLines(lines),result=[];
  const header=/^> \[!time-list-(?:life|exercise|expenses)\] (?:日记|幸福时刻|生活打卡|任务清单|运动记录|当天活动数据|消费记录)(?: · \d{4}-\d{2}-\d{2})?\s*$/;
  const isFooter=i=>/^\s*<!-- (?:daily-life-log:(?:exercise:(?:data |end)|activity:end|expenses:(?:end|skipped ))|time-list:end)/.test(eligible[i]||"")&&hidden.some(r=>r.from<=offsets[i]&&r.to>=offsets[i]+lines[i].replace(/\r$/,"").length);
  for(let i=0;i<lines.length;i++){
    if(!header.test(eligible[i]))continue;
    let first=i+1;
    while(first<lines.length&&/^>/.test(eligible[first])&&!/^>\s*\[!/.test(eligible[first]))first++;
    let marker=first;
    while(marker<lines.length&&!lines[marker].trim())marker++;
    if(!isFooter(marker))continue;
    let end=marker+1;
    while(end<lines.length&&isFooter(end))end++;
    result.push({first,marker,from:offsets[first],to:offsets[end-1]+lines[end-1].length});
  }
  return result;
}
function getRecordEditorRanges(markdown) {
  const hidden = getTaskMetadataEditorRanges(markdown);
  const gaps = getRecordCalloutGaps(markdown, hidden).filter(gap => gap.to > gap.from);
  for(const footer of recordFooterRanges(markdown,hidden)){
    if(!gaps.some(gap=>gap.from<=footer.from&&gap.to>=footer.to))gaps.push(footer);
  }
  // Rendering is separate from clipboard ranges: the copied note retains
  // its Markdown separators. Never merge into the visible callout header.
  const view = hidden.filter(range => !gaps.some(gap => gap.from <= range.from && gap.to >= range.to));
  for (const gap of gaps) {
    if (!view.some(range => range.from < gap.to && range.to > gap.from)) view.push({ from: gap.from, to: gap.to, block: true });
  }
  return view.sort((a,b) => a.from-b.from);
}
function copyVisibleRecordText(text, state) {
  const source = state.doc.toString();
  const hidden = getTaskMetadataEditorRanges(source);
  if (!hidden.length) return text;
  let selections = state.selection.ranges.filter((range) => !range.empty).map((range) => ({ from: range.from, to: range.to }));
  if (!selections.length) {
    const seen = new Set();
    selections = state.selection.ranges.flatMap((range) => {
      const line = state.doc.lineAt(range.from);
      if (seen.has(line.number)) return []; seen.add(line.number);
      return [{ from: line.from, to: line.to }];
    });
  }
  if (selections.map((range) => state.sliceDoc(range.from, range.to)).join(state.lineBreak) !== text) return text;
  return selections.map(({ from, to }) => {
    let cleaned = source.slice(from, to);
    for (const range of [...hidden].reverse()) {
      let a = range.from, b = range.to;
      // Remove the newline of a hidden-only line when it belongs to the selection.
      const lineStart = a > 0 ? source.lastIndexOf("\n", a - 1) + 1 : 0;
      const nextLine = source.indexOf("\n", b);
      if (source.slice(lineStart, a).trim() === "" && source.slice(b, nextLine < 0 ? source.length : nextLine).trim() === "") {
        a = lineStart; b = nextLine < 0 ? source.length : nextLine + 1;
      }
      const left = Math.max(from, a), right = Math.min(to, b);
      if (left < right) cleaned = cleaned.slice(0, left - from) + cleaned.slice(right - from);
    }
    return cleaned.replace(/\n/g, state.lineBreak);
  }).join(state.lineBreak);
}
function createTaskMetadataEditorExtension(inlineCards = false) {
  const inlineEnabled = () => typeof inlineCards === "function" ? inlineCards() : inlineCards;
  // Obsidian provides these modules on both desktop and mobile.
  const { StateField, EditorState, EditorSelection, Prec } = require("@codemirror/state");
  const { Decoration, EditorView, WidgetType } = require("@codemirror/view");
  const isLivePreview = (state) => Boolean(state.field(editorLivePreviewField, false));
  const moving = new WeakSet();
  const preserveMove = (view) => { const state = view.state; moving.add(state); Promise.resolve().then(() => moving.delete(state)); return false; };
  const protectHiddenDelete = (tr) => {
    if (!isLivePreview(tr.startState) || !tr.docChanged || !(tr.isUserEvent("delete.backward") || tr.isUserEvent("delete.forward")) || tr.startState.selection.ranges.length !== 1 || !tr.startState.selection.main.empty) return tr;
    const changes=[];
    tr.changes.iterChanges((from,to,_fromB,_toB,insert)=>changes.push({from,to,insert}));
    if (changes.length!==1 || changes[0].insert.length) return tr;
    const {from,to}=changes[0];
    const source=tr.startState.doc.toString();
    const ranges=getTaskMetadataEditorRanges(source).filter(range=>range.from<to&&range.to>from);
    if(!ranges.length)return tr;
    let visible=source.slice(from,to);
    for(const range of [...ranges].reverse()){const a=Math.max(range.from,from),b=Math.min(range.to,to);visible=visible.slice(0,a-from)+visible.slice(b-from);}
    if(visible.trim())return tr;
    // A single Backspace/Delete should step across invisible bookkeeping,
    // not delete it. Explicit selected deletion and source mode remain free.
    const anchor=tr.isUserEvent("delete.backward")?Math.min(from,...ranges.map(r=>r.from)):Math.max(to,...ranges.map(r=>r.to));
    return {selection:{anchor},scrollIntoView:true};
  };
  const repairSeparators = (tr) => {
    if(!inlineEnabled()||!isLivePreview(tr.startState)||tr.startState.readOnly||!(tr.docChanged||tr.selection))return tr;
    // Undo/redo must stay exactly reversible; the next ordinary click/edit
    // can repair a separator again if needed.
    if(tr.isUserEvent("undo")||tr.isUserEvent("redo"))return tr;
    const next=tr.newDoc.toString(),changes=missingRecordSeparators(next);
    return changes.length?[tr,{changes,sequential:true}]:tr;
  };
  class InlineListBullet extends WidgetType {
    constructor(text){super();this.text=text;}
    eq(other){return other.text===this.text;}
    toDOM(view){const el=view.dom.ownerDocument.createElement("span");el.className="time-list-native-card-bullet";el.textContent=this.text;el.setAttribute("aria-hidden","true");return el;}
    ignoreEvent(){return false;}
  }
  const atomic = (from,to,block=false,widget=undefined) => Decoration.replace({inclusive:false,block,widget,timeListAtomic:true}).range(from,to);
  const layouts = new Map();
  const findCards = (markdown) => inlineRecordEditor.cardsFor(markdown, getTaskMetadataEditorRanges(markdown), maskNonTaskLines);
  const build = (state) => {
    if(!isLivePreview(state)) return Decoration.none;
    const markdown=state.doc.toString();
    const ranges=getRecordEditorRanges(markdown);
    const decorations=ranges.map(({from,to,block})=>atomic(from,to,Boolean(block)));
    if(inlineEnabled()){
      for(const card of findCards(markdown)){
        // A native callout is rendered normally until the cursor enters it.
        if(!state.selection.ranges.some(sel=>sel.from<=card.to&&sel.to>=card.from))continue;
        const visible=card.rows.filter(row=>!row.hiddenOnly);
        const measured=layouts.get(card.key);
        const headerEnd=card.from+card.header.length;
        const topStyle=measured ? "--time-list-row-left:"+measured.titleLeft+"px;--time-list-card-top:"+measured.top+"px;--time-list-card-bottom:"+measured.bottom+"px;--time-list-row-height:"+measured.lineHeight+"px" : "";
        decorations.push(Decoration.line({attributes:{class:"time-list-native-card-line time-list-native-card-top"+(!visible.length?" time-list-native-card-bottom":""),style:topStyle,"data-time-list-row-from":String(card.from)}}).range(card.from));
        const headerPrefix=/^> \[!time-list-(?:life|exercise|expenses)\] /.exec(card.header)?.[0];
        if(headerPrefix)decorations.push(atomic(card.from,Math.min(headerEnd,card.from+headerPrefix.length)));
        for(let i=0;i<visible.length;i++){
          const row=visible[i],indent=(row.leading||"").match(/^\s*/)?.[0].length||0;
          const rowLeft=measured?.rowLeft[i];
          const rowStyle="--time-list-native-indent:"+Math.min(indent,12)/2+";"+(Number.isFinite(rowLeft)?"--time-list-row-left:"+Math.max(6,rowLeft-(row.leading?18:0))+"px;":"")+(measured?"--time-list-card-bottom:"+measured.bottom+"px;--time-list-row-height:"+measured.lineHeight+"px;":"");
          decorations.push(Decoration.line({attributes:{class:"time-list-native-card-line"+(row.leading?" time-list-native-card-list":"")+(i===visible.length-1?" time-list-native-card-bottom":""),style:rowStyle,"data-time-list-row-from":String(row.from)}}).range(row.from));
          const quoteEnd=row.from+(row.quote||"").length;
          if(quoteEnd>row.from)decorations.push(atomic(row.from,quoteEnd));
          if(row.leading){const marker=row.leading.trim();decorations.push(atomic(quoteEnd,quoteEnd+row.leading.length,false,new InlineListBullet(/^\d/.test(marker)?marker:"•")));}
          const bodyStart=quoteEnd+(row.leading||"").length;
          let pos=bodyStart;
          for(const run of inlineRecordEditor.inlineRuns(row.body||"")){
            const a=pos+run.before.length,b=a+run.text.length;
            if(run.before&&run.after&&run.before!=="["){
              decorations.push(atomic(pos,a));decorations.push(atomic(b,b+run.after.length));
              const style=run.before==="**"?"bold":run.before==="*"?"italic":run.before==="~~"?"strike":"code";
              if(b>a)decorations.push(Decoration.mark({class:"time-list-native-inline-"+style}).range(a,b));
            }
            pos=b+run.after.length;
          }
        }
      }
    }
    return Decoration.set(decorations,true);
  };
  const handleNativeClick = (event,view) => {
    if(!inlineEnabled()||!isLivePreview(view.state)||event.button!==0||event.shiftKey||event.ctrlKey||event.metaKey)return false;
    const target=event.target, callout=target?.closest?.(".callout[data-callout]");
    if(!callout||!["time-list-life","time-list-exercise","time-list-expenses"].includes(callout.getAttribute("data-callout")))return false;
    if(target.closest("a,button,input,textarea,.edit-block-button"))return false;
    const content=target.closest(".callout-content");if(!content)return false;
    const cards=findCards(view.state.doc.toString());
    const title=(callout.querySelector(".callout-title-inner")||callout.querySelector(".callout-title"))?.textContent?.trim();
    let card=cards.find(item=>item.title===title);
    if(!card){let pos;try{pos=view.posAtDOM(callout);}catch{}if(typeof pos==="number")card=cards.find(item=>pos>=item.from-1&&pos<=item.to+1);}
    if(!card)return false;
    const rows=card.rows.filter(row=>!row.hiddenOnly);if(!rows.length)return false;
    const doc=view.dom.ownerDocument;
    const walker=doc.createTreeWalker(content,4), nodes=[];let node,text="";
    while((node=walker.nextNode())){
      if(node.parentElement?.closest(".list-collapse-indicator,.collapse-indicator,.edit-block-button,[aria-hidden=\"true\"]"))continue;
      nodes.push({node,start:text.length,end:text.length+node.nodeValue.length});text+=node.nodeValue;
    }
    const aligned=inlineRecordEditor.alignRenderedRows(rows,text);
    const locate=(index)=>{const entry=nodes.find(item=>index>=item.start&&index<item.end);if(!entry)return null;const range=doc.createRange();const offset=index-entry.start;range.setStart(entry.node,offset);range.setEnd(entry.node,offset+1);return range.getBoundingClientRect();};
    const box=callout.getBoundingClientRect();
    const bounds=aligned.matches.map(match=>({...match,rect:locate(aligned.rendered.positions[match.start]),lastRect:locate(aligned.rendered.positions[match.end-1])}));
    const titleEl=callout.querySelector(".callout-title-inner")||callout.querySelector(".callout-title");
    const titleBox=titleEl?.getBoundingClientRect(), computed=doc.defaultView.getComputedStyle(callout);
    const computedLineHeight=parseFloat(doc.defaultView.getComputedStyle(content).lineHeight);
    const measured={titleLeft:Math.max(16,(titleBox?.left??box.left+40)-box.left),top:parseFloat(computed.paddingTop)||14,bottom:parseFloat(computed.paddingBottom)||14,lineHeight:Number.isFinite(computedLineHeight)?computedLineHeight:32,rowLeft:rows.map(row=>{const match=bounds.find(item=>item.row===row);return match?.rect?Math.max(8,match.rect.left-box.left):null;})};
    layouts.set(card.key,measured);if(layouts.size>40)layouts.delete(layouts.keys().next().value);
    const hit=inlineRecordEditor.nearestRenderedRow(bounds,event.clientY);
    const offset=inlineRecordEditor.renderedOffset(hit,index=>locate(aligned.rendered.positions[index]),event.clientX,event.clientY);
    const row=hit?.row||rows.find(item=>inlineRecordEditor.plainInline(item.body).trim()===target.textContent?.trim())||rows[0];
    if(!row)return false;
    event.preventDefault();event.stopPropagation();view.dispatch({selection:{anchor:inlineRecordEditor.rowPosition(row,offset)},scrollIntoView:false});view.focus();return true;
  };
  // In an already-editable card, use the actual DOM line as the source of
  // truth. CodeMirror's height map can briefly lag the callout's reflow.
  const nativePoint=(view,event)=>{
    const doc=view.dom.ownerDocument;
    const line=doc.elementFromPoint?.(event.clientX,event.clientY)?.closest?.(".cm-line[data-time-list-row-from]");
    if(!line||!view.contentDOM.contains(line))return null;
    const from=Number(line.getAttribute("data-time-list-row-from"));
    if(!Number.isInteger(from)||from<0||from>view.state.doc.length)return null;
    const card=findCards(view.state.doc.toString()).find(item=>from>=item.from&&from<=item.to);
    if(!card)return null;
    const row=card.rows.find(item=>item.from===from&&!item.hiddenOnly);
    if(!row)return null;
    const walker=doc.createTreeWalker(line,4),nodes=[];let node,text="";
    while((node=walker.nextNode())){
      if(node.parentElement?.closest('[aria-hidden="true"],.cm-widgetBuffer,.time-list-native-card-bullet'))continue;
      nodes.push({node,start:text.length,end:text.length+node.nodeValue.length});text+=node.nodeValue;
    }
    const aligned=inlineRecordEditor.alignRenderedRows([row],text),hit=aligned.matches[0];
    if(!hit)return null;
    const locate=index=>{
      const raw=aligned.rendered.positions[index],entry=nodes.find(n=>raw>=n.start&&raw<n.end);
      if(!entry)return null;
      const r=doc.createRange();r.setStart(entry.node,raw-entry.start);r.setEnd(entry.node,raw-entry.start+1);return r.getBoundingClientRect();
    };
    return inlineRecordEditor.rowPosition(row,inlineRecordEditor.renderedOffset(hit,locate,event.clientX,event.clientY));
  };
  const nativeMouseSelection=(view,event)=>{
    if(!inlineEnabled()||!isLivePreview(view.state)||event.button!==0||event.detail>1||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey)return null;
    let anchor=nativePoint(view,event);if(anchor===null)return null;
    // Keep CodeMirror's normal selection/drag lifecycle; only correct the
    // measured position for our own editable lines.
    return {
      update(update){if(update.docChanged)anchor=update.changes.mapPos(anchor);},
      get(e){const head=nativePoint(view,e)??view.posAtCoords({x:e.clientX,y:e.clientY},false)??anchor;return EditorSelection.single(anchor,head);}
    };
  };
  return StateField.define({
    create: build,
    update(value, transaction) {
      return transaction.docChanged || transaction.reconfigured || (inlineEnabled() && !transaction.startState.selection.eq(transaction.state.selection)) || isLivePreview(transaction.startState) !== isLivePreview(transaction.state)
        ? build(transaction.state) : value;
    },
    provide: (field) => [
      inlineCards ? Prec.highest(EditorView.decorations.from(field)) : EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => inlineEnabled() ? view.state.field(field).update({filter:(_from,_to,value)=>value.spec.timeListAtomic===true}) : view.state.field(field)),
      Prec.highest(EditorView.domEventHandlers({mousedown:handleNativeClick})),
      Prec.highest(EditorView.mouseSelectionStyle.of(nativeMouseSelection)),
      EditorState.transactionFilter.of(protectHiddenDelete),
      EditorState.transactionFilter.of(repairSeparators),
      EditorView.domEventHandlers({ cut: (_event, view) => preserveMove(view), dragstart: (_event, view) => preserveMove(view) }),
      EditorView.clipboardOutputFilter.of((text, state) => isLivePreview(state) && !moving.has(state) ? copyVisibleRecordText(text, state) : text),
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
  const dates = getDatesInMonth(month);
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

function renderMonthLeadingBlanks(grid,dates) {
  if(!dates.length)return;
  const count=(parseDateKey(dates[0]).getDay()+6)%7;
  for(let i=0;i<count;i++)grid.createDiv({cls:"time-list-calendar-leading-blank",attr:{"aria-hidden":"true"}});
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
  const match = /^<!-- time-list-runtime:([^\r\n]*) -->$/m.exec(friendlyMetadata.unpack(String(content || "")).text);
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

function happinessRecordRange(markdown,date){
  return visibleCallout.locateVisible(markdown,"> [!time-list-life] 幸福时刻 · "+date,"<!-- daily-life-log:happiness:start -->","<!-- daily-life-log:happiness:end -->");
}
function parseHappinessRecordBlock(markdown,date){
  const range=happinessRecordRange(markdown,date);
  if(!range)return [];
  return String(markdown).slice(range.start,range.end).split(/\r?\n/).slice(1).filter(line=>line.trim()!==">"&&line.trim()).map(line=>{
    const match=/^> - (?:(?:\*\*((?:[01]\d|2[0-3]):[0-5]\d)\*\* · ))?(.+)$/.exec(line);
    if(!match||!match[2].trim())throw Error("幸福时刻正文格式无法识别，请核对日记");
    return {time:match[1]||"",text:match[2].trim()};
  });
}
function replaceHappinessRecordBlock(markdown,records,date){
  parseHappinessRecordBlock(markdown,date);
  const range=happinessRecordRange(markdown,date);
  const nl=String(markdown).includes("\r\n")?"\r\n":"\n";
  const lines=records.map(record=>{const text=String(record.text||"").replace(/[\r\n]+/g," ").trim();if(!text)throw Error("幸福时刻不能为空");return "> - "+(normalizeEntryTime(record.time)?"**"+record.time+"** · ":"")+text;});
  return visibleCallout.replaceBlock(String(markdown),range,lines.length?["> [!time-list-life] 幸福时刻 · "+date,...lines].join(nl):"");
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
    .filter(Boolean))];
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
    menstruating: record?.menstruating === true,
    checkins: normalizeDailyCheckins(record?.checkins),
    energy: ["low", "medium", "high"].includes(record?.energy) ? record.energy : "",
    energyState: LIFE_ENERGY_STATES.some(([key]) => key === record?.energyState) ? record.energyState : "",
    energyLevel: LIFE_ENERGY_LEVELS.some(([key]) => key === record?.energyLevel) ? record.energyLevel : "",
    mood: LIFE_MOOD_OPTIONS.some(([key]) => key === record?.mood) ? record.mood : "",
    emotions: normalizeLifeEmotions(record?.emotions),
    snacks: normalizeSnacks(record?.snacks),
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
        ...(sources.has(meal.source) && meal.source && meal.source !== "skip" && normalizeMealHour(meal.hour) ? {hour:normalizeMealHour(meal.hour)} : {}),
      }];
    })),
  };
}

function normalizeEntryTime(value) { return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : ""; }
function sleepCheckinDate(now) {
  const date = toDateKey(now);
  return now.getHours() >= 12 ? shiftDateKey(date, 1) : date;
}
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

function normalizeMealHour(value) {
  const text=String(value??"").trim();
  return /^(?:[01]\d|2[0-3])$/.test(text)?text:"";
}
function normalizeSnacks(value) {
  return (Array.isArray(value)?value:[]).map(item=>({food:normalizeMealFood(item?.food),hour:normalizeMealHour(item?.hour)})).filter(item=>item.food);
}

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
  return Boolean(normalized.earlyRise !== null || normalized.lateNight !== null || normalized.exercised !== null || normalized.footBath || normalized.menstruating || normalized.checkins.length || normalized.wakeTime || normalized.sleepTime || normalized.energy || normalized.energyState || normalized.energyLevel || normalized.mood || normalized.emotions.length || normalized.snacks.length || normalized.waterEntries.length || normalized.bowelTimes.length || normalized.exercise.type || normalized.exercise.minutes || normalized.exercise.note || LIFE_MEALS.some(([key]) => {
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
      if (meal.hour) lines.push(`> ${label}时间：${meal.hour}时`);
    }
  });
  for(const snack of normalized.snacks) lines.push("> 加餐"+(snack.hour?"（"+snack.hour+"时）":"")+"："+snack.food);
  if (normalized.waterEntries.length) lines.push("> 饮水记录：" + normalized.waterEntries.map((item) => item.ml + " mL" + (item.time ? "@" + item.time : "")).join("、"));
  if (normalized.bowelTimes.length) lines.push("> 排便记录：" + normalized.bowelTimes.map((time) => time || "未记时间").join("、"));
  if (normalized.exercise.type) lines.push(`> 运动项目：${normalized.exercise.type}`);
  if (normalized.exercise.minutes) lines.push(`> 运动时长：${normalized.exercise.minutes} 分钟`);
  if (normalized.exercise.note) lines.push(`> 运动备注：${normalized.exercise.note}`);
  if (normalized.lateNight !== null) lines.push(`> 昨晚熬夜：${normalized.lateNight ? "是" : "否"}`);
  if (normalized.earlyRise !== null) lines.push(`> 今天早起：${normalized.earlyRise ? "是" : "否"}`);
  if (normalized.exercised !== null) lines.push(`> 运动打卡：${normalized.exercised ? "已完成" : "未完成"}`);
  if (normalized.footBath) lines.push("> 泡脚：已完成");
  if (normalized.menstruating) lines.push("> 经期：是");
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
      hour: exerciseValueOf(label+"时间").replace(/时$/,""),
    };
  });
  return normalizeLifeRecord({
    wakeTime: valueOf("起床"),
    sleepTime: valueOf("昨晚入睡"),
    lateNight: ({ 是: true, 否: false })[exerciseValueOf("昨晚熬夜")] ?? null,
    earlyRise: ({ 是: true, 否: false })[exerciseValueOf("今天早起")] ?? null,
    exercised: ({ 已完成: true, 未完成: false })[exerciseValueOf("运动打卡")] ?? null,
    footBath: exerciseValueOf("泡脚") === "已完成",
    menstruating: exerciseValueOf("经期") === "是",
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
    snacks: [...content.matchAll(/^> 加餐(?:（((?:[01]\d|2[0-3]))时）)?：([^\r\n]*)$/gm)].map(match=>({hour:match[1]||"",food:match[2]})),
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
      sleepTime: record?.sleepTime || "",
      wakeTime: record?.wakeTime || "",
      sleepDate: record ? getLifeSleepDate(record) : "",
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

// One compact chart, two explicit scales. Clock time runs 07:00–24:00
// by default; sleep after midnight extends beyond 24:00 instead of jumping.
function renderLifeCombinedTrendSvg(days) {
  const width = 320, height = 122, left = 31, right = 287, top = 8, bottom = 100;
  const midpoint = 24 * 60;
  const points = days.map(day => {
    const sleep = timeToMinutes(day.sleepTime), wake = timeToMinutes(day.wakeTime);
    return {
      ...day,
      sleep: !day.future && sleep >= 0 ? sleep + (sleep < 12 * 60 ? midpoint : 0) : null,
      wake: !day.future && wake >= 0 ? wake : null,
      energy: !day.future && Number.isInteger(day.energy) && day.energy >= 1 && day.energy <= 5 ? day.energy : null,
    };
  });
  const times = points.flatMap(p => [p.sleep, p.wake]).filter(v => v !== null);
  const minTime = Math.min(7 * 60, ...times);
  const maxTime = Math.max(24 * 60, ...times);
  // Expand only when recorded points fall outside the normal day range.
  const low = Math.floor(minTime / 30) * 30, high = Math.ceil(maxTime / 30) * 30;
  const x = i => left + (right - left) * i / Math.max(1, points.length - 1);
  const timeY = value => bottom - (value - low) / (high - low) * (bottom - top);
  const energyY = value => bottom - (value - 1) / 4 * (bottom - top);
  const n = value => value.toFixed(2);
  const label = (px, py, text, anchor = "middle") => `<text x="${n(px)}" y="${n(py)}" text-anchor="${anchor}" dominant-baseline="middle" class="time-list-life-combined-axis">${escapeHtml(text)}</text>`;
  const timeLabel = value => value === midpoint ? "24:00" : String(Math.floor(value / 60) % 24).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
  const grid = [];
  for (const t of [low, 12 * 60, 16 * 60, 20 * 60, high]) {
    const py = timeY(t);
    grid.push(`<line x1="${left}" x2="${right}" y1="${n(py)}" y2="${n(py)}" class="time-list-life-svg-grid"/>`, label(left - 3, py, timeLabel(t), "end"));
  }
  for (const [index, name] of LIFE_ENERGY_LEVELS.map(([, name], index) => [index + 1, name])) grid.push(label(right + 3, energyY(index), name, "start"));
  const dayLabels = points.map((day, index) => ({ index, day: Number(day.date.slice(8)) })).filter(({index, day}) => index === 0 || index === points.length - 1 || (day % 5 === 0 && index < points.length - 2));
  for (const {index, day} of dayLabels) grid.push(label(x(index), 114, String(day)));
  const paths = [], descriptions = [];
  for (const [key, name, y, display] of [
    ["sleep", "入睡", timeY, p => p.sleepTime + (p.sleepDate && p.sleepDate !== p.date ? "（前一晚）" : "")],
    ["wake", "起床", timeY, p => p.wakeTime],
    ["energy", "精力", energyY, p => p.energyLabel || LIFE_ENERGY_LEVELS[p.energy - 1][1]],
  ]) {
    let segment = [];
    const cls = "time-list-life-combined-" + key;
    const flush = () => {
      if (segment.length > 1) paths.push(`<path data-series="${key}" class="${cls}" d="${segment.map(({px, py}, i) => (i ? "L" : "M") + n(px) + "," + n(py)).join(" ")}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`);
      segment = [];
    };
    const markers = [];
    points.forEach((point, index) => {
      const value = point[key];
      if (value === null) { flush(); return; }
      const px = x(index), py = y(value);
      segment.push({px, py});
      const info = `${point.date} ${name}：${display(point)}`;
      descriptions.push(info);
      markers.push(`<circle data-series-point="${key}" class="${cls}" cx="${n(px)}" cy="${n(py)}" r="2" fill="currentColor"><title>${escapeHtml(info)}</title></circle>`);
    });
    flush();
    paths.push(...markers);
  }
  const accessibility = "作息与精力每日变化，左轴时间、右轴精力等级，时间轴默认07:00至24:00，超出范围按实际记录扩展，入睡按起床日所在记录显示，缺失日期断线。" + descriptions.join("；");
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(accessibility)}">${grid.join("")}${paths.join("")}</svg>`;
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
    lateSleepDates: [...lateSleepDates].sort(),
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
const recordDate = (() => {
"use strict";
function localDate(now = new Date()) { return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0"); }
function shift(date, offset) { const value = new Date(date + "T12:00:00"); value.setDate(value.getDate() + offset); return localDate(value); }
function isValid(value, today) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return false;
  const date = new Date(value + "T12:00:00");
  return !Number.isNaN(date.getTime()) && localDate(date) === value;
}
function render(parent, date, kind, selectDate, iconButton) {
  const today = localDate();
  const header = parent.createDiv({ cls: "time-list-record-date" });
  const nav = header.createDiv({ cls: "time-list-life-date-nav time-list-record-date-nav" });
  const select = (value) => isValid(value, localDate()) && selectDate(value) !== false;
  const arrow = (icon, title, onClick) => {
    if (iconButton) return iconButton(nav, icon, title, onClick);
    const button = nav.createEl("button", { text: icon === "chevron-left" ? "‹" : "›", cls: "time-list-icon-button", attr: { type: "button", "aria-label": title } });
    button.addEventListener("click", onClick); return button;
  };
  arrow("chevron-left", "前一天" + kind, () => select(shift(date, -1)));
  const input = nav.createEl("input", { attr: { type: "date", max: today, "aria-label": kind + "日期" } });
  input.value = date;
  input.addEventListener("change", () => { if (!select(input.value)) input.value = date; });
  arrow("chevron-right", "后一天" + kind, () => select(shift(date, 1))).disabled = date >= today;
  nav.createEl("button", { text: "昨天", attr: { type: "button", "aria-label": "补记昨天" } }).addEventListener("click", () => select(shift(localDate(), -1)));
  nav.createEl("button", { text: "今天", attr: { type: "button", "aria-label": "回到今天" + kind } }).addEventListener("click", () => select(localDate()));
  return header;
}
return { render };

})();

const recordHourPicker = (() => {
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
return {create,normalizeHour};

})();

const inlineRecordEditor = (() => {
"use strict";

// Live-preview cards edit the Markdown document through CodeMirror transactions.
// Hidden metadata stays on its original row, never in the editable DOM.
function cardsFor(markdown, hidden, mask) {
  const lines=String(markdown).split("\n"), eligible=mask(lines);
  const offsets=[]; let pos=0;
  for(const line of lines){offsets.push(pos);pos+=line.length+1;}
  const cards=[], header=/^> \[!time-list-(life|exercise|expenses)\] ((?:日记|幸福时刻|生活打卡|任务清单|运动记录|当天活动数据|消费记录)(?: · \d{4}-\d{2}-\d{2})?)\s*$/;
  for(let i=0;i<lines.length;i++){
    const match=header.exec(eligible[i]);
    if(!match)continue;
    let end=i+1;
    while(end<lines.length && /^>/.test(lines[end]) && !/^>\s*\[!/.test(lines[end]))end++;
    const rows=[];
    for(let j=i+1;j<end;j++){
      const raw=lines[j], from=offsets[j], to=from+raw.length;
      const overlaps=hidden.filter(r=>r.from<to&&r.to>from).map(r=>({from:Math.max(from,r.from)-from,to:Math.min(to,r.to)-from}));
      let clean=raw;
      const comments=overlaps.map(r=>raw.slice(r.from,r.to));
      for(const r of overlaps.reverse())clean=clean.slice(0,r.from)+clean.slice(r.to);
      // A detached hidden-only line stays in the source, not the editable DOM.
      if(!clean.replace(/^>\s*/,"").trim()&&comments.length){rows.push({raw,from,to,hiddenOnly:true});continue;}
      const quote=/^> ?/.exec(clean)?.[0]||"> ";
      const rest=clean.slice(quote.length), list=/^(\s*)([-+*]|\d+[.)])(?: |$)/.exec(rest);
      const leading=list?list[0]:"";
      rows.push({raw,from,to,quote,leading,body:rest.slice(leading.length),comments,hiddenOnly:false});
    }
    const start=offsets[i], stop=end<lines.length?offsets[end]-1:markdown.length;
    const raw=markdown.slice(start,stop);
    cards.push({key:match[1]+":"+match[2],kind:match[1],title:match[2],header:lines[i],from:start,to:stop,raw,rows});
    i=end-1;
  }
  // A duplicate header is ambiguous. Keep the native source available rather
  // than risking a write into the wrong card.
  return cards.filter(card=>cards.filter(x=>x.key===card.key).length===1);
}
function updateRow(row, body){
  if(row.body===body)return row;
  const leading = row.leading || "";
  const comments=(row.comments||[]).join("").trim();
  const text=(row.quote||"> ")+leading+body+(comments?" "+comments:"");
  return {...row,body,raw:text};
}
function newRow(row, body=""){
  let leading=row?.leading||"";
  leading=leading.replace(/^(\s*)(\d+)([.)]) /,(_,indent,num,punct)=>indent+(Number(num)+1)+punct+" ");
  return {raw:"> "+leading+body,quote:"> ",leading,body,comments:[],hiddenOnly:false};
}
function serializeCard(card, rows){return [card.header,...rows.map(row=>row.raw)].join("\n");}

function inlineRuns(source) {
  const tokens=/(\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\x60([^\x60\n]+)\x60|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\n]+)\))/g;
  let pos=0;const runs=[];
  for(const m of String(source).matchAll(tokens)){
    if(m.index>pos)runs.push({text:source.slice(pos,m.index),before:"",after:""});
    const before=m[2]?"**":m[3]?"~~":m[4]?"\x60":m[5]?"*":"[";
    runs.push({text:m[2]||m[3]||m[4]||m[5]||m[6],before,after:m[6]?"]("+m[7]+")":before});pos=m.index+m[0].length;
  }
  if(pos<source.length)runs.push({text:source.slice(pos),before:"",after:""});
  return runs;
}
function plainInline(source){return inlineRuns(source).map(run=>run.text).join("");}
function applyPlainEdit(source,next){
  const runs=inlineRuns(source);const old=runs.map(r=>r.text).join("");
  if(old===next)return source;
  let from=0;while(from<old.length&&from<next.length&&old[from]===next[from])from++;
  let tail=0;while(tail<old.length-from&&tail<next.length-from&&old[old.length-1-tail]===next[next.length-1-tail])tail++;
  const end=old.length-tail,insert=next.slice(from,next.length-tail);
  let offset=0,placed=false;const output=[];
  const format=(run,text)=>text?run.before+text+run.after:"";
  for(const run of runs){const a=offset,b=offset+run.text.length;offset=b;
    if(!placed&&from>=a&&end<=b&&(from<b||b===old.length)){output.push(format(run,run.text.slice(0,from-a)+insert+run.text.slice(end-a)));placed=true;continue;}
    if(b<=from||a>=end){if(!placed&&a>=end){output.push(insert);placed=true;}output.push(format(run,run.text));continue;}
    if(a<from)output.push(format(run,run.text.slice(0,from-a)));
    if(!placed){output.push(insert);placed=true;}
    if(b>end)output.push(format(run,run.text.slice(end-a)));
  }
  if(!placed)output.push(insert);return output.join("");
}
// Calculate the source cursor position for a visible text offset.
function rowPosition(row,offset){
  const runs=inlineRuns(row.body||"");let pos=row.from+(row.quote||"").length+(row.leading||"").length;
  let remaining=Math.max(0,offset||0);
  for(const run of runs){if(remaining<=run.text.length)return pos+run.before.length+remaining;remaining-=run.text.length;pos+=run.before.length+run.text.length+run.after.length;}
  return Math.min(row.to,pos);
}
function compactCharacters(value){
  const text=String(value||"");const positions=[];let key="";
  for(let i=0;i<text.length;i++){if(/\s/.test(text[i]))continue;key+=text[i];positions.push(i);}
  return {key,positions};
}
// The DOM may concatenate paragraphs, nested lists and repeated titles.
// Align rows in document order rather than guessing from event.target.
function alignRenderedRows(rows, renderedText){
  const rendered=compactCharacters(renderedText);let cursor=0;const matches=[];
  for(const row of rows){
    const plain=plainInline(row.body||"");const visible=compactCharacters(plain);
    if(!visible.key)continue;
    const index=rendered.key.indexOf(visible.key,cursor);
    if(index<0)continue;
    matches.push({row,plain,plainPositions:visible.positions,start:index,end:index+visible.key.length});cursor=index+visible.key.length;
  }
  return {rendered,matches};
}
// Decide the row by its actual painted text, not a browser caret that can
// land on the preceding list item at nested-list or widget boundaries.
function nearestRenderedRow(bounds,y){
  const distance=item=>Math.max(item.rect.top-y,y-(item.lastRect||item.rect).bottom,0);
  const center=item=>(item.rect.top+(item.lastRect||item.rect).bottom)/2;
  return bounds.filter(item=>item.rect).sort((a,b)=>distance(a)-distance(b)||Math.abs(center(a)-y)-Math.abs(center(b)-y))[0];
}
function renderedOffset(hit,rectFor,x,y){
  if(!hit)return 0;
  const chars=[];
  for(let i=hit.start;i<hit.end;i++){
    const rect=rectFor(i);
    if(rect&&rect.height>0)chars.push({i,rect});
  }
  if(!chars.length)return 0;
  const distance=c=>Math.max(c.rect.top-y,y-c.rect.bottom,0);
  const nearest=chars.reduce((a,b)=>distance(b)<distance(a)?b:a);
  const line=chars.filter(c=>Math.abs((c.rect.top+c.rect.bottom)/2-(nearest.rect.top+nearest.rect.bottom)/2)<Math.max(2,nearest.rect.height/3));
  for(const c of line){
    const index=c.i-hit.start;
    if(x<(c.rect.left+c.rect.right)/2)return hit.plainPositions[index];
    if(x<c.rect.right)return Math.min(hit.plain.length,hit.plainPositions[index]+1);
  }
  return Math.min(hit.plain.length,hit.plainPositions[line[line.length-1].i-hit.start]+1);
}
return {cardsFor,updateRow,newRow,serializeCard,plainInline,applyPlainEdit,rowPosition,inlineRuns,compactCharacters,alignRenderedRows,nearestRenderedRow,renderedOffset};

})();

const visibleCallout = (() => {
"use strict";
// Recover an isolated, explicitly named record callout after ordinary Markdown
// copying or removal of a hidden boundary. Never absorb unrelated prose.
function locateVisible(markdown, header, start, end, footer, {legacy=false,standaloneFooter=false}={}) {
  const lines = []; let offset = 0, fence = "", frontmatter = false;
  for (const raw of String(markdown).split(/(?<=\n)/)) {
    const text = raw.trim();
    if (!lines.length && text === "---") frontmatter = true;
    const marker = /^(\x60{3,}|~{3,})/.exec(text.replace(/^(?:>\s*)+/,""))?.[1];
    const masked = frontmatter || Boolean(fence) || Boolean(marker);
    lines.push({ text, start: offset, end: offset + raw.trimEnd().length, masked });
    if (frontmatter) { if (lines.length > 1 && /^(---|\.\.\.)$/.test(text)) frontmatter = false; }
    else if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = ""; }
    offset += raw.length;
  }
  const indices = (test) => lines.flatMap((line,i)=>!line.masked&&test(line.text)?[i]:[]);
  const headers=indices(t=>t===header),starts=indices(t=>t===start),ends=indices(t=>t===end);
  const kind=start.match(/daily-life-log:([^:]+):start/)?.[1];
  const prefix=kind==="exercise"?"<!-- daily-life-log:exercise:data":kind==="expenses"?"<!-- daily-life-log:expenses:skipped":"";
  const footers=prefix?indices(t=>t.startsWith(prefix)):[];
  const fail=()=>{throw new Error("记录区块重复或不完整，请核对日记");};
  if(headers.length>1||starts.length>1||ends.length>1||footers.length>1)fail();
  const result=(first,last,sawFooter)=>({start:lines[first].start,end:lines[last].end,missingStart:!starts.length,missingEnd:!ends.length,visibleOnly:!sawFooter});
  if(!headers.length){
    // Old bracketed v1 JSON and old tombstone-only blocks stay readable.
    if(legacy&&starts.length===1&&ends.length===1&&starts[0]<ends[0])return {start:lines[starts[0]].start,end:lines[ends[0]].end};
    if(standaloneFooter&&!starts.length&&!ends.length&&footers.length===1&&footer.test(lines[footers[0]].text))return {...result(footers[0],footers[0],true),orphanFooter:true};
    if(starts.length||ends.length||footers.length)fail();
    return null;
  }
  const i=headers[0];let first=i,last=i,sawFooter=false,blank=false;
  if(starts.length){if(starts[0]>=i||lines.slice(starts[0]+1,i).some(l=>l.text))fail();first=starts[0];}
  for(let j=i+1;j<lines.length;j++){
    const line=lines[j];if(line.masked)break;
    if(!line.text){blank=true;continue;}
    if(line.text===end){last=j;break;}
    // A normal Markdown blank line ends the callout. Only the record's own
    // validated hidden footer/end may follow, never unrelated quoted prose.
    if(!blank&&!sawFooter&&line.text.startsWith(">")&&!/^>\s*\[!/.test(line.text)){last=j;continue;}
    if(!sawFooter&&footer&&footer.test(line.text)){last=j;sawFooter=true;continue;}
    if(prefix&&line.text.startsWith(prefix))fail();
    break;
  }
  if(ends.length&&ends[0]!==last)fail();
  if(footers.length&&(!sawFooter||footers[0]<first||footers[0]>last))fail();
  return result(first,last,sawFooter);
}
// Preserve every byte of unrelated content; add only Markdown separators
// needed around a replacement now that hidden boundary lines are optional.
function replaceBlock(markdown,range,block){
  const nl=markdown.includes("\r\n")?"\r\n":"\n";
  if(!range)return block?markdown+(!markdown||/\r?\n\r?\n$/.test(markdown)?"":markdown.endsWith("\n")?nl:nl+nl)+block+nl:markdown;
  const before=markdown.slice(0,range.start),after=markdown.slice(range.end);
  if(!block)return before+after;
  return before+(before&&!/\r?\n\r?\n$/.test(before)?(before.endsWith("\n")?nl:nl+nl):"")+block+
    (after&&!/^\r?\n\r?\n/.test(after)?(after.startsWith("\n")||after.startsWith("\r\n")?nl:nl+nl):"")+after;
}
// Repair only the exact plugin boundary tokens if Enter/Backspace moved
// them onto a visible line. All visible text and IDs stay authoritative.
function normalizeBoundaries(markdown, kind) {
  const input=String(markdown), nl=input.includes("\r\n")?"\r\n":"\n";
  const lines=input.split(/\r?\n/), out=[]; let fence="", frontmatter=lines[0]?.trim()==="---";
  const token=new RegExp("<!-- daily-life-log:"+kind+":(?:start|end) -->"+(kind==="exercise"?"|<!-- daily-life-log:exercise:data [^\\r\\n]*? -->":kind==="expenses"?"|<!-- daily-life-log:expenses:skipped [^\\r\\n]*? -->":""),"g");
  for(let i=0;i<lines.length;i++){
    const line=lines[i], trimmed=line.trim();
    if(frontmatter){out.push(line);if(i>0&&/^(---|\.\.\.)$/.test(trimmed))frontmatter=false;continue;}
    const match=/^(\x60{3,}|~{3,})/.exec(trimmed.replace(/^(?:>\s*)+/,""))?.[1];
    if(fence||match){out.push(line);if(!fence)fence=match;else if(match?.[0]===fence[0]&&match.length>=fence.length)fence="";continue;}
    const found=[...line.matchAll(token)];
    if(!found.length){out.push(line);continue;}
    let cursor=0;
    for(const marker of found){
      const visible=line.slice(cursor,marker.index);
      if(visible.trim() && visible.trim()!==">") out.push(visible.trimEnd());
      out.push(marker[0]);cursor=marker.index+marker[0].length;
    }
    const tail=line.slice(cursor); if(tail.trim())out.push(tail);
  }
  if(kind==="expenses"){
    for(let i=1;i<out.length;i++){
      const id=/^\s*(?:>\s*)?(<!-- daily-life-log:expense:id [A-Za-z0-9_-]+ -->)\s*$/.exec(out[i]);
      if(id&&/^> - (?:\*\*)?¥\d/.test(out[i-1])&&!out[i-1].includes("daily-life-log:expense:id")){
        out[i-1]=out[i-1].trimEnd()+" "+id[1];out.splice(i,1);i--;
      }
    }
  }
  return out.join(nl);
}
return { locateVisible, normalizeBoundaries, replaceBlock };

})();

const friendlyMetadata = (() => {
"use strict";
// One native, collapsed, readable appendix. Its structured bullet list is the
// only stored representation; old JSON is reconstructed only in memory.
const CALLOUT="time-list-metadata";
const HEADER=/^> \[!time-list-metadata\](?:[+-])?(?:\s+.*)?$/i;
const TYPES={exercise:{prefix:"daily-life-log:exercise:data ",label:"运动记录附加信息"},skipped:{prefix:"daily-life-log:expenses:skipped ",label:"已跳过固定消费"},runtime:{prefix:"time-list-runtime:",label:"计时与任务附加信息"}};
const LABELS={version:"数据版本",records:"记录列表",id:"记录编号",project:"运动项目",minutes:"时长（分钟）",content:"内容",details:"详情",sig:"记录校验值",hour:"运动时间（小时）",tags:"训练选项",measurements:"训练指标",segments:"训练部位",metrics:"运动数据",name:"名称",value:"数值",unit:"单位",sets:"组数",movement:"动作",weight:"重量",reps:"次数",steps:"步数",distance:"距离",calories:"活动热量",activePomodoro:"当前计时",dismissedHabitTasks:"已略过的习惯任务",taskId:"任务编号",startedAt:"开始时间（UTC）",pausedAt:"暂停时间（UTC）",pausedMs:"累计暂停（毫秒）",isPaused:"已暂停"};
const KEYS=Object.fromEntries(Object.entries(LABELS).map(([k,v])=>[v,k]));
function fail(){throw Error("日记补充信息格式损坏，请展开核对；未覆盖原记录");}
function valid(kind,value){
 if(kind==="exercise")return value?.version===2&&Array.isArray(value.records)&&value.records.every(r=>r&&typeof r.id==="string"&&typeof r.project==="string"&&Number.isFinite(r.minutes));
 if(kind==="skipped")return Array.isArray(value)&&value.every(id=>typeof id==="string"&&/^fixed-.+-\d{4}-\d{2}-\d{2}$/.test(id));
 return value&&typeof value==="object"&&!Array.isArray(value)&&(Object.hasOwn(value,"activePomodoro")||Object.hasOwn(value,"dismissedHabitTasks"));
}
function comment(line){
 const match=/^<!-- (daily-life-log:exercise:data |daily-life-log:expenses:skipped |time-list-runtime:)(.*?) -->$/.exec(line);if(!match)return null;
 const kind=Object.keys(TYPES).find(k=>TYPES[k].prefix===match[1]);
 try{const value=JSON.parse(match[2]);if(!valid(kind,value))return null;return {kind,value};}catch{return null;}
}
function describe(line){const item=comment(line);return item?TYPES[item.kind].label:null;}
function scan(markdown){
 const lines=String(markdown).match(/[^\n]*\n|[^\n]+$/g)||[];let offset=0,fence="",frontmatter=false;
 return lines.map((raw,i)=>{const text=raw.replace(/\r?\n$/,""),trimmed=text.trim(),from=offset;offset+=raw.length;
  if(i===0&&trimmed==="---")frontmatter=true;
  const marker=/^\s*(`{3,}|~{3,})/.exec(trimmed.replace(/^(?:>\s*)+/,""))?.[1],masked=frontmatter||Boolean(fence)||Boolean(marker);
  if(frontmatter){if(i>0&&/^(---|\.\.\.)$/.test(trimmed))frontmatter=false;}else if(marker){if(!fence)fence=marker;else if(marker[0]===fence[0]&&marker.length>=fence.length)fence="";}
  return {text,raw,from,to:from+text.length,end:offset,masked};});
}
const nlOf=s=>s.includes("\r\n")?"\r\n":"\n";
function textEncode(value){return String(value).replace(/[&<>\\`*_#\[\]{}|「」：\r\n\t]/g,c=>`&#${c.codePointAt(0)};`);}
function textDecode(value){return value.replace(/&#(\d+);/g,(_m,n)=>{const code=Number(n);if(!Number.isInteger(code)||code>0x10ffff)fail();return String.fromCodePoint(code);});}
function labelFor(key){return Object.hasOwn(LABELS,key)?LABELS[key]:`其他字段「${textEncode(key)}」`;}
function keyFor(label){if(Object.hasOwn(KEYS,label))return KEYS[label];const m=/^其他字段「(.*)」$/.exec(label);if(!m)fail();return textDecode(m[1]);}
function scalar(val,key){if(val===null)return "无";if(typeof val==="boolean")return val?"是":"否";if(typeof val==="number"&&Number.isFinite(val)){
  if(["startedAt","pausedAt"].includes(key)&&Number.isSafeInteger(val)&&Math.abs(val)<=8640000000000000)return new Date(val).toISOString().replace("T"," ").replace("Z"," UTC");return String(val);
 }if(typeof val==="string"){
   if(key==="skippedRule"){const m=/^fixed-(.+)-(\d{4}-\d{2}-\d{2})$/.exec(val);if(m)return `规则编号「${textEncode(m[1])}」 · 日期 ${m[2]}`;}
   return val?`「${textEncode(val)}」`:"（空）";
 }fail();}
function decodeScalar(token,key){if(token==="无")return null;if(token==="是")return true;if(token==="否")return false;if(token==="（空）")return "";
 const fixed=/^规则编号「(.*)」 · 日期 (\d{4}-\d{2}-\d{2})$/.exec(token);if(fixed)return `fixed-${textDecode(fixed[1])}-${fixed[2]}`;
 const str=/^「(.*)」$/.exec(token);if(str)return textDecode(str[1]);
 if(["startedAt","pausedAt"].includes(key)&&/^(?:\d{4}|[+-]\d{6})-\d\d-\d\d[ T]\d\d:\d\d:\d\d\.\d{3}(?:Z| UTC)$/.test(token)){const n=Date.parse(token.replace(" UTC","Z").replace(" ","T"));if(Number.isFinite(n))return n;fail();}
 if(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(token)&&Number.isFinite(Number(token)))return Number(token);fail();}
function encodeNode(output,label,value,depth,key){const indent="  ".repeat(depth),head=`> ${indent}- ${label}：`;
 if(Array.isArray(value)){output.push(head+"列表");value.forEach((v,i)=>encodeNode(output,`第 ${i+1} 项`,v,depth+1,label===TYPES.skipped.label?"skippedRule":""));}
 else if(value&&typeof value==="object"){output.push(head+"详情");for(const [k,v] of Object.entries(value))encodeNode(output,labelFor(k),v,depth+1,k);}
 else output.push(head+scalar(value,key));}
// The ordinary v2 exercise payload contains matching keys only. Keep its
// human-facing form to one index line per session, not a second workout list.
// Nonstandard/older payloads use the general tree so nothing is discarded.
const EXERCISE_INDEX="运动记录索引";
const COMPACT_KEYS=["id","project","minutes","content","details","sig"];
function compactExercise(data){return Object.keys(data).join(",")==="version,records"&&data.version===2&&data.records.every(r=>Object.keys(r).join(",")===COMPACT_KEYS.join(",")&&r.content===""&&r.details===""&&typeof r.sig==="string");}
function encodeExerciseIndex(lines,data){lines.push(`> - **${EXERCISE_INDEX}**`);for(const r of data.records)lines.push(`>   - 项目：${scalar(r.project)} · 时长：${scalar(r.minutes)} 分钟 · 编号：${scalar(r.id)} · 校验：${scalar(r.sig)}`);}
function parseTree(lines){let i=0;
 // Expand the compact index directly into the exact legacy v2 shape.
 const indexHeader=`- **${EXERCISE_INDEX}**`;
 const index=lines.indexOf(indexHeader);let compact=null;
 if(index>=0){let end=index+1;const records=[];while(end<lines.length&&lines[end].startsWith("  - ")){const m=/^  - 项目：(「.*?」) · 时长：(.*?) 分钟 · 编号：(「.*?」) · 校验：(「.*?」|（空）)$/.exec(lines[end++]);if(!m)fail();records.push({id:decodeScalar(m[3],"id"),project:decodeScalar(m[1],"project"),minutes:decodeScalar(m[2],"minutes"),content:"",details:"",sig:decodeScalar(m[4],"sig")});}compact={version:2,records};if(!valid("exercise",compact))fail();lines=[...lines.slice(0,index),...lines.slice(end)];}
 lines=lines.map(line=>{const m=/^- \*\*(.*?)\*\*$/.exec(line);if(!m)return line;const kind=Object.keys(TYPES).find(k=>TYPES[k].label===m[1]);if(!kind)fail();return `- ${m[1]}：${kind==="skipped"?"列表":"详情"}`;});
 function read(depth,key){const line=lines[i++];const m=/^( *)- (.*?)：(.*)$/.exec(line||"");if(!m||m[1].length!==depth*2)fail();const label=m[2],token=m[3];
  if(token==="列表"){const value=[];while(i<lines.length&&lines[i].startsWith("  ".repeat(depth+1)+"- ")){const node=read(depth+1,"");if(node.label!==`第 ${value.length+1} 项`)fail();value.push(node.value);}return {label,value};}
  if(token==="详情"){const value=Object.create(null);while(i<lines.length&&lines[i].startsWith("  ".repeat(depth+1)+"- ")){const next=/^\s*- (.*?)：/.exec(lines[i]);if(!next)fail();const k=keyFor(next[1]);if(Object.hasOwn(value,k))fail();value[k]=read(depth+1,k).value;}return {label,value};}
  return {label,value:decodeScalar(token,key)};
 }
 const entries=compact?{exercise:compact}:{};while(i<lines.length){const node=read(0,"");const kind=Object.keys(TYPES).find(k=>TYPES[k].label===node.label);if(!kind||Object.hasOwn(entries,kind)||!valid(kind,node.value))fail();entries[kind]=node.value;}
 if(!Object.keys(entries).length)fail();return entries;
}
function legacyWrappers(markdown){let text=String(markdown);const lines=scan(text),ranges=[];for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked||!HEADER.test(line.text)||!lines[i+1]?.text.startsWith("> <!--"))continue;const next=lines[++i],payload=next.text.slice(2);if(!comment(payload))fail();ranges.push({from:line.from,to:next.to,text:payload,block:true});}for(const r of [...ranges].reverse())text=text.slice(0,r.from)+r.text+text.slice(r.to);return {text,ranges};}
function appendix(markdown){const lines=scan(markdown);let found=null;for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked||!HEADER.test(line.text))continue;if(lines[i+1]?.text.startsWith("> <!--"))continue;if(found)fail();const content=[];let j=i+1;while(j<lines.length&&!lines[j].masked&&lines[j].text.startsWith("> ")&&!/^>\s*\[!/.test(lines[j].text)){content.push(lines[j].text.slice(2));j++;}
  const entries=parseTree(content);if(!content.length)fail();const last=lines[j-1];found={from:line.from,to:last.to,end:last.end,entries,block:true};i=j-1;}
 return found;}
// Generated footer separators exist only to isolate internal markers. Remove
// one such blank immediately before a marker, never surrounding real text.
function extract(markdown){const lines=scan(markdown),data={};const remove=new Set();for(let i=0;i<lines.length;i++){const line=lines[i];if(line.masked)continue;const item=comment(line.text);if(!item){if(/^<!-- (?:daily-life-log:exercise:data |daily-life-log:expenses:skipped |time-list-runtime:)/.test(line.text))fail();continue;}if(Object.hasOwn(data,item.kind))fail();data[item.kind]=item.value;remove.add(i);if(i>0&&!lines[i-1].text.trim()&&!remove.has(i-1))remove.add(i-1);}
 return {body:lines.filter((_l,i)=>!remove.has(i)).map(l=>l.raw).join(""),data};}
function commentText(kind,value){const json=JSON.stringify(value).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/-/g,"\\u002d");return `<!-- ${TYPES[kind].prefix}${json} -->`;}
function addAtEnd(body,marker){const nl=nlOf(body);return body+(body.endsWith("\n")?nl:nl+nl)+marker+nl;}
function insertFooter(body,kind,value){const marker=commentText(kind,value),nl=nlOf(body);
 if(kind==="runtime")return addAtEnd(body,marker);
 const header=kind==="exercise"?"> [!time-list-exercise] 运动记录":"> [!time-list-expenses] 消费记录",lines=scan(body),hits=lines.flatMap((l,i)=>!l.masked&&l.text.trim()===header?[i]:[]);
 if(hits.length>1)fail();if(!hits.length){
  const start=`<!-- daily-life-log:${kind==="skipped"?"expenses":"exercise"}:start -->`,end=`<!-- daily-life-log:${kind==="skipped"?"expenses":"exercise"}:end -->`;
  const starts=lines.filter(l=>!l.masked&&l.text.trim()===start),ends=lines.filter(l=>!l.masked&&l.text.trim()===end);
  if(starts.length||ends.length){if(starts.length!==1||ends.length!==1||starts[0].from>=ends[0].from)fail();const at=ends[0].from;return body.slice(0,at)+nl+marker+nl+body.slice(at);}
  return addAtEnd(body,marker);
 }
 let j=hits[0]+1;while(j<lines.length&&!lines[j].masked&&/^>/.test(lines[j].text)&&!/^>\s*\[!/.test(lines[j].text))j++;
 const at=lines[j-1].end,before=body.slice(0,at),after=body.slice(at);
 return before+(before.endsWith("\n")?nl:nl+nl)+marker+nl+after;
}
function unpack(markdown){const legacy=legacyWrappers(markdown);let text=legacy.text;const box=appendix(text);if(!box)return {text,folded:legacy.ranges.length>0};
 // The appendix can be moved by the user; restore metadata next to its owning
 // readable record, rather than relying on fragile line numbers.
 const lines=scan(text),headerIndex=lines.findIndex(l=>l.from===box.from);let from=box.from;if(headerIndex>0&&!lines[headerIndex-1].text.trim())from=lines[headerIndex-1].from;
 let body=text.slice(0,from)+text.slice(box.end);const existing=extract(body).data;
 for(const kind of Object.keys(box.entries)){if(Object.hasOwn(existing,kind))fail();body=insertFooter(body,kind,box.entries[kind]);}
 return {text:body,folded:true};}
function fold(markdown){const original=unpack(markdown).text,{body,data}=extract(original);if(!Object.keys(data).length)return original;
 const lines=[`> [!${CALLOUT}]- 补充信息`];for(const kind of Object.keys(TYPES)){if(Object.hasOwn(data,kind)){if(kind==="exercise"&&compactExercise(data[kind])){encodeExerciseIndex(lines,data[kind]);continue;}const at=lines.length;encodeNode(lines,TYPES[kind].label,data[kind],0,"");lines[at]=`> - **${TYPES[kind].label}**`;}}
 return addAtEnd(body,lines.join(nlOf(original)));
}
function snapshot(markdown){const {body,data}=extract(unpack(markdown).text);return {body:body.replace(/(?:\r?\n)+$/,""),data};}
function equivalent(a,b){const x=snapshot(a),y=snapshot(b);return x.body===y.body&&Object.keys(TYPES).every(k=>JSON.stringify(x.data[k])===JSON.stringify(y.data[k]));}
function update(markdown,updater,enabled=false){const decoded=unpack(markdown),next=updater(decoded.text);if(next===decoded.text)return markdown;return enabled||decoded.folded?fold(next):next;}
function ranges(markdown){try{const box=appendix(String(markdown));const prior=legacyWrappers(markdown).ranges.map(({from,to,block})=>({from,to,block}));return box?[...prior,{from:box.from,to:box.to,block:true}]:prior;}catch{return [];}}
return {describe,unpack,fold,update,ranges,equivalent};

})();

const exerciseConfig = (() => {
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
const { locateVisible, normalizeBoundaries, replaceBlock } = visibleCallout;
const START = "<!-- daily-life-log:activity:start -->";
const END = "<!-- daily-life-log:activity:end -->";
function locate(markdown) {
  return locateVisible(markdown, "> [!time-list-exercise] 当天活动数据", START, END, undefined, {});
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
  markdown=normalizeBoundaries(markdown,"activity");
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
  markdown=normalizeBoundaries(markdown,"activity");
  const current = read(markdown);
  if (JSON.stringify(current) !== JSON.stringify(normalize(base))) throw new Error("全天活动数据已被外部修改，请刷新核对；草稿已保留");
  const next = normalize(draft);
  const range = locate(markdown);
  const lines = ["> [!time-list-exercise] 当天活动数据"];
  if (next.steps !== undefined) lines.push(`> - 全天步数：${next.steps} 步`);
  if (next.calories !== undefined) lines.push(`> - 全天活动热量：${next.calories} kcal`);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  const block = Object.keys(next).length ? lines.join(newline) : "";
  return replaceBlock(markdown,range,block);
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
  const submit = form.createEl("button", { text: "保存全天数据", attr: { type: "submit" } });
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
      day.activityMessage = "";
      plugin.notifyRecord?.("已记录");
    } catch (error) { day.activityMessage = error.message; }
    finally { day.activitySaving = false; plugin.render(); }
  });
  if (day.activityError || day.activityMessage) details.createEl("p", { text: day.activityError || day.activityMessage, attr: { role: "status" } });
}
function metadataRanges(markdown) {
  try {
    const range = locate(markdown);
    if (!range) return [];
    return [!range.missingStart && { from: range.start, to: range.start + START.length, block: true }, !range.missingEnd && { from: range.end - END.length, to: range.end, block: true }].filter(Boolean);
  } catch { return []; }
}
return { read, write, normalize, sync, render, metadataRanges };

})();

const exerciseModel = (() => {
"use strict";
const options = exerciseOptions;
const { locateVisible, normalizeBoundaries, replaceBlock } = visibleCallout;
const friendly = friendlyMetadata;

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
  if(record.hour!==undefined&&!/^(?:[01]\d|2[0-3])$/.test(String(record.hour)))throw new Error("运动时间格式不正确");
  options.validate(record);
  return record;
}
function locate(markdown) {
  return locateVisible(markdown, "> [!time-list-exercise] 运动记录", START, END, /^<!-- daily-life-log:exercise:data .* -->$/, {legacy:true,standaloneFooter:true});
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
  markdown = normalizeBoundaries(friendly.unpack(markdown).text, "exercise");
  const range = locate(markdown);
  if (!range) return [];
  const block = markdown.slice(range.start, range.end);
  // A fully deleted visible card must never resurrect old hidden sessions.
  if(range.orphanFooter){decodeMetadata(block);return [];}
  if (range.visibleOnly) {
    const visible = block.slice(range.missingStart ? 0 : START.length, range.missingEnd ? block.length : block.lastIndexOf(END));
    return parseVisible(visible.replace(/\r\n/g, "\n").trim(), []);
  }
  const { data, match, hasVisible } = decodeMetadata(block);
  if (hasVisible) {
    const visible = block.slice(range.missingStart ? 0 : START.length, match.index).replace(/\r\n/g, "\n").trim();
    return parseVisible(visible, data.records);
  }
  return data.records;
}
function unescapeText(text) {
  return text.replace(/\\([\\`*_{}\[\]()#+.!|~-])/g, "$1")
    .replace(/&#8203;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function recordSignature(value) {
  // A compact stable fingerprint distinguishes equal-duration sessions.
  // Full notes, options and measurements remain solely in visible Markdown.
  const text=JSON.stringify([value.project,value.minutes,value.content,value.details,options.extras(value),...(value.hour?[value.hour]:[])]);
  let hash=14695981039346656037n;
  for(const char of text){hash=BigInt.asUintN(64,(hash^BigInt(char.codePointAt(0)))*1099511628211n);}
  return hash.toString(36);
}
function parseVisible(visible, previous) {
  const records = [];
  let current = null;
  let field = null;
  let tagGroup = "";
  for (const rawLine of visible.split("\n")) {
    const line = rawLine.replace(/^> ?/, "");
    if (/^\[!time-list-exercise\] 运动记录\s*$/.test(line)) continue;
    if (!line.trim() || /^###\s+运动记录\s*$/.test(line)) continue;
    // Obsidian inserts an empty list item when Enter is pressed on a list row.
    if (/^\s*[-+*]\s*$/.test(line)) { field = null; continue; }
    const header = /^- \*\*(.*?)\*\*\s*·\s*(\d+(?:\.\d+)?)\s*分钟(?:\s|&nbsp;|&#x20;)*$/.exec(line);
    if (header) {
      current = { id: "", project: unescapeText(header[1]), minutes: Number(header[2]), content: "", details: "" };
      records.push(current); field = null; tagGroup = ""; continue;
    }
    if (current) {
      const timeLine = /^  - 运动时间：((?:[01]\d|2[0-3]))时$/.exec(line);
      if(timeLine){current.hour=timeLine[1];field=null;tagGroup="";continue;}
      const nested = tagGroup && /^    - (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line);
      if (nested) {
        const name = tagGroup + " · " + unescapeText(nested[1]);
        const value = options.numeric(nested[2], "指标");
        (current.measurements ||= []).push({ name, unit: unescapeText(nested[3] || ""), value }); field = null; continue;
      }
      tagGroup = "";
      const measurement = /^  - 指标 (.*?)：([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?: (.*))?$/.exec(line) || /^  - 指标 (.*?)：([^ ]+)(?: (.*))?$/.exec(line);
      if (measurement) {
        const value = options.numeric(measurement[2], "指标");
        (current.measurements ||= []).push({ name: unescapeText(measurement[1]), unit: unescapeText(measurement[3] || ""), value });
        field = null; continue;
      }
      const tagLine = /^  - 训练选项：(.*)$/.exec(line);
      if (tagLine) { const tags = tagLine[1].split(" / ").map(unescapeText); current.tags = [...new Set([...(current.tags || []), ...tags])]; tagGroup = tags.length === 1 ? tags[0] : ""; field = null; continue; }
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
  const same = (a, b) => typeof b.sig === "string" ? recordSignature(a) === b.sig : ["project", "minutes", "content", "details"].every((key) => a[key] === b[key]) && JSON.stringify(options.extras(a)) === JSON.stringify(options.extras(b)) && (a.hour||"")===(b.hour||"");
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
// Summaries group measurements by their selected training option rather than repeating it.
function detailLines(record, preset) {
  const groups = new Map();
  const get = (name) => { if (!groups.has(name)) groups.set(name, []); return groups.get(name); };
  const equivalent = (a,b) => a===b || ["走路","步行"].includes(a) && ["走路","步行"].includes(b);
  const add = (name, text) => { if (text && !get(name).includes(text)) get(name).push(text); };
  const tags = record.tags || [];
  const configuredTags = (preset?.tags || []).filter(tag => tags.includes(tag));
  const orderedTags = [...new Set([...configuredTags, ...tags])];
  for (const tag of orderedTags) get(tag);
  const measureText = (name,value,unit,display) => {
    const redundant = ["重量","组数"].includes(name) && unit
      || (name === "项目" && unit === "项") || (name === "次数" && unit === "次");
    const number = String(value)+(unit?" "+unit:"");
    const omitName = display === "仅数值" || (display !== "名称+数值" && redundant);
    return omitName ? number : name+" "+number;
  };
  // Use the form's configured field order for display only. The canonical
  // stored order/signature remains unchanged, and retired fields stay visible.
  const scoped = (preset?.fields || []).filter(field => field.scope === "按内容");
  const session = (preset?.fields || []).filter(field => field.scope === "本次");
  const fields = new Map([
    ...orderedTags.flatMap(tag => scoped.map(field => [tag + " · " + field.name, field])),
    ...session.map(field => [field.name, field]),
  ]);
  const fieldOrder = new Map([...fields.keys()].map((name,index) => [name,index]));
  const measurements = [...(record.measurements || [])].sort((a,b) =>
    (fieldOrder.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (fieldOrder.get(b.name) ?? Number.MAX_SAFE_INTEGER));
  for (const item of measurements) {
    if (item.value === undefined) continue;
    const split = item.name.indexOf(" · ");
    const name = split >= 0 ? item.name.slice(0,split) : "";
    const label = split >= 0 ? item.name.slice(split+3) : item.name;
    // Distinct custom metrics may look identical when their names are hidden;
    // neither value should disappear from the display.
    get(name).push(measureText(label,item.value,item.unit,fields.get(item.name)?.display));
  }
  for (const part of record.segments || []) {
    get(part.name); add(part.name,part.movement);
    if (part.weight !== undefined) add(part.name,part.weight+" kg");
    if (part.sets !== undefined) add(part.name,part.sets+" 组");
    if (part.reps !== undefined) add(part.name,part.reps+" 次/组");
  }
  for (const [key,label,unit] of [["steps","步数","步"],["distance","距离","km"],["calories","活动热量","kcal"]]) {
    if (record.metrics?.[key] !== undefined) add("",measureText(label,record.metrics[key],unit));
  }
  return [...groups].map(([name,parts]) => [name && !equivalent(name,record.project) ? name : "",...parts].filter(Boolean).join(" · ")).filter(Boolean);
}
function renderVisible(records) {
  const lines = ["### 运动记录", ""];
  for (const record of records) {
    lines.push(`- **${escapeText(record.project).replace(/\r?\n/g, " ")}** · ${record.minutes} 分钟`);
    if(record.hour)lines.push("  - 运动时间："+record.hour+"时");
    for (const [key, label] of [["content", "文字备注"], ["details", "训练细节"]]) {
      if (!record[key]) continue;
      const content = record[key].split(/\r?\n/).map(escapeText);
      lines.push(`  - ${label}：${content[0]}`);
      for (const line of content.slice(1)) lines.push(`    ${line || "&#8203;"}`);
    }
    const grouped = new Set();
    for (const tag of record.tags || []) {
      const matches = (record.measurements || []).filter(item => !grouped.has(item.name) && item.name.startsWith(tag + " · "));
      lines.push("  - 训练选项：" + escapeText(tag));
      for (const item of matches) {
        const label = item.name.slice(tag.length + 3);
        lines.push("    - " + escapeText(label) + "：" + item.value + (item.unit ? " " + escapeText(item.unit) : ""));
        grouped.add(item.name);
      }
    }
    for (const item of record.measurements || []) if (!grouped.has(item.name)) lines.push(`  - 指标 ${escapeText(item.name)}：${item.value}${item.unit ? ` ${escapeText(item.unit)}` : ""}`);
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
  return friendly.update(markdown,raw=>writeRecordsCanonical(raw,records));
}
function writeRecordsCanonical(markdown, records) {
  markdown = normalizeBoundaries(markdown, "exercise");
  readRecords(markdown); // Refuse to overwrite damaged or duplicate blocks.
  records.forEach(validateRecord);
  const range = locate(markdown);
  const newline = markdown.includes("\r\n") ? "\r\n" : "\n";
  // Keep the v2 minimum fields readable on older clients, but omit duplicated
  // notes, options, and measurements. The signature preserves precise ID matching.
  const compact = records.map(record => ({ id:record.id, project:record.project, minutes:record.minutes, content:"", details:"", sig:recordSignature(record) }));
  const json = JSON.stringify({ version: 2, records: compact }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/-/g, "\\u002d");
  const callout = ["> [!time-list-exercise] 运动记录", ...renderVisible(records).split("\n").slice(2).map((line) => `> ${line}`)].join("\n");
  const block = records.length ? [callout, "", `<!-- daily-life-log:exercise:data ${json} -->`].join("\n").replace(/\n/g, newline) : "";
  return replaceBlock(markdown,range,block);
}
function changeRecord(markdown, record, base, remove = false) {
  const records = readRecords(markdown);
  const index = records.findIndex((r) => r.id === record.id);
  const fingerprint = (value) => JSON.stringify([value.id, value.project, value.minutes, value.content, value.details, options.extras(value),value.hour||""]);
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
    if (range.visibleOnly) {
      const ranges = [];
      if (!range.missingStart) ranges.push({ from: range.start, to: range.start + START.length, block: true });
      if (!range.missingEnd) ranges.push({ from: range.end - END.length, to: range.end, block: true });
      return ranges;
    }
    const { hasVisible } = decodeMetadata(block);
    const lines = [];
    let offset = range.start;
    for (const line of block.split("\n")) {
      lines.push({ text: line, from: offset, to: offset + line.length });
      offset += line.length + 1;
    }
    const first = lines[0];
    const last = lines[lines.length - 1];
    const ranges = range.missingStart ? [] : [{ from: first.from, to: first.to, block: true }];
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
return { PROJECTS, projectColor, detailLines, validateRecord, readRecords, writeRecords, changeRecord, metadataRanges };

})();

const exerciseGeneratedFields = (() => {
"use strict";

function fieldName(spec, tag = "") {
  return tag ? `${tag} · ${spec.name}` : spec.name;
}

function applies(spec, tags) {
  return !spec.applicableTags?.length || tags.some(tag => spec.applicableTags.includes(tag));
}
function configuredFields(preset, tags) {
  return (preset.fields || []).flatMap((spec) => {
    const selections = spec.scope === "按内容"
      ? tags.filter(tag => applies(spec, [tag]))
      : applies(spec, tags) ? [""] : [];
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
      const before = draft.tags || [];
      draft.tags = active ? before.filter((item) => item !== tag) : [...before, tag];
      if (active) {
        const retained = new Set(configuredFields(preset, draft.tags).map(spec => spec.name));
        const removed = new Set(configuredFields(preset, before).filter(spec => !retained.has(spec.name)).map(spec => spec.name));
        // Explicitly removing a tag also removes its historical tag-specific data.
        // Unrelated edits never remove historical fields hidden by a config change.
        draft.measurements = (draft.measurements || []).filter(item => !removed.has(item.name) && !item.name.startsWith(tag + " · "));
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
      const matching = scopedFields.filter(spec => applies(spec, [tag]));
      if (!matching.length) continue;
      const card = host.createDiv({ cls: "time-list-exercise-measurement-card" });
      card.createEl("strong", { cls: "time-list-exercise-measurement-heading", text: tag });
      for (const spec of matching) renderMeasurement(card, spec, tag);
    }
  }
  const sessionFields = preset.fields.filter((spec) => spec.scope === "本次" && applies(spec, draft.tags || []));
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
const dateBar = recordDate;
const options = exerciseOptions;
const fieldsUI = exerciseFields;
const activity = exerciseActivity;
const configFile = exerciseConfig;
const generated = exerciseGeneratedFields;
const hourPicker = recordHourPicker;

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
      ...(hourPicker.normalizeHour(draft.hour)?{hour:hourPicker.normalizeHour(draft.hour)}:{}),
      ...options.extras(draft),
    };
    model.validateRecord(next);
    day.saving = true;
    day.error = "";
    plugin.render();
    let savedSnapshot;
    const base = record || day.base;
    await plugin.mutateDailyNote(date, (markdown) => {
      const nextMarkdown = model.changeRecord(markdown, next, base, remove);
      savedSnapshot = { records: model.readRecords(nextMarkdown) };
      try { savedSnapshot.activity = activity.read(nextMarkdown); }
      catch (error) { savedSnapshot.activityError = error.message; }
      return nextMarkdown;
    }, !remove, () => {
      // The write has succeeded. All views must see the committed day without
      // waiting for a full history scan or an unrelated shortcut-template save.
      if (ui.folder !== plugin.settings.dailyFolder) return;
      day.records = savedSnapshot.records;
      (plugin.exerciseSnapshots ||= new Map()).set(date, savedSnapshot);
      if (date === localDate()) plugin.summaryExercise = { date, ...savedSnapshot };
      activity.sync(day, savedSnapshot.activity, savedSnapshot.activityError);
      if (!remove || day.base?.id === next.id) {
        day.draft = {}; day.base = null; day.customMinutesOpen = false; day.notesOpen = undefined;
      }
      day.projectDrafts = Object.create(null);
      day.confirmDelete = null;
      day.message = "";
      plugin.render();
      plugin.notifyRecord?.(remove ? "已删除" : "已记录");
    });
    let templateWarning = "";
    if (!remove && day.rememberTemplate !== false && typeof plugin.savePluginData === "function") {
      const previous = plugin.settings.exerciseTemplates;
      plugin.settings.exerciseTemplates = { ...(previous || {}), [next.project]: options.template(next) };
      try { await plugin.savePluginData(); }
      catch { plugin.settings.exerciseTemplates = previous; templateWarning = "；但快捷模板未保存，可稍后重试"; }
    }
    day.message = templateWarning ? "训练已保存，但快捷模板未保存，可稍后重试" : "";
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
  dateBar.render(parent, date, "训练", (value) => { if (!validDate(value)) return false; ui.date = value; plugin.render(); return true; }, iconButton);
  if (plugin.exerciseConfigError) parent.createEl("p", { cls: "time-list-exercise-feedback", text: plugin.exerciseConfigError });
  if (!day.loaded) {
    parent.createEl("p", { text: day.error || "正在读取运动记录…" });
    if (!day.loading && !day.error) void load(plugin, ui, day, date);
  }
  if (day.loaded && (!fileMode || configured)) {
  const form = parent.createEl("form", { cls: `time-list-exercise-form${configured ? " time-list-exercise-form--configured" : ""}` });
  const selectHour=hourPicker.create(form);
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
        const editConfig = group.createEl("button", { text: "+", cls: "time-list-exercise-config-button", attr: { type: "button", "aria-label": "编辑运动配置文件" } });
        editConfig.addEventListener("click", async () => {
          try { await configFile.openAt(plugin); }
          catch (error) { day.error = error.message; plugin.render(); }
        });
      } else {
        inputHost = group.createEl("details", { cls: "time-list-exercise-custom-project" });
        inputHost.open = Boolean(day.customProjectOpen || (day.draft.project && !model.PROJECTS.includes(day.draft.project)));
        inputHost.createEl("summary", { text: "+", attr: { "aria-label": "自定义及其他运动项目" } });
        inputHost.addEventListener("toggle", () => { day.customProjectOpen = inputHost.open; });
      }
    }
    const label = configured && key === "project" ? null : inputHost.createEl("label", { cls: "time-list-exercise-field" });
    if (key !== "minutes" && key !== "content") label?.createSpan({ text: title });
    const input = label?.createEl(key === "minutes" ? "select" : type === "textarea" ? "textarea" : "input", { attr: { type, placeholder, "aria-label": title } });
    if (key === "minutes") {
      const hour=selectHour(group,"运动时间","时间（选填）",value=>{if(value)day.draft.hour=value;else delete day.draft.hour;});
      hour.setValue(day.draft.hour);hour.button.disabled=Boolean(day.saving);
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
  const submit = actions.createEl("button", { text: day.base ? "保存修改" : "保存训练", cls: "time-list-exercise-save", attr: { type: "submit" } });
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
    const row = parent.createDiv({ cls: "time-list-exercise-record",attr:{"data-trajectory-target":"exercise:"+record.id} });
    const rowHead = row.createDiv({ cls: "time-list-exercise-record-heading" });
    rowHead.createEl("strong", { text: record.project, attr: { style: `color:${model.projectColor(record.project)}` } });
    rowHead.createSpan({ cls: "time-list-exercise-record-duration", text: `${record.hour?record.hour+"时 · ":""}${record.minutes} 分钟` });
    const remark = combinedRemark(record);
    if (remark) row.createEl("p", { text: remark });
    for (const text of model.detailLines(record, configured?.presets?.[record.project])) row.createEl("p", { text });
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

const expenseModel = (() => {
"use strict";
const { locateVisible, normalizeBoundaries, replaceBlock } = visibleCallout;
const friendly = friendlyMetadata;

const START = "<!-- daily-life-log:expenses:start -->";
const END = "<!-- daily-life-log:expenses:end -->";
const ID = /^[A-Za-z0-9_-]+$/;
const CATEGORIES = ["餐饮", "购物", "生活", "学习", "运动", "交通", "医疗", "其他"];
const PERIODS = [["daily", "每天"], ["weekly", "每周"], ["monthly", "每月"]];

function amountToCents(raw) {
  const value = String(raw ?? "").trim();
  const match = /^(\d*)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match || (!match[1] && !match[2])) throw new Error("金额需为正数，最多两位小数");
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("金额需为正数，最多两位小数");
  return cents;
}
function formatCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("金额格式不正确");
  return (Math.floor(cents / 100)) + "." + String(cents % 100).padStart(2, "0");
}
function normalizeRecord(record) {
  if (!record || typeof record.id !== "string" || !ID.test(record.id) || !Number.isSafeInteger(record.cents) || record.cents <= 0) throw new Error("消费记录格式错误");
  const category = typeof record.category === "string" ? record.category.trim() : "";
  const note = typeof record.note === "string" ? record.note.trim() : "";
  if (!category || /[\r\n]/.test(category) || /[\r\n]/.test(note)) throw new Error("类别不能为空，备注请填写一行");
  const review = record.review === "worth" || record.review === "regret" ? record.review : "";
  return { id: record.id, cents: record.cents, category, note, ...(review ? { review } : {}) };
}
function newId(prefix = "expense") { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
function recurringId(ruleId, date) { return "fixed-" + ruleId + "-" + date; }
function isRecurring(id) { return /^fixed-.+-\d{4}-\d{2}-\d{2}$/.test(id); }
function escapeText(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/·/g, "&#183;").replace(/([\\\x60*_{}\[\]()#+.!|~-])/g, "\\$1");
}
function unescapeText(text) {
  return text.replace(/\\([\\\x60*_{}\[\]()#+.!|~-])/g, "$1").replace(/&#183;/g, "·").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function locate(markdown) {
  return locateVisible(markdown, "> [!time-list-expenses] 消费记录", START, END, /^<!-- daily-life-log:expenses:skipped .* -->$/, {legacy:true,standaloneFooter:true});
}
function read(markdown) {
  markdown = normalizeBoundaries(friendly.unpack(markdown).text, "expenses");
  const range = locate(markdown);
  if (!range) return { records: [], skipped: [], exists: false };
  const records = [], skipped = [];
  const occurrences = new Map();
  const reserved = new Set([...String(markdown).slice(range.start, range.end).matchAll(/<!-- daily-life-log:expense:id ([A-Za-z0-9_-]+) -->/g)].map(match=>match[1]));
  let sawSkipped = false;
  for (const raw of String(markdown).slice(range.start, range.end).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || [START, END, "> [!time-list-expenses] 消费记录", ">"].includes(line) || /^>\s*-\s*$/.test(line)) continue;
    const tombstone = /^<!-- daily-life-log:expenses:skipped (.*?) -->$/.exec(line);
    if (tombstone) {
      if (sawSkipped) throw new Error("消费取消记录重复");
      sawSkipped = true;
      let data; try { data = JSON.parse(tombstone[1]); } catch { throw new Error("消费取消记录损坏"); }
      if (!Array.isArray(data) || data.some((id) => !ID.test(id) || !isRecurring(id))) throw new Error("消费取消记录损坏");
      skipped.push(...data); continue;
    }
    const tag = /[ \t]*<!-- daily-life-log:expense:id ([A-Za-z0-9_-]+) -->$/.exec(line);
    let visible = tag ? line.slice(0,tag.index) : line;
    const reviewTag = / · \[(值得|不值得)\]$/.exec(visible);
    const review = reviewTag ? (reviewTag[1] === "值得" ? "worth" : "regret") : "";
    if (reviewTag) visible = visible.slice(0,reviewTag.index);
    const row = /^> - (?:\*\*)?¥(\d+(?:\.\d{1,2})?)(?:\*\*)? · (.*?)(?: · (.*?))?$/.exec(visible);
    if (!row) throw new Error("消费正文格式暂无法识别，请核对日记；未覆盖原记录");
    const signature = JSON.stringify([row[1], row[2], row[3] || ""]);
    let repeat = (occurrences.get(signature) || 0) + 1;
    let hash = 0; for (const char of signature) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    const prefix = "expense-note-" + hash.toString(36) + "-";
    while (!tag && reserved.has(prefix + repeat)) repeat++;
    occurrences.set(signature, repeat);
    const id = tag?.[1] || prefix + repeat;
    reserved.add(id);
    records.push(normalizeRecord({ id, cents: amountToCents(row[1]), category: unescapeText(row[2]), note: unescapeText(row[3] || ""), review }));
  }
  if (new Set(records.map((item) => item.id)).size !== records.length) throw new Error("消费记录 ID 重复");
  return { records, skipped: [...new Set(skipped)], exists: true };
}
function write(markdown, state) {
  return friendly.update(markdown,raw=>writeCanonical(raw,state));
}
function writeCanonical(markdown, state) {
  markdown = normalizeBoundaries(markdown, "expenses");
  read(markdown); // Do not overwrite damaged records.
  const records = state.records.map(normalizeRecord);
  if (new Set(records.map((item) => item.id)).size !== records.length) throw new Error("消费记录 ID 重复");
  const skipped = [...new Set(state.skipped || [])];
  if (skipped.some((id) => !ID.test(id) || !isRecurring(id))) throw new Error("消费取消记录错误");
  const range = locate(markdown), nl = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = [];
  if (records.length) {
    lines.push("> [!time-list-expenses] 消费记录");
    for (const item of records) lines.push("> - **¥" + formatCents(item.cents) + "** · " + escapeText(item.category) + (item.note ? " · " + escapeText(item.note) : "") + (item.review ? " · [" + (item.review === "worth" ? "值得" : "不值得") + "]" : "") + " <!-- daily-life-log:expense:id " + item.id + " -->");
  }
  if (skipped.length && records.length) lines.push("");
  if (skipped.length) lines.push("<!-- daily-life-log:expenses:skipped " + JSON.stringify(skipped).replace(/-/g, "\\u002d") + " -->");
  const block = records.length || skipped.length ? lines.join(nl) : "";
  return replaceBlock(markdown,range,block);
}
function same(a, b) { return JSON.stringify(normalizeRecord(a)) === JSON.stringify(normalizeRecord(b)); }
function changeRecord(markdown, next, base = null, remove = false) {
  const state = read(markdown);
  const record = normalizeRecord(next), index = state.records.findIndex((item) => item.id === record.id);
  if (base && (index < 0 || !same(base, state.records[index]))) throw new Error("该消费记录已被外部修改或删除，请刷新后核对");
  if (!base && index >= 0) throw new Error("消费记录已存在，请刷新");
  if (remove) {
    if (index < 0) throw new Error("消费记录已不存在");
    state.records.splice(index, 1);
    if (isRecurring(record.id)) state.skipped.push(record.id);
  } else if (index >= 0) state.records[index] = record;
  else state.records.push(record);
  return write(markdown, state);
}
function ensureRecurring(markdown, records) {
  const state = read(markdown); let changed = false;
  for (const raw of records) {
    const record = normalizeRecord(raw);
    if (!isRecurring(record.id)) throw new Error("固定消费 ID 错误");
    if (state.records.some((item) => item.id === record.id) || state.skipped.includes(record.id)) continue;
    state.records.push(record); changed = true;
  }
  return changed ? write(markdown, state) : markdown;
}
function total(records) {
  return records.reduce((sum, record) => {
    const next = sum + record.cents;
    if (!Number.isSafeInteger(next)) throw new Error("消费金额过大");
    return next;
  }, 0);
}
function dayKey(date) { return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0"); }
function dateFromKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T12:00:00");
  return Number.isNaN(date.getTime()) || dayKey(date) !== value ? null : date;
}
function localDate() { return dayKey(new Date()); }
function shiftDate(value, offset) { const date = dateFromKey(value); if (!date) throw new Error("日期无效"); date.setDate(date.getDate() + offset); return dayKey(date); }
function normalizeRule(raw) {
  const record = normalizeRecord(raw);
  if (!PERIODS.some(([key]) => key === raw.period) || !dateFromKey(raw.start) || (raw.through && !dateFromKey(raw.through))) throw new Error("固定支出周期或日期无效");
  return { ...record, period: raw.period, start: raw.start, through: raw.through || "", enabled: raw.enabled !== false };
}
function dueDates(raw, today) {
  const rule = normalizeRule(raw);
  if (!dateFromKey(today)) throw new Error("日期无效");
  if (!rule.enabled || rule.start > today || rule.through >= today) return [];
  const start = dateFromKey(rule.start), dates = [];
  // Restart from the watermark efficiently, preserving the original weekly/monthly anchor.
  const min = rule.through && rule.through > rule.start ? shiftDate(rule.through, 1) : rule.start;
  if (rule.period === "monthly") {
    const anchor = start.getDate(), threshold = dateFromKey(min);
    let offset = Math.max(0, (threshold.getFullYear() - start.getFullYear()) * 12 + threshold.getMonth() - start.getMonth());
    for (let i = 0; i <= 1200; i++, offset++) {
      const target = new Date(start.getFullYear(), start.getMonth() + offset, 1, 12);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
      target.setDate(Math.min(anchor, last));
      const key = dayKey(target);
      if (key > today) return dates;
      if (key >= rule.start && key >= min && key > rule.through) dates.push(key);
    }
  } else {
    const step = rule.period === "weekly" ? 7 : 1;
    const a = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const t = dateFromKey(min);
    const b = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
    let key = shiftDate(rule.start, Math.max(0, Math.ceil((b - a) / 86400000 / step)) * step);
    for (let i = 0; i <= 3660; i++, key = shiftDate(key, step)) {
      if (key > today) return dates;
      if (key > rule.through) dates.push(key);
    }
  }
  throw new Error("固定支出需补记的日期过多，请缩短开始日期");
}
function metadataRanges(markdown) {
  try {
    const range = locate(markdown);
    if (!range) return [];
    const ranges = []; let offset = range.start;
    for (const raw of String(markdown).slice(range.start, range.end).split("\n")) {
      const text = raw.trim();
      if (text === START || text === END || /^<!-- daily-life-log:expenses:skipped \[.*\] -->$/.test(text)) ranges.push({ from: offset, to: offset + raw.replace(/\r$/, "").length, block: true });
      else {
        const match = / ?<!-- daily-life-log:expense:id [A-Za-z0-9_-]+ -->/.exec(raw);
        if (match) ranges.push({ from: offset + match.index, to: offset + match.index + match[0].length, block: false });
      }
      offset += raw.length + 1;
    }
    return ranges;
  } catch { return []; }
}

return { CATEGORIES, PERIODS, amountToCents, formatCents, normalizeRecord, newId, recurringId, isRecurring, read, write, changeRecord, ensureRecurring, total, localDate, dateFromKey, shiftDate, normalizeRule, dueDates, metadataRanges };

})();

const expenseConfig = (() => {
"use strict";
const model = expenseModel;

const HEADER = ["编号", "项目", "金额（元）", "类别", "周期", "开始日期", "状态"];

function splitCells(line) {
  const text = line.trim();
  if (!text.startsWith("|") || !text.endsWith("|")) throw new Error("固定支出请使用完整表格行");
  const cells = []; let cell = "", escaped = false;
  for (const char of text.slice(1, -1)) {
    if (escaped) { cell += char; escaped = false; }
    else if (char === "\\") escaped = true;
    else if (char === "|") { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim()); return cells;
}
function parse(markdown) {
  let section = false, found = false, header = false, divider = false, fence = false;
  const rules = [], seen = new Set();
  const lines = String(markdown || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (/^(\x60{3,}|~{3,})/.test(text)) { fence = !fence; continue; }
    if (fence) continue;
    if (/^##\s+/.test(text)) { section = /^##\s+固定支出\s*$/.test(text); if (section) { if (found) throw new Error("固定支出标题重复"); found = true; } continue; }
    if (!section || !text || /^<!--/.test(text)) continue;
    if (!text.startsWith("|")) throw new Error("固定支出第 " + (i + 1) + " 行应为规则表格");
    const cells = splitCells(text);
    if (!header) {
      if (JSON.stringify(cells) !== JSON.stringify(HEADER)) throw new Error("固定支出表头应为： " + HEADER.join(" | "));
      header = true; continue;
    }
    if (!divider) {
      if (cells.length !== 7 || cells.some((cell) => !/^:?-{3,}:?$/.test(cell))) throw new Error("固定支出表格分隔行不完整");
      divider = true; continue;
    }
    if (cells.every((cell) => !cell)) continue;
    if (cells.length !== 7) throw new Error("固定支出第 " + (i + 1) + " 行必须填写七列");
    const [id, note, amount, category, cycle, start, state] = cells;
    const period = model.PERIODS.find(([, label]) => label === cycle)?.[0];
    if (!id || !category || !period || !["启用","暂停"].includes(state)) throw new Error("固定支出第 " + (i + 1) + " 行字段不完整或周期、状态无效");
    if (seen.has(id)) throw new Error("固定支出编号重复：" + id);
    seen.add(id);
    try { rules.push(model.normalizeRule({ id, note, cents: model.amountToCents(amount), category, period, start, enabled: state === "启用" })); }
    catch (error) { throw new Error("固定支出第 " + (i + 1) + " 行：" + error.message); }
  }
  if (!found || !header || !divider) throw new Error("固定支出文档缺少「## 固定支出」表格");
  return rules;
}
function cell(value) { return String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]/g, " "); }
function template(rules = []) {
  const lines = [
    "# 固定支出", "",
    "一行一笔固定支出。周期填写「每天」「每周」「每月」，状态填写「启用」或「暂停」。",
    "编号必须唯一，可用英文字母、数字、短横线和下划线；修改已有规则时不要改编号。",
    "新规则从开始日期补记到今天。已有规则修改、暂停、删除只影响之后；删除当次消费不影响之后的周期。",
    "", "下面是示例（不会自动记账）：", "", "\x60\x60\x60text",
    "| breakfast | 早餐 | 12.00 | 餐饮 | 每天 | 2027-01-01 | 启用 |", "\x60\x60\x60", "",
    "## 固定支出", "",
    "| " + HEADER.join(" | ") + " |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rules.map((raw) => { const rule = model.normalizeRule(raw); return "| " + [rule.id, rule.note, model.formatCents(rule.cents), rule.category, model.PERIODS.find(([key]) => key === rule.period)[1], rule.start, rule.enabled ? "启用" : "暂停"].map(cell).join(" | ") + " |"; }),
    "",
  ];
  return lines.join("\n");
}
// Optional monthly budgets live in the same human-readable Markdown file.
const BUDGET_HEADER=["月份","预算（元）"];
function budgetSection(markdown){
  const lines=String(markdown||"").split(/\r?\n/);let start=-1,end=lines.length,fence="",frontmatter=lines[0]?.trim()==="---";
  for(let i=0;i<lines.length;i++){
    const text=lines[i].trim();
    if(frontmatter){if(i>0&&/^(---|\.\.\.)$/.test(text))frontmatter=false;continue;}
    const mark=/^(\x60{3,}|~{3,})/.exec(text)?.[1];
    if(mark){if(!fence)fence=mark;else if(mark[0]===fence[0]&&mark.length>=fence.length)fence="";continue;}if(fence)continue;
    if(/^##\s+月度预算\s*$/.test(text)){if(start>=0)throw Error("月度预算标题重复");start=i;continue;}
    if(start>=0&&end===lines.length&&/^#{1,2}\s+/.test(text))end=i;
  }
  return {lines,start,end};
}
function validMonth(month){return /^\d{4}-(?:0[1-9]|1[0-2])$/.test(String(month));}
function parseBudgets(markdown){
  const {lines,start,end}=budgetSection(markdown),budgets={};
  if(start<0)return budgets;
  let header=false,divider=false;
  for(let i=start+1;i<end;i++){
    const text=lines[i].trim();
    if(!text||/^<!--/.test(text))continue;
    const cells=splitCells(text);
    if(!header){if(JSON.stringify(cells)!==JSON.stringify(BUDGET_HEADER))throw Error("月度预算表头应为：月份 | 预算（元）");header=true;continue;}
    if(!divider){if(cells.length!==2||cells.some(cell=>!/^:?-{3,}:?$/.test(cell)))throw Error("月度预算表格分隔行错误");divider=true;continue;}
    if(cells.every(cell=>!cell))continue;
    const [month,amount]=cells;
    if(cells.length!==2||!validMonth(month)||Object.hasOwn(budgets,month))throw Error("月度预算月份无效或重复");
    budgets[month]=model.amountToCents(amount);
  }
  if(!header||!divider)throw Error("月度预算表格不完整");
  return budgets;
}
function writeBudget(markdown,month,cents){
  if(!validMonth(month)||(cents!==null&&(!Number.isSafeInteger(cents)||cents<=0)))throw Error("月份或预算金额无效");
  const existing=parseBudgets(markdown),{lines,start,end}=budgetSection(markdown),nl=markdown.includes("\r\n")?"\r\n":"\n";
  if(start<0){
    if(cents===null)return markdown;
    return markdown+(markdown.endsWith("\n")?nl:nl+nl)+"## 月度预算"+nl+nl+"| 月份 | 预算（元） |"+nl+"| --- | --- |"+nl+"| "+month+" | "+model.formatCents(cents)+" |"+nl;
  }
  if(Object.hasOwn(existing,month)){
    for(let i=start+1;i<end;i++){const text=lines[i].trim();if(!text.startsWith("|"))continue;const cells=splitCells(text);if(cells[0]===month){if(cents===null)lines.splice(i,1);else lines[i]="| "+month+" | "+model.formatCents(cents)+" |";return lines.join(nl);}}
  }
  if(cents===null)return markdown;
  let pos=end;while(pos>start+1&&!lines[pos-1].trim())pos--;
  lines.splice(pos,0,"| "+month+" | "+model.formatCents(cents)+" |");
  return lines.join(nl);
}
function signature(rule) { const { through, ...rest } = model.normalizeRule(rule); return JSON.stringify(rest); }
function reconcile(parsed, oldRules = [], retired = {}, today) {
  const old = new Map(oldRules.map((rule) => [rule.id, model.normalizeRule(rule)]));
  const removed = new Map(Object.entries(retired || {}).filter(([, value]) => model.dateFromKey(value)));
  const rules = [];
  const max = (...values) => values.filter(Boolean).sort().at(-1) || "";
  for (const raw of parsed) {
    const rule = model.normalizeRule(raw), previous = old.get(rule.id);
    if (previous) {
      rule.through = signature(previous) === signature(rule) ? previous.through : max(previous.through, today);
      old.delete(rule.id);
    } else if (removed.has(rule.id)) {
      rule.through = max(removed.get(rule.id), today);
      removed.delete(rule.id);
    }
    rules.push(rule);
  }
  for (const [id, previous] of old) removed.set(id, max(previous.through, today));
  return { rules, retired: Object.fromEntries(removed) };
}

return { parse, template, reconcile, parseBudgets, writeBudget };

})();

const expensePanel = (() => {
"use strict";
const model = expenseModel;
const dateBar = recordDate;

function stateFor(plugin) {
  const folder = plugin.settings.dailyFolder;
  if (!plugin.expenseUI || plugin.expenseUI.folder !== folder) plugin.expenseUI = { folder, date: model.localDate(), days: new Map() };
  const ui = plugin.expenseUI;
  if (!ui.days.has(ui.date)) ui.days.set(ui.date, { draft: { category: model.CATEGORIES[0], amount: "", note: "" }, error: "", base: null });
  return { ui, day: ui.days.get(ui.date) };
}
function snapshot(plugin, date) { return plugin.expenseSnapshots?.get(date) || { records: [], skipped: [], exists: false }; }
function quickEntries(plugin, date) {
  const seen = new Set(), items = [];
  const snapshots = [...(plugin.expenseSnapshots || new Map())].filter(([key]) => key <= date).sort(([a], [b]) => b.localeCompare(a));
  for (const [, state] of snapshots) {
    if (state.error) continue;
    for (const record of [...state.records].reverse()) {
      if (model.isRecurring(record.id)) continue;
      const key = JSON.stringify([record.category, record.cents, record.note]);
      if (seen.has(key)) continue;
      seen.add(key); items.push(record);
      if (items.length >= 6) return items;
    }
  }
  return items;
}
function syncControl(element, active) {
  element.classList?.toggle("is-active", active);
  element.setAttribute?.("aria-pressed", String(active));
}
async function change(plugin, ui, day, record, base, remove = false, clearDraft = true, reviewing = false) {
  if (day.saving || ui.folder !== plugin.settings.dailyFolder) return;
  const date = ui.date;
  day.saving = true; day.error = ""; plugin.render();
  try {
    await plugin.mutateDailyNote(date, (markdown) => model.changeRecord(markdown, record, base, remove), !remove);
    if (reviewing) { if (day.base?.id === record.id) day.base = { ...record }; }
    else if ((!remove && clearDraft) || day.base?.id === record.id) { day.draft = { category: record.category, amount: "", note: "" }; day.base = null; }
    day.confirmDelete = null;
    plugin.notifyRecord?.(remove ? "已删除" : "已记录");
  } catch (error) { day.error = error.message; }
  finally { day.saving = false; plugin.render(); }
}
function renderExpensePanel(parent, plugin, iconButton) {
  const { ui, day } = stateFor(plugin);
  const date = ui.date, today = model.localDate();
  const section = parent.createDiv({ cls: "time-list-expenses time-list-life-section" });
  const header = dateBar.render(section, date, "消费", (value) => { if (!model.dateFromKey(value) || value > model.localDate()) return false; ui.date = value; plugin.render(); return true; }, iconButton);
  const button = (host, title, callback, options = {}) => {
    const el = host.createEl("button", { text: title, cls: options.cls || "", attr: { type: "button", ...(options.label ? { "aria-label": options.label } : {}) } });
    el.addEventListener("click", callback); return el;
  };
  const status = header.createDiv({ cls: "time-list-expense-status", attr: { role: "status", "aria-live": "polite" } });

  const quick = section.createDiv({ cls: "time-list-expense-quick" });
  quick.createEl("strong", { text: "常用消费" });
  const quickGrid = quick.createDiv({ cls: "time-list-expense-quick-grid" });
  let quickButtons = [], quickKey = "";
  const syncQuick = () => {
    const items = quickEntries(plugin, date);
    const key = JSON.stringify(items.map(item=>[item.category,item.cents,item.note]));
    if(key===quickKey)return;
    quickKey=key;quickGrid.empty();quickButtons=[];
    for(const item of items){
      const entry=quickGrid.createEl("button",{cls:"time-list-expense-quick-item",attr:{type:"button","aria-label":"记一笔 "+(item.note||item.category)+" ¥"+model.formatCents(item.cents)}});
      entry.createSpan({text:item.note||item.category});
      entry.createEl("strong",{text:"¥"+model.formatCents(item.cents)});
      entry.addEventListener("click",()=>change(plugin,ui,day,{id:model.newId(),cents:item.cents,category:item.category,note:item.note},null,false,false));
      quickButtons.push(entry);
    }
    if(!items.length)quickGrid.createSpan({cls:"time-list-expense-hint",text:"记录几笔后，常用消费会出现在这里"});
  };

  const form = section.createDiv({ cls: "time-list-expense-form" });
  const formHead = form.createDiv({ cls: "time-list-expense-heading" });
  const title = formHead.createEl("strong", { text: "记一笔" });
  const cancel = button(formHead, "取消编辑", () => { day.base = null; day.draft = { category: day.draft.category || model.CATEGORIES[0], amount: "", note: "" }; sync(true); }, { cls: "time-list-expense-link" });
  const amountRow = form.createDiv({ cls: "time-list-expense-amount" });
  amountRow.createSpan({ text: "¥" });
  const amount = amountRow.createEl("input", { attr: { type: "text", inputmode: "decimal", placeholder: "0.00", "aria-label": "消费金额" } });
  const categories = form.createDiv({ cls: "time-list-expense-categories", attr: { role: "group", "aria-label": "消费类别" } });
  const categoryButtons = model.CATEGORIES.map((category) => [category, button(categories, category, () => { day.draft.category = category; sync(); }, { cls: "time-list-expense-category" })]);
  const note = form.createEl("input", { cls: "time-list-expense-note", attr: { type: "text", placeholder: "备注（选填）", "aria-label": "消费备注" } });
  amount.addEventListener("input", () => { day.draft.amount = amount.value; });
  note.addEventListener("input", () => { day.draft.note = note.value; });
  const saveButton = button(form, "保存消费", async () => {
    try {
      const record = { id: day.base?.id || model.newId(), cents: model.amountToCents(day.draft.amount), category: day.draft.category || model.CATEGORIES[0], note: String(day.draft.note || "").trim(), review: day.base?.review };
      model.normalizeRecord(record);
      await change(plugin, ui, day, record, day.base);
    } catch (error) { day.error = error.message; sync(); }
  }, { cls: "time-list-expense-save" });
  amount.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); saveButton.click?.(); } });

  const history = section.createDiv({ cls: "time-list-expense-history" });
  const historyHead = history.createDiv({ cls: "time-list-expense-heading" });
  historyHead.createEl("strong", { text: date === today ? "今日消费" : "当天消费" });
  const totalEl = historyHead.createEl("strong", { cls: "time-list-expense-total", text: "—" });
  const historyList = history.createDiv({ cls: "time-list-expense-list" });


  const rulesBox = section.createDiv({ cls: "time-list-expense-rules" });
  const ruleHead = rulesBox.createDiv({ cls: "time-list-expense-heading" });
  ruleHead.createEl("strong", { text: "固定支出" });
  const openRules = () => plugin.openExpenseConfig();
  if (iconButton) iconButton(ruleHead, "pencil", "编辑固定支出文件", openRules);
  else button(ruleHead, "✎", openRules, { cls: "time-list-expense-link", label: "编辑固定支出文件" });
  const ruleMessage = rulesBox.createDiv({ cls: "time-list-expense-status", attr: { role: "status" } });

  let historyKey = "";
  let historyActions = [];
  function sync(forceFields = false) {
    const data = snapshot(plugin, date);
    status.setText(data.error || day.error || "");
    syncQuick();
    quickButtons.forEach((el) => { el.disabled = !!(day.saving || data.error); });
    saveButton.disabled = !!(day.saving || data.error);
    title.setText(day.base ? "编辑消费" : "记一笔");
    saveButton.setText?.(day.base ? "保存修改" : "保存消费");
    cancel.disabled = !day.base;
    cancel.style?.setProperty("visibility", day.base ? "visible" : "hidden");
    for (const [category, el] of categoryButtons) { syncControl(el, day.draft.category === category); el.disabled = !!day.saving; }
    amount.disabled = note.disabled = !!day.saving;
    if (forceFields || amount.ownerDocument?.activeElement !== amount) amount.value = day.draft.amount || "";
    if (forceFields || note.ownerDocument?.activeElement !== note) note.value = day.draft.note || "";
    totalEl.setText(data.error || !data.exists ? "—" : "¥" + model.formatCents(model.total(data.records)));
    const nextHistory = JSON.stringify([data.records, data.error, day.confirmDelete]);
    if (nextHistory !== historyKey) {
      historyKey = nextHistory;
      historyList.empty?.(); historyActions = [];
      for (const record of data.records) {
        const row = historyList.createDiv({ cls: "time-list-expense-row" });
        row.createEl("strong", { cls:"time-list-expense-copy", text: record.note || record.category });
        row.createSpan({ cls: "time-list-expense-value", text: "¥" + model.formatCents(record.cents) });
        row.createSpan({ cls: "time-list-expense-hint time-list-expense-row-category", text: record.category + (model.isRecurring(record.id) ? " · 固定" : "") });
        const actions = row.createDiv({ cls: "time-list-expense-row-actions" });
        const reviewActions = actions.createDiv({ cls: "time-list-expense-review-actions", attr: { role: "group", "aria-label": "消费价值评价" } });
        for (const [review, icon, glyph, label] of [["worth", "heart", "♡", "值得"], ["regret", "heart-crack", "💔", "不值得"]]) {
          const active = record.review === review;
          const cls = "time-list-expense-review is-" + review + (active ? " is-active" : "");
          const name = label + " " + (record.note || record.category);
          const onClick = () => change(plugin,ui,day,{ ...record, review: active ? "" : review },record,false,false,true);
          const rating = iconButton ? iconButton(reviewActions, icon, name, onClick, cls) : button(reviewActions,review === "worth" && active ? "♥" : glyph,onClick,{cls,label:name});
          rating.setAttribute?.("aria-pressed",String(active));
          rating.setAttribute?.("title",active ? "取消" + label + "评价" : "标记" + label);
          historyActions.push(rating);
        }
        const edit = button(actions, "编辑", () => { day.base = { ...record }; day.draft = { category: record.category, amount: model.formatCents(record.cents), note: record.note }; sync(true); }, { cls: "time-list-expense-link", label: "编辑 " + (record.note || record.category) });
        const remove = button(actions, day.confirmDelete === record.id ? (model.isRecurring(record.id) ? "仅删本次" : "确认删除") : "删除", () => {
          if (day.confirmDelete !== record.id) { day.confirmDelete = record.id; sync(); return; }
          return change(plugin, ui, day, record, record, true);
        }, { cls: "time-list-expense-link", label: "删除 " + (record.note || record.category) });
        remove.setAttribute?.("title", model.isRecurring(record.id) ? "仅删除当次，之后按规则自动记录" : "删除该消费");
        historyActions.push(edit, remove);
      }
      if (!data.records.length) historyList.createSpan({ cls: "time-list-expense-hint", text: data.error ? "请先核对日记中的消费记录" : "还没有消费记录" });
    }
    historyActions.forEach((el) => { el.disabled = !!day.saving; });
    ruleMessage.setText(plugin.expenseConfigError || plugin.expenseGenerationError || "");

  }
  plugin.expenseView = { section, context: plugin.mealViewContext?.(date), sync };
  sync(true);
}

return { renderExpensePanel, quickEntries };

})();

const foodClassification = (() => {
"use strict";

// Local, deliberately conservative text matching. It counts named foods, not
// servings or grams. Ambiguous meal names are not treated as ingredients.
const GROUPS = [
  ["谷薯类","#b49b6c","米饭 糙米 黑米 燕麦 麦片 小米粥 白粥 粥 面条 山药面 拉面 米粉 米线 河粉 粉条 馒头 花卷 面包 牛奶面包 黑麦面包 全麦面包 吐司 玉米 红薯 紫薯 土豆 马铃薯 山药 芋头 荞麦 全谷物 主食"],
  ["蔬菜","#6e9a81","蔬菜 青菜 绿叶菜 小白菜 白菜 大白菜 油麦菜 生菜 菠菜 西兰花 花菜 菜花 芥蓝 芹菜 黄瓜 西红柿 番茄 茄子 西葫芦 胡萝卜 白萝卜 萝卜 洋葱 青椒 彩椒 辣椒 豆角 四季豆 扁豆 荷兰豆 西芹 木耳 香菇 蘑菇 金针菇 平菇 海带 紫菜 莲藕 南瓜 冬瓜 苦瓜 丝瓜 韭菜 豆芽"],
  ["水果","#cf9886","水果 苹果 香蕉 梨子 雪梨 橙子 橘子 桔子 柚子 葡萄 草莓 蓝莓 树莓 猕猴桃 奇异果 芭乐 番石榴 桃子 樱桃 荔枝 龙眼 西瓜 哈密瓜 甜瓜 火龙果 芒果 菠萝 凤梨 石榴 牛油果 柿子"],
  ["肉禽类","#b88879","鸡肉 鸡胸肉 鸡腿 鸡翅 鸡排 鸭肉 鸭腿 鹅肉 猪肉 猪排 排骨 牛肉 牛排 羊肉 里脊 瘦肉 五花肉 肉片 肉丝 肉末 火腿 香肠 培根 烤鸡 炖鸡 烧鸡 肉类 肉禽"],
  ["鱼虾贝类","#7a9cae","鱼肉 鱼片 鱼排 鲤鱼 鲫鱼 鲈鱼 鲑鱼 三文鱼 带鱼 鳕鱼 金枪鱼 鲅鱼 烤鱼 清蒸鱼 红烧鱼 虾仁 大虾 小虾 鲜虾 海虾 虾肉 龙虾 螃蟹 蟹肉 扇贝 生蚝 牡蛎 蛤蜊 鱿鱼 章鱼 贝类 鱼虾 烤虾"],
  ["蛋类","#c5aa72","鸡蛋 鸭蛋 鹌鹑蛋 水煮蛋 煮蛋 煎蛋 荷包蛋 炒蛋 蒸蛋 茶叶蛋 蛋花 蛋清 鸡蛋白 蛋黄 蛋类"],
  ["奶类","#9c9dbb","牛奶 脱脂奶 全脂奶 鲜奶 纯奶 酸奶 奶酪 芝士 奶粉 羊奶 奶制品 奶类"],
  ["豆类","#88a69c","豆腐 北豆腐 嫩豆腐 冻豆腐 豆腐脑 豆皮 豆干 腐竹 豆浆 黄豆 黑豆 红豆 绿豆 鹰嘴豆 毛豆 豌豆 豆制品 豆类"],
  ["坚果种子","#a79583","坚果 核桃 杏仁 腰果 榛子 松子 开心果 巴旦木 夏威夷果 花生 瓜子 南瓜籽 芝麻 奇亚籽 亚麻籽"],
  ["零食与饮料","#c69ea0","蛋糕 鸡蛋糕 蛋黄酥 蛋挞 饼干 牛奶饼干 薯片 巧克力 糖果 牛奶糖 冰淇淋 雪糕 奶茶 奶盖茶 可乐 汽水 果汁 橙汁 甜饮 果冻 布丁 零食"],
];
// Prefer whole compound names over their misleading substrings.
const IGNORE = "鱼香 鸡精 牛奶味 草莓味 香蕉味 芒果味 苹果味 蛋白粉 蛋白质 椰奶 燕麦奶 杏仁奶 豆奶粉 蔬菜汁 苹果醋 花生油 芝麻油 亚麻籽油".split(" ");
const lookup = new Map();
for(const [label,color,words] of GROUPS) for(const word of words.split(" ")) lookup.set(word,{label,color,word});
for(const word of IGNORE) lookup.set(word,null);
const lexicon = [...lookup.keys()].sort((a,b)=>b.length-a.length);
const startsNegated = /^(?:没吃(?:到)?|没有吃|没喝|不吃|不喝|未吃|未喝|没有|无(?!糖|盐|油|脂|添加|乳糖|麸质))/;
function classifyFood(text){
  const hits=new Map();
  const parts=String(text??"").normalize("NFKC").split(/[\s、,，。；;！!？?+＋/|\n\r]+/).filter(Boolean);
  for(const part of parts){
    // Omit explicitly negated clauses rather than treating missing foods as eaten.
    if(startsNegated.test(part))continue;
    const indexOfNegation=part.search(/(?:没吃|没有吃|没喝|不吃|不喝|未吃|未喝)/);
    const literal=indexOfNegation>0?part.slice(0,indexOfNegation):part;
    // A single, unambiguous food name can be used on its own.
    const singles={奶:["奶类","#9c9dbb","奶"],蛋:["蛋类","#c5aa72","蛋"],鱼:["鱼虾贝类","#7a9cae","鱼"],虾:["鱼虾贝类","#7a9cae","虾"],肉:["肉禽类","#b88879","肉"],梨:["水果","#cf9886","梨"]};
    const exact=Object.hasOwn(singles,literal)?singles[literal]:null;
    if(exact){hits.set(exact[2],{label:exact[0],color:exact[1],word:exact[2]});continue;}
    for(let i=0;i<literal.length;){
      const word=lexicon.find(word=>literal.startsWith(word,i));
      if(!word){i++;continue;}
      const hit=lookup.get(word);
      if(hit)hits.set(word,hit);
      i+=word.length;
    }
  }
  return [...hits.values()];
}

function aggregateFood(entries){
  const groups=new Map();
  let described=0,recognized=0;
  for(const entry of entries){
    const text=String(entry??"").trim();
    if(!text)continue;
    described++;
    const hits=classifyFood(text);
    if(!hits.length)continue;
    recognized++;
    const labels=new Set();
    for(const hit of hits){
      const row=groups.get(hit.label)||{label:hit.label,color:hit.color,value:0,words:new Map()};
      if(!labels.has(hit.label)){row.value++;labels.add(hit.label);}
      row.words.set(hit.word,(row.words.get(hit.word)||0)+1);
      groups.set(hit.label,row);
    }
  }
  const words=[...new Set([...groups.values()].flatMap(row=>[...row.words.keys()]))];
  const categories=GROUPS.filter(([label])=>groups.has(label)).map(([label])=>{
    const row=groups.get(label);
    const examples=[...row.words].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,3).map(([word])=>word);
    return {label:row.label,color:row.color,value:row.value,examples};
  });
  return {entries:entries.length,described,recognized,unclassified:described-recognized,missing:entries.length-described,categories,words};
}
// Percentage share of category occurrences, not per-meal coverage. Use
// largest remainders so integer display values total exactly 100%.
function categoryShares(rows){
  const total=rows.reduce((sum,row)=>sum+row.value,0);
  if(!total)return [];
  const scaled=rows.map((row,index)=>{
    const exact=row.value/total*100,percent=Math.floor(exact);
    return {row,index,percent,remainder:exact-percent};
  });
  const left=100-scaled.reduce((sum,row)=>sum+row.percent,0);
  for(const row of [...scaled].sort((a,b)=>b.remainder-a.remainder||a.index-b.index).slice(0,left))row.percent++;
  return scaled.map(({row,percent})=>({...row,percent}));
}
return { classifyFood, aggregateFood, categoryShares };

})();

const foodNutritionData = (() => {
"use strict";
// Generated from USDA FoodData Central SR Legacy (April 2018), CC0.
// Rebuild with scripts/build-food-nutrients.py and the official archive.
return [["西兰花（生）","生、可食部",["西兰花"],170379,"Broccoli, raw",34,2.82,0.37,6.64,2.6,47,0.73,33,89.2,31,0],["西兰花（水煮）","水煮、沥水、无盐",["西兰花","水煮西兰花"],169967,"Broccoli, cooked, boiled, drained, without salt",35,2.38,0.41,7.18,3.3,40,0.67,41,64.9,77,0],["小白菜（生）","生",["小白菜","青菜"],170390,"Cabbage, chinese (pak-choi), raw",13,1.5,0.2,2.18,1,105,0.8,65,45,223,0],["小白菜（水煮）","水煮、沥水、无盐",["小白菜"],170391,"Cabbage, chinese (pak-choi), cooked, boiled, drained, without salt",12,1.56,0.16,1.78,1,93,1.04,34,26,212,0],["大白菜（生）","生",["大白菜","白菜"],169979,"Cabbage, chinese (pe-tsai), raw",16,1.2,0.2,3.23,1.2,77,0.31,9,27,16,0],["卷心菜（生）","生",["卷心菜","包菜","甘蓝"],169975,"Cabbage, raw",25,1.28,0.1,5.8,2.5,40,0.47,18,36.6,5,0],["菠菜（生）","生",["菠菜"],168462,"Spinach, raw",23,2.86,0.39,3.63,2.2,99,2.71,79,28.1,469,0],["菠菜（水煮）","水煮、沥水、无盐",["菠菜"],168463,"Spinach, cooked, boiled, drained, without salt",23,2.97,0.26,3.75,2.4,136,3.57,70,9.8,524,0],["花菜（生）","生",["花菜","菜花"],169986,"Cauliflower, raw",25,1.92,0.28,4.97,2,22,0.42,30,48.2,0,0],["胡萝卜（生）","生",["胡萝卜"],170393,"Carrots, raw",41,0.93,0.24,9.58,2.8,33,0.3,69,5.9,835,0],["胡萝卜（水煮）","水煮、沥水、无盐",["胡萝卜"],170394,"Carrots, cooked, boiled, drained, without salt",35,0.76,0.18,8.22,3,30,0.34,58,3.6,852,0],["黄瓜（生）","生、带皮",["黄瓜"],168409,"Cucumber, with peel, raw",15,0.65,0.11,3.63,0.5,16,0.28,2,2.8,5,0],["番茄（生）","生",["番茄","西红柿"],170457,"Tomatoes, red, ripe, raw, year round average",18,0.88,0.2,3.89,1.2,10,0.27,5,13.7,42,0],["番茄（熟）","煮熟",["番茄","西红柿"],170050,"Tomatoes, red, ripe, cooked",18,0.95,0.11,4.01,0.7,11,0.68,11,22.8,24,0],["茄子（生）","生",["茄子"],169228,"Eggplant, raw",25,0.98,0.18,5.88,3,9,0.23,2,2.2,1,0],["茄子（水煮）","水煮、沥水、无盐",["茄子"],169229,"Eggplant, cooked, boiled, drained, without salt",35,0.83,0.23,8.73,2.5,6,0.25,1,1.3,2,0],["西葫芦（生）","生、带皮",["西葫芦"],169291,"Squash, summer, zucchini, includes skin, raw",17,1.21,0.32,3.11,1,16,0.37,8,17.9,10,0],["生菜（生）","生、绿叶生菜",["生菜"],169249,"Lettuce, green leaf, raw",15,1.36,0.15,2.87,1.3,36,0.86,28,9.2,370,0],["芹菜（生）","生",["芹菜","西芹"],169988,"Celery, raw",14,0.69,0.17,2.97,1.6,40,0.2,80,3.1,22,0],["洋葱（生）","生",["洋葱"],170000,"Onions, raw",40,1.1,0.1,9.34,1.7,23,0.21,4,7.4,0,0],["青椒（生）","生、绿色甜椒",["青椒"],170427,"Peppers, sweet, green, raw",20,0.86,0.17,4.64,1.7,10,0.34,3,80.4,18,0],["红甜椒（生）","生",["彩椒","红椒"],170108,"Peppers, sweet, red, raw",26,0.99,0.3,6.03,2.1,7,0.43,4,127.7,157,0],["白蘑菇（生）","生",["蘑菇","白蘑菇"],169251,"Mushrooms, white, raw",22,3.09,0.34,3.26,1,3,0.5,5,2.1,0,0.2],["香菇（生）","生",["香菇"],169242,"Mushrooms, shiitake, raw",34,2.24,0.49,6.79,2.5,2,0.41,9,null,null,0.4],["香菇（熟）","煮熟、无盐",["香菇"],168437,"Mushrooms, shiitake, cooked, without salt",56,1.56,0.22,14.39,2.1,3,0.44,4,0.3,0,0.7],["南瓜（生）","生",["南瓜"],168448,"Pumpkin, raw",26,1,0.1,6.5,0.5,21,0.8,1,9,426,0],["南瓜（水煮）","水煮、沥水、无盐",["南瓜"],168449,"Pumpkin, cooked, boiled, drained, without salt",20,0.72,0.07,4.9,1.1,15,0.57,1,4.7,288,0],["四季豆（生）","生",["四季豆","豆角"],169961,"Beans, snap, green, raw",31,1.83,0.22,6.97,2.7,37,1.03,6,12.2,35,0],["四季豆（水煮）","水煮、沥水、无盐",["四季豆","豆角"],169141,"Beans, snap, green, cooked, boiled, drained, without salt",35,1.89,0.28,7.88,3.2,44,0.65,1,9.7,32,0],["米饭（短粒白米）","煮熟、未强化",["米饭","白米饭","熟米饭"],168932,"Rice, white, short-grain, cooked, unenriched",130,2.36,0.19,28.73,null,1,0.2,0,0,null,0],["白米（生）","短粒白米、未强化、干重",["生米","白米","大米"],168931,"Rice, white, short-grain, raw, unenriched",358,6.5,0.52,79.15,null,3,0.8,1,0,null,0],["糙米饭","长粒糙米、煮熟",["糙米饭"],169704,"Rice, brown, long-grain, cooked (Includes foods for USDA's Food Distribution Program)",123,2.74,0.97,25.58,1.6,3,0.56,4,0,0,0],["糙米（生）","长粒糙米、干重",["糙米"],169703,"Rice, brown, long-grain, raw (Includes foods for USDA's Food Distribution Program)",367,7.54,3.2,76.25,3.6,9,1.29,5,0,0,0],["燕麦","原始燕麦、干重",["燕麦","麦片"],169705,"Oats (Includes foods for USDA's Food Distribution Program)",389,16.89,6.9,66.27,10.6,54,4.72,2,0,0,0],["小米（熟）","煮熟、非稀粥",["煮熟小米"],168871,"Millet, cooked",119,3.51,1,23.67,1.3,3,0.63,2,0,0,0],["米粉（熟）","煮熟",["米粉","米线"],168914,"Rice noodles, cooked",108,1.79,0.2,24.01,1,4,0.14,19,0,0,0],["米粉（干）","干重",["干米粉"],169742,"Rice noodles, dry",364,5.95,0.56,80.18,1.6,18,0.7,182,0,0,0],["意大利面（熟）","煮熟、未强化、无添加盐",["意大利面"],168928,"Pasta, cooked, unenriched, without added salt",158,5.8,0.93,30.86,1.8,7,0.5,1,0,0,0],["荞麦面（干）","日式荞麦面、干重",["干荞麦面"],168906,"Noodles, japanese, soba, dry",336,14.38,0.71,74.62,null,35,2.7,792,0,0,0],["荞麦面（熟）","日式荞麦面、煮熟",["荞麦面"],168907,"Noodles, japanese, soba, cooked",99,5.06,0.1,21.44,null,4,0.48,60,0,0,0],["黑麦面包","普通黑麦面包、成品",["黑麦面包"],172684,"Bread, rye",259,8.5,3.3,48.3,5.8,73,2.83,603,0.4,0,0],["全麦面包","商业全麦面包、成品",["全麦面包"],172688,"Bread, whole-wheat, commercially prepared",252,12.45,3.5,42.71,6,161,2.47,455,0,0,0],["甜玉米（水煮）","黄色甜玉米、水煮、无盐",["玉米","甜玉米"],169999,"Corn, sweet, yellow, cooked, boiled, drained, without salt",96,3.41,1.5,20.98,2.4,3,0.45,1,5.5,13,0],["土豆（水煮）","去皮、水煮、无盐",["土豆","马铃薯"],170440,"Potatoes, boiled, cooked without skin, flesh, without salt",86,1.71,0.1,20.01,1.8,8,0.31,5,7.4,0,0],["红薯（水煮）","去皮、水煮",["红薯"],168484,"Sweet potato, cooked, boiled, without skin",76,1.37,0.14,17.72,2.5,27,0.72,27,12.8,787,0],["山药（熟）","煮熟或烤熟、无盐，USDA yam参考",["山药"],170072,"Yam, cooked, boiled, drained, or baked, without salt",116,1.49,0.14,27.48,3.9,14,0.52,8,12.1,6,0],["猕猴桃（绿心）","生",["猕猴桃","奇异果"],168153,"Kiwifruit, green, raw",61,1.14,0.52,14.66,3,34,0.31,3,92.7,4,0],["猕猴桃（金果）","生",["金果","金奇异果"],168211,"Kiwifruit, ZESPRI SunGold, raw",63,1.02,0.28,15.79,1.4,17,0.21,3,161.3,1,0],["芭乐","普通番石榴、生",["芭乐","番石榴"],173044,"Guavas, common, raw",68,2.55,0.95,14.32,5.4,18,0.26,2,228.3,31,0],["苹果","生、带皮",["苹果"],171688,"Apples, raw, with skin (Includes foods for USDA's Food Distribution Program)",52,0.26,0.17,13.81,2.4,6,0.12,1,4.6,3,0],["香蕉","生",["香蕉"],173944,"Bananas, raw",89,1.09,0.33,22.84,2.6,5,0.26,1,8.7,3,0],["梨","生",["梨","梨子"],169118,"Pears, raw",57,0.36,0.14,15.23,3.1,9,0.18,1,4.3,1,0],["橙子","生",["橙子"],169097,"Oranges, raw, all commercial varieties",47,0.94,0.12,11.75,2.4,40,0.1,0,53.2,11,0],["橘子","生",["橘子","桔子"],169105,"Tangerines, (mandarin oranges), raw",53,0.81,0.31,13.34,1.8,37,0.15,2,26.7,34,0],["葡萄","生、红或绿葡萄",["葡萄"],174683,"Grapes, red or green (European type, such as Thompson seedless), raw",69,0.72,0.16,18.1,0.9,10,0.36,2,3.2,3,0],["草莓","生",["草莓"],167762,"Strawberries, raw",32,0.67,0.3,7.68,2,16,0.41,1,58.8,1,0],["蓝莓","生",["蓝莓"],171711,"Blueberries, raw",57,0.74,0.33,14.49,2.4,6,0.28,1,9.7,3,0],["西瓜","生",["西瓜"],167765,"Watermelon, raw",30,0.61,0.15,7.55,0.4,7,0.24,1,8.1,28,0],["芒果","生",["芒果"],169910,"Mangos, raw",60,0.82,0.38,14.98,1.6,11,0.16,1,36.4,54,0],["菠萝","生",["菠萝","凤梨"],169124,"Pineapple, raw, all varieties",50,0.54,0.12,13.12,1.4,13,0.29,1,47.8,3,0],["牛油果","生",["牛油果"],171705,"Avocados, raw, all commercial varieties",160,2,14.66,8.53,6.7,12,0.55,7,10,7,0],["鸡胸肉（熟）","去皮肉、烤熟",["鸡胸肉"],171477,"Chicken, broilers or fryers, breast, meat only, cooked, roasted",165,31.02,3.57,0,0,15,1.04,74,0,6,0.1],["鸡腿肉（熟）","去皮肉、烤熟",["鸡腿肉","鸡腿"],172388,"Chicken, broilers or fryers, thigh, meat only, cooked, roasted",179,24.76,8.15,0,0,9,1.13,106,0,8,0.2],["猪里脊（熟）","瘦肉、烤熟",["里脊","猪里脊"],168250,"Pork, fresh, loin, tenderloin, separable lean only, cooked, roasted",143,26.17,3.51,0,0,6,1.15,57,0,0,0.2],["牛里脊（熟）","瘦肉、烤熟",["牛里脊","牛排"],170641,"Beef, loin, tenderloin steak, boneless, separable lean only, trimmed to 0\" fat, all grades, cooked, grilled",198,30.7,8.32,0,0,15,3.59,59,0,2,0.1],["鸭肉（熟）","肉、烤熟",["鸭肉"],172411,"Duck, domesticated, meat only, cooked, roasted",201,23.48,11.2,0,0,12,2.7,65,0,23,0.1],["虾（生）","虾肉、生",["虾仁","虾","大虾"],175179,"Crustaceans, shrimp, raw",85,20.1,0.51,0,null,64,0.52,119,null,null,null],["虾（熟）","虾肉、煮熟",["虾仁","虾","大虾"],175180,"Crustaceans, shrimp, cooked",99,23.98,0.28,0.2,null,70,0.51,111,null,null,null],["三文鱼（生）","大西洋养殖鲑鱼、生",["三文鱼","鲑鱼"],175167,"Fish, salmon, Atlantic, farmed, raw",208,20.42,13.42,0,0,9,0.34,59,3.9,58,11],["三文鱼（熟）","大西洋养殖鲑鱼、干热烹调",["三文鱼","鲑鱼"],175168,"Fish, salmon, Atlantic, farmed, cooked, dry heat",206,22.1,12.35,0,0,15,0.34,61,3.7,69,13.1],["鳕鱼（生）","大西洋鳕鱼、生",["鳕鱼"],171955,"Fish, cod, Atlantic, raw",82,17.81,0.67,0,0,16,0.38,54,1,12,0.9],["鳕鱼（熟）","大西洋鳕鱼、干热烹调",["鳕鱼"],171956,"Fish, cod, Atlantic, cooked, dry heat",105,22.83,0.86,0,0,14,0.49,78,1,14,1.2],["鸡蛋（生）","全蛋、生",["鸡蛋","生鸡蛋"],171287,"Egg, whole, raw, fresh",143,12.56,9.51,0.72,0,56,1.75,142,0,160,2],["水煮蛋","全蛋、煮熟",["鸡蛋","水煮蛋","煮蛋"],173424,"Egg, whole, cooked, hard-boiled",155,12.58,10.61,1.12,0,50,1.19,124,0,149,2.2],["煎蛋","全蛋、煎熟",["煎蛋","荷包蛋"],173423,"Egg, whole, cooked, fried",196,13.61,14.84,0.83,0,62,1.89,207,0,219,2.2],["牛奶（全脂）","液态奶、3.25%乳脂、未强化",["牛奶","全脂奶","纯奶","鲜奶"],172217,"Milk, whole, 3.25% milkfat, without added vitamin A and vitamin D",61,3.15,3.27,4.78,0,113,0.03,43,0,46,0.1],["牛奶（脱脂）","液态奶、脱脂、未强化",["脱脂奶","脱脂牛奶"],173432,"Milk, nonfat, fluid, without added vitamin A and vitamin D (fat free or skim)",35,3.37,0.18,4.86,0,122,0.03,42,0,2,0],["牛奶（低脂）","液态奶、2%乳脂、未强化",["低脂奶","低脂牛奶"],172205,"Milk, reduced fat, fluid, 2% milkfat, without added vitamin A and vitamin D",50,3.3,1.98,4.8,0,120,0.02,47,0.2,28,0],["原味酸奶（全脂）","全脂奶制",["酸奶","原味酸奶"],171284,"Yogurt, plain, whole milk",61,3.47,3.25,4.66,0,121,0.05,46,0.5,27,0.1],["原味酸奶（低脂）","低脂",["酸奶","低脂酸奶"],170886,"Yogurt, plain, low fat",63,5.25,1.55,7.04,0,183,0.08,70,0.8,14,0],["希腊酸奶（脱脂）","原味、脱脂",["希腊酸奶"],170894,"Yogurt, Greek, plain, nonfat (Includes foods for USDA's Food Distribution Program)",59,10.19,0.39,3.6,0,110,0.07,36,0,1,0],["切达奶酪","成品",["切达奶酪"],173414,"Cheese, cheddar (Includes foods for USDA's Food Distribution Program)",403,22.87,33.31,3.37,0,710,0.14,653,0,337,0.6],["北豆腐参考","硬豆腐、硫酸钙凝固、生",["豆腐","北豆腐"],172475,"Tofu, raw, firm, prepared with calcium sulfate",144,17.27,8.72,2.78,2.3,683,2.66,14,0.2,null,0],["嫩豆腐参考","软豆腐、硫酸钙和氯化镁凝固",["豆腐","嫩豆腐"],172449,"Tofu, soft, prepared with calcium sulfate and magnesium chloride (nigari)",61,7.17,3.69,1.18,0.2,111,1.11,8,0.2,0,0],["黄豆（熟）","成熟黄豆、水煮、无盐",["黄豆"],174271,"Soybeans, mature cooked, boiled, without salt",172,18.21,8.97,8.36,6,102,5.14,1,1.7,0,0],["绿豆（熟）","成熟绿豆、水煮、无盐",["绿豆"],174257,"Mung beans, mature seeds, cooked, boiled, without salt",105,7.02,0.38,19.15,7.6,27,1.4,2,1,1,0],["红腰豆（熟）","成熟红腰豆、水煮、无盐",["红腰豆"],175194,"Beans, kidney, red, mature seeds, cooked, boiled, without salt",127,8.67,0.5,22.8,7.4,28,2.94,2,1.2,0,0],["鹰嘴豆（熟）","成熟鹰嘴豆、水煮、无盐",["鹰嘴豆"],173757,"Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt",164,8.86,2.59,27.42,7.6,49,2.89,7,1.3,1,0],["毛豆（熟）","冷冻毛豆、已烹调",["毛豆"],168411,"Edamame, frozen, prepared",121,11.91,5.2,8.91,5.2,63,2.27,6,6.1,15,0],["鲜豌豆（熟）","绿色豌豆、水煮、无盐",["豌豆"],170420,"Peas, green, cooked, boiled, drained, without salt",84,5.36,0.22,15.63,5.5,27,1.54,3,14.2,40,0],["豆奶（无糖强化）","无糖、强化钙和维生素",["无糖豆奶"],175215,"Soymilk (all flavors), unsweetened, with added calcium, vitamins A and D",33,2.86,1.61,1.74,0.5,124,0.46,37,0,null,1.2],["杏仁","普通杏仁、未经调味",["杏仁"],170567,"Nuts, almonds",579,21.15,49.93,21.55,12.5,269,3.71,1,0,0,0],["核桃","英国核桃、未调味",["核桃"],170187,"Nuts, walnuts, english",654,15.23,65.21,13.71,6.7,98,2.91,2,1.3,1,0],["腰果","生",["腰果"],170162,"Nuts, cashew nuts, raw",553,18.22,43.85,30.19,3.3,37,6.68,12,0.5,0,0],["开心果","生",["开心果"],170184,"Nuts, pistachio nuts, raw",560,20.16,45.32,27.17,10.6,105,3.92,1,5.6,26,0],["花生（烘烤）","干烘烤、无盐",["花生"],173806,"Peanuts, all types, dry-roasted, without salt",587,24.35,49.66,21.26,8.4,58,1.58,6,0,0,0],["南瓜籽仁（烘烤）","烘烤、无盐",["南瓜籽"],170557,"Seeds, pumpkin and squash seed kernels, roasted, without salt",574,29.84,49.05,14.71,6.5,52,8.07,18,1.8,0,0],["亚麻籽","完整籽",["亚麻籽"],169414,"Seeds, flaxseed",534,18.29,42.16,28.88,27.3,255,5.73,30,0.6,0,0],["橄榄油","烹调或沙拉用油",["橄榄油"],171413,"Oil, olive, salad or cooking",884,0,100,0,0,1,0.56,2,0,0,0]];

})();

const foodNutrition = (() => {
"use strict";
const seed = foodNutritionData;
const NUTRIENTS = [
  ["热量","kcal",1000],["蛋白质","g",100],["脂肪","g",100],
  ["碳水","g",100],["膳食纤维","g",100],["钙","mg",100000],
  ["铁","mg",100000],["钠","mg",100000],["维生素C","mg",100000],
  ["维生素A","μg RAE",100000000],["维生素D","μg",100000000],
];
const HEAD = ["食物","状态","别名",...NUTRIENTS.map(([name,unit])=>name+"("+unit+")"),"来源"];
const normalize = value => String(value??"").normalize("NFKC").trim().toLowerCase();
function defaults(){
  return seed.map(([name,state,aliases,id,description,...numbers])=>({
    name,state,aliases:[...aliases],numbers:[...numbers],
    source:"USDA SR Legacy · FDC "+id+" · "+description,
  }));
}
function splitRow(line){
  const text=line.trim();
  if(!text.startsWith("|")||!text.endsWith("|"))return null;
  return text.slice(1,-1).split("|").map(cell=>cell.trim());
}
function parse(markdown){
  const text=String(markdown??"");
  if(text.length>1000000)throw Error("营养库过大，请缩小至 1 MB 以内");
  const lines=text.split(/\r?\n/);
  const start=lines.findIndex(line=>JSON.stringify(splitRow(line))===JSON.stringify(HEAD));
  if(start<0)throw Error("找不到营养库表头，请保留模板列名");
  const divider=splitRow(lines[start+1]||"");
  if(!divider||divider.length!==HEAD.length||divider.some(cell=>!/^:?-{3,}:?$/.test(cell)))throw Error("营养库表格分隔行不正确");
  const result=[],seen=new Set();
  for(let i=start+2;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line)break;
    const cells=splitRow(line);
    if(!cells)break;
    if(cells.length!==HEAD.length)throw Error("营养库第 "+(i+1)+" 行列数不正确");
    const [name,state,alias,...fields]=cells,source=fields.pop();
    if(!name||!state||!source)throw Error("营养库第 "+(i+1)+" 行须注明食物、状态和数据来源");
    const key=normalize(name);
    if(seen.has(key))throw Error("营养库食物名称重复："+name);
    seen.add(key);
    const numbers=fields.map((value,j)=>{
      if(value===""||value==="—"||value==="-")return null;
      if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))throw Error(name+"的"+NUTRIENTS[j][0]+"应填写数值或留空");
      const n=Number(value);
      if(!Number.isFinite(n)||n<0||n>NUTRIENTS[j][2])throw Error(name+"的"+NUTRIENTS[j][0]+"超出每 100g 合理范围，请核对单位");
      return n;
    });
    result.push({name,state,aliases:[...new Set(alias.split(/[、，,]/).map(s=>s.trim()).filter(Boolean))],numbers,source});
    if(result.length>1000)throw Error("营养库最多支持 1000 条食物参考");
  }
  return result;
}
function template(rows=defaults()){
  const row=cells=>"| "+cells.join(" | ")+" |";
  const field=value=>String(value??"").replace(/[|\r\n]/g," ");
  const heading=[
    "# 食物营养库",
    "",
    "本表为每 100 g 可食部的营养参考值，不代表一次用餐实际摄入。生熟、加工状态、配方和用油不同会有差异。未知数据留空，0 表示来源明确记录为零。",
    "保留表头和列顺序；可添加、编辑或删除食物行，别名用顿号分隔，名称区分不同生熟状态。注明数据来源。文档存在时以此表为准；未创建时使用内置参考。",
    "内置来源：USDA FoodData Central SR Legacy (April 2018)，CC0。https://fdc.nal.usda.gov/download-datasets/",
    "总结页营养来源筛选门槛（每 100g，仅作参考）：" + SOURCE_THRESHOLDS.map(item=>item.name+" ≥ "+item.minimum+" "+item.unit).join("、") + "。不代表摄入量或是否达标。",
    "",
    row(HEAD), row(HEAD.map(()=>"---")),
  ];
  for(const item of rows)heading.push(row([item.name,item.state,item.aliases.join("、"),...item.numbers,item.source].map(field)));
  return heading.join("\n")+"\n";
}
function recordedMatches(rows,words){
  const exact=new Set((words||[]).map(normalize));
  return rows.filter(row=>exact.has(normalize(row.name))||row.aliases.some(alias=>exact.has(normalize(alias))));
}
function search(rows,query,recorded=[]){
  const text=normalize(query);
  const priority=new Set(recordedMatches(rows,recorded).map(row=>row.name));
  return rows.filter(row=>!text||[row.name,...row.aliases].some(word=>normalize(word).includes(text)))
    .sort((a,b)=>Number(priority.has(b.name))-Number(priority.has(a.name)));
}
// Transparent, conservative screening cutoffs for finding reference nutrient
// sources. These are NOT dietary targets, legal nutrient-content claims or
// a diagnosis. No portion size is assumed and no nutrients are summed.
const SOURCE_THRESHOLDS = [
  [1,5],[3,15],[2,5],[4,2.5],[5,80],[6,1.5],[8,10],[9,90],[10,1],
].map(([index,minimum])=>({index,minimum,name:NUTRIENTS[index][0],unit:NUTRIENTS[index][1]}));

function sourceSummary(rows,words,entries=[]){
  const names = new Map(), aliases = new Map();
  for (const row of rows) {
    names.set(normalize(row.name),row);
    for(const alias of row.aliases) {
      const key=normalize(alias);
      const matches=aliases.get(key)||[];
      matches.push(row);aliases.set(key,matches);
    }
  }
  const tokens=new Set((words||[]).map(normalize).filter(Boolean));
  // Exact recorded custom food names can supplement the builtin classifier.
  // Avoid scanning unknown prose for incidental substrings in the nutrition table.
  for(const raw of entries)for(const part of String(raw??"").normalize("NFKC").split(/[\s、,，。；;！!？?+＋/|]+/)){
    const term=normalize(part);
    if(names.has(term)||aliases.has(term))tokens.add(term);
  }
  const matched=[];
  for(const word of tokens){
    const exact=names.get(word);
    const options=exact?[exact]:(aliases.get(word)||[]);
    if(options.length)matched.push(options);
  }
  // If the food name could refer to more than one preparation, require every
  // available matching preparation to clear the cutoff; null never counts as 0.
  const sources=SOURCE_THRESHOLDS.filter(({index,minimum})=>matched.some(options=>
    options.every(row=>Number.isFinite(row.numbers[index])&&row.numbers[index]>=minimum)));
  return {sources,matched:matched.length,unmatched:tokens.size-matched.length};
}

return { NUTRIENTS, SOURCE_THRESHOLDS, defaults, parse, template, recordedMatches, search, sourceSummary };

})();

const recordAnalysis = (() => {
"use strict";
const expense = expenseModel;
const food = foodClassification;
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
return { exerciseDiet, expenses, expenseComparison, dailyBudget, budgetStatus };

})();

const recordsPanel = (() => {
"use strict";
const exercise = exercisePanel;
const expenses = expensePanel;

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
  if (selected.key === "expenses" && plugin) { expenses.renderExpensePanel(content, plugin, iconButton); return; }
  content.createEl("h4", { text: `${selected.label}记录` });
  content.createEl("p", { text: selected.description });
  content.createEl("p", { cls: "time-list-records-status", text: "记录功能待接入，当前仅开放面板切换。" });
}

return { renderRecordsPanel };

})();
// END GENERATED RECORDS PANEL
