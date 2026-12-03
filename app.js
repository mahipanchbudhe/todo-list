(() => {
  "use strict";

  const STORAGE_KEY = "taskflow_state_v1";
  const THEME_KEY = "taskflow_theme_v1";
  const PRESET_CATEGORIES = ["Personal", "Work", "Study", "Health", "Errands"];
  const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 };
  const PRIORITY_LABELS = { high: "High", medium: "Medium", low: "Low" };
  const SVG_NS = "http://www.w3.org/2000/svg";

  /** @typedef {"low" | "medium" | "high"} Priority */
  /** @typedef {"all" | "active" | "completed"} StatusFilter */
  /** @typedef {"manual" | "newest" | "priority" | "dueDate"} SortOption */

  /**
   * @typedef {Object} Task
   * @property {string} id
   * @property {string} title
   * @property {string} notes
   * @property {boolean} completed
   * @property {Priority} priority
   * @property {string} category
   * @property {string | null} dueDate
   * @property {number} createdAt
   * @property {number | null} completedAt
   * @property {number} order
   */

  const state = {
    /** @type {Task[]} */
    tasks: [],
    /** @type {StatusFilter} */
    filter: "all",
    /** @type {string} */
    category: "all",
    /** @type {"all" | Priority} */
    priority: "all",
    /** @type {SortOption} */
    sortBy: "manual",
    search: "",
    /** @type {string | null} */
    editingId: null,
  };

  /** @type {{ message: string, restore: () => void, timerId: number | null } | null} */
  let activeUndo = null;
  /** @type {string | null} */
  let draggedTaskId = null;

  // Cached DOM references
  const dom = {
    todayDate: document.getElementById("today-date"),
    themeToggle: document.getElementById("theme-toggle"),
    progressText: document.getElementById("progress-text"),
    progressPercent: document.getElementById("progress-percent"),
    progressTrack: document.getElementById("progress-track"),
    progressFill: document.getElementById("progress-fill"),

    taskForm: document.getElementById("task-form"),
    titleInput: document.getElementById("task-title-input"),
    priorityInput: document.getElementById("task-priority-input"),
    categoryInput: document.getElementById("task-category-input"),
    dueInput: document.getElementById("task-due-input"),
    notesInput: document.getElementById("task-notes-input"),
    toggleNotesBtn: document.getElementById("toggle-notes-btn"),
    notesWrap: document.getElementById("composer-notes-wrap"),
    formError: document.getElementById("form-error"),

    tabButtons: Array.from(document.querySelectorAll(".tab-btn")),
    countAll: document.getElementById("count-all"),
    countActive: document.getElementById("count-active"),
    countCompleted: document.getElementById("count-completed"),

    searchInput: document.getElementById("search-input"),
    clearSearchBtn: document.getElementById("clear-search-btn"),
    filterPriority: document.getElementById("filter-priority"),
    filterCategory: document.getElementById("filter-category"),
    sortSelect: document.getElementById("sort-select"),

    taskList: document.getElementById("task-list"),
    emptyState: document.getElementById("empty-state"),
    emptyTitle: document.getElementById("empty-title"),
    emptySubtitle: document.getElementById("empty-subtitle"),
    loadSamplesBtn: document.getElementById("load-samples-btn"),
    resetFiltersBtn: document.getElementById("reset-filters-btn"),

    listFooter: document.getElementById("list-footer"),
    itemsLeftText: document.getElementById("items-left-text"),
    toggleAllBtn: document.getElementById("toggle-all-btn"),
    clearCompletedBtn: document.getElementById("clear-completed-btn"),
    completedClearCount: document.getElementById("completed-clear-count"),

    toast: document.getElementById("toast"),
    toastMessage: document.getElementById("toast-message"),
    toastUndoBtn: document.getElementById("toast-undo-btn"),
    toastCloseBtn: document.getElementById("toast-close-btn"),
  };

  /* -------------------------------------------------------------------------- */
  /* Utilities                                                                  */
  /* -------------------------------------------------------------------------- */

  /**
   * Generate a unique task ID without requiring secure context guarantees.
   * @returns {string}
   */
  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  /**
   * Parse an ISO date string (YYYY-MM-DD) as a local midnight Date.
   * Avoids UTC timezone off-by-one shifts from `new Date("YYYY-MM-DD")`.
   * @param {string | null | undefined} dateStr
   * @returns {Date | null}
   */
  function parseLocalDate(dateStr) {
    if (!dateStr || typeof dateStr !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(year, month, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  /**
   * Return an ISO YYYY-MM-DD string offset from today by `offsetDays`.
   * @param {number} offsetDays
   * @returns {string}
   */
  function getOffsetIsoDate(offsetDays) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /**
   * Format a task due date into a human-friendly label and semantic status.
   * @param {string | null} dueDate
   * @param {boolean} completed
   * @returns {{ label: string, status: "normal" | "today" | "overdue" } | null}
   */
  function formatDueDate(dueDate, completed) {
    const parsed = parseLocalDate(dueDate);
    if (!parsed) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const diffDays = Math.round((parsed.getTime() - today.getTime()) / 86400000);
    const includeYear = parsed.getFullYear() !== today.getFullYear();
    const shortFormatted = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      ...(includeYear ? { year: "numeric" } : {}),
    }).format(parsed);

    if (diffDays === 0) {
      return { label: "Today", status: completed ? "normal" : "today" };
    }
    if (diffDays === 1) {
      return { label: "Tomorrow", status: "normal" };
    }
    if (diffDays < 0) {
      if (completed) {
        return {
          label: diffDays === -1 ? "Yesterday" : shortFormatted,
          status: "normal",
        };
      }
      return {
        label: diffDays === -1 ? "Overdue · Yesterday" : `Overdue · ${shortFormatted}`,
        status: "overdue",
      };
    }

    return { label: shortFormatted, status: "normal" };
  }

  /**
   * Create an SVG element from path definitions without HTML string injection.
   * @param {string} viewBox
   * @param {Array<{ tag: string, attrs: Record<string, string> }>} shapes
   * @returns {SVGSVGElement}
   */
  function createSvgIcon(viewBox, shapes) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    for (const shape of shapes) {
      const el = document.createElementNS(SVG_NS, shape.tag);
      for (const [k, v] of Object.entries(shape.attrs)) {
        el.setAttribute(k, v);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  /* -------------------------------------------------------------------------- */
  /* Storage & Theme                                                            */
  /* -------------------------------------------------------------------------- */

  /**
   * Validate and normalize a raw task object loaded from storage.
   * @param {unknown} raw
   * @param {number} index
   * @returns {Task | null}
   */
  function sanitizeTask(raw, index) {
    if (!raw || typeof raw !== "object") return null;
    const item = /** @type {Record<string, unknown>} */ (raw);
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title) return null;

    const priority =
      item.priority === "high" || item.priority === "medium" || item.priority === "low"
        ? item.priority
        : "medium";
    const dueDate =
      typeof item.dueDate === "string" && parseLocalDate(item.dueDate)
        ? item.dueDate
        : null;

    return {
      id: typeof item.id === "string" && item.id ? item.id : generateId(),
      title: title.slice(0, 200),
      notes: typeof item.notes === "string" ? item.notes.slice(0, 600) : "",
      completed: Boolean(item.completed),
      priority,
      category: typeof item.category === "string" ? item.category.slice(0, 40) : "",
      dueDate,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now() + index,
      completedAt: typeof item.completedAt === "number" ? item.completedAt : null,
      order: typeof item.order === "number" ? item.order : index,
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;

      if (Array.isArray(parsed.tasks)) {
        state.tasks = parsed.tasks
          .map((t, i) => sanitizeTask(t, i))
          .filter(Boolean);
      }
      if (parsed.filter === "all" || parsed.filter === "active" || parsed.filter === "completed") {
        state.filter = parsed.filter;
      }
      if (typeof parsed.category === "string") {
        state.category = parsed.category;
      }
      if (
        parsed.priority === "all" ||
        parsed.priority === "high" ||
        parsed.priority === "medium" ||
        parsed.priority === "low"
      ) {
        state.priority = parsed.priority;
      }
      if (
        parsed.sortBy === "manual" ||
        parsed.sortBy === "newest" ||
        parsed.sortBy === "priority" ||
        parsed.sortBy === "dueDate"
      ) {
        state.sortBy = parsed.sortBy;
      }
    } catch {
      // Fall back cleanly to default in-memory state if storage is unavailable or corrupted.
    }
  }

  function saveState() {
    try {
      const payload = {
        tasks: state.tasks,
        filter: state.filter,
        category: state.category,
        priority: state.priority,
        sortBy: state.sortBy,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota/storage errors so in-memory interaction keeps working.
    }
  }

  /**
   * Apply light or dark theme attribute and update toggle accessibility label.
   * @param {"light" | "dark"} theme
   */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    dom.themeToggle.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
    );
    dom.themeToggle.setAttribute(
      "title",
      theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
    );
  }

  function initTheme() {
    let savedTheme = null;
    try {
      savedTheme = localStorage.getItem(THEME_KEY);
    } catch {
      savedTheme = null;
    }

    if (savedTheme === "dark" || savedTheme === "light") {
      applyTheme(savedTheme);
      return;
    }

    const prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(prefersDark ? "dark" : "light");
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage failures.
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Derived State Queries                                                      */
  /* -------------------------------------------------------------------------- */

  /**
   * Compute aggregate completion counts across all tasks.
   * @param {Task[]} tasks
   */
  function getTaskStats(tasks) {
    const total = tasks.length;
    let completed = 0;
    for (const task of tasks) {
      if (task.completed) completed += 1;
    }
    const active = total - completed;
    const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
    return { total, active, completed, percent };
  }

  /**
   * Compare two tasks according to the selected sort mode.
   * @param {Task} a
   * @param {Task} b
   * @param {SortOption} sortBy
   * @returns {number}
   */
  function compareTasks(a, b, sortBy) {
    if (sortBy === "newest") {
      return b.createdAt - a.createdAt;
    }

    if (sortBy === "priority") {
      const weightDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (weightDiff !== 0) return weightDiff;
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt - a.createdAt;
    }

    if (sortBy === "dueDate") {
      if (a.dueDate && b.dueDate) {
        const cmp = a.dueDate.localeCompare(b.dueDate);
        if (cmp !== 0) return cmp;
      } else if (a.dueDate) {
        return -1;
      } else if (b.dueDate) {
        return 1;
      }
      const weightDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (weightDiff !== 0) return weightDiff;
      return a.order - b.order;
    }

    return a.order - b.order;
  }

  /**
   * Filter and sort tasks for the current view state.
   * @returns {Task[]}
   */
  function getVisibleTasks() {
    const query = state.search.trim().toLowerCase();

    return state.tasks
      .filter((task) => {
        if (state.filter === "active" && task.completed) return false;
        if (state.filter === "completed" && !task.completed) return false;
        if (state.priority !== "all" && task.priority !== state.priority) return false;
        if (state.category !== "all" && task.category !== state.category) return false;

        if (query) {
          const haystack = `${task.title}\n${task.notes}\n${task.category}`.toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => compareTasks(a, b, state.sortBy));
  }

  function hasActiveFilters() {
    return (
      state.filter !== "all" ||
      state.category !== "all" ||
      state.priority !== "all" ||
      state.search.trim().length > 0
    );
  }

  /* -------------------------------------------------------------------------- */
  /* State Mutations                                                            */
  /* -------------------------------------------------------------------------- */

  /**
   * Re-index sequential `order` values based on an ordered array of task IDs.
   * @param {string[]} orderedIds
   */
  function applyTaskOrder(orderedIds) {
    const rankMap = new Map();
    orderedIds.forEach((id, idx) => rankMap.set(id, idx));

    let nextRank = orderedIds.length;
    const remaining = state.tasks
      .filter((t) => !rankMap.has(t.id))
      .sort((a, b) => a.order - b.order);

    for (const task of remaining) {
      rankMap.set(task.id, nextRank++);
    }

    state.tasks = state.tasks.map((task) => ({
      ...task,
      order: rankMap.get(task.id) ?? task.order,
    }));
  }

  /**
   * Add a new task at the top of the manual order.
   * @param {{ title: string, notes: string, priority: Priority, category: string, dueDate: string | null }} input
   */
  function addTask(input) {
    const minOrder = state.tasks.reduce(
      (min, task) => Math.min(min, task.order),
      0
    );
    const newTask = {
      id: generateId(),
      title: input.title,
      notes: input.notes,
      completed: false,
      priority: input.priority,
      category: input.category,
      dueDate: input.dueDate,
      createdAt: Date.now(),
      completedAt: null,
      order: minOrder - 1,
    };

    state.tasks.unshift(newTask);

    // If user adds a task while viewing Completed-only, switch to Active so they see it immediately.
    if (state.filter === "completed") {
      state.filter = "active";
    }

    saveState();
    render();
  }

  /**
   * Toggle completion state of a task by ID.
   * @param {string} taskId
   */
  function toggleTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;

    task.completed = !task.completed;
    task.completedAt = task.completed ? Date.now() : null;

    saveState();
    render();
  }

  /**
   * Save edits from inline edit mode for a task.
   * @param {string} taskId
   * @param {{ title: string, notes: string, priority: Priority, category: string, dueDate: string | null }} updates
   */
  function saveTaskEdit(taskId, updates) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;

    task.title = updates.title;
    task.notes = updates.notes;
    task.priority = updates.priority;
    task.category = updates.category;
    task.dueDate = updates.dueDate;

    state.editingId = null;
    saveState();
    render();
  }

  /**
   * Delete a single task and allow restoring via Undo toast.
   * @param {string} taskId
   */
  function deleteTask(taskId) {
    const index = state.tasks.findIndex((t) => t.id === taskId);
    if (index === -1) return;

    const [removed] = state.tasks.splice(index, 1);
    if (state.editingId === taskId) {
      state.editingId = null;
    }

    saveState();
    render();

    showUndoToast(`Deleted "${removed.title}"`, () => {
      const insertAt = Math.min(index, state.tasks.length);
      state.tasks.splice(insertAt, 0, removed);
      saveState();
      render();
    });
  }

  function clearCompleted() {
    const snapshot = state.tasks.map((t, idx) => ({ task: t, idx }));
    const completedItems = snapshot.filter((entry) => entry.task.completed);
    if (completedItems.length === 0) return;

    state.tasks = state.tasks.filter((t) => !t.completed);
    if (state.editingId && !state.tasks.some((t) => t.id === state.editingId)) {
      state.editingId = null;
    }

    saveState();
    render();

    const count = completedItems.length;
    const label = count === 1 ? "1 completed task cleared" : `${count} completed tasks cleared`;
    showUndoToast(label, () => {
      const existingIds = new Set(state.tasks.map((t) => t.id));
      for (const entry of completedItems) {
        if (!existingIds.has(entry.task.id)) {
          const pos = Math.min(entry.idx, state.tasks.length);
          state.tasks.splice(pos, 0, entry.task);
        }
      }
      saveState();
      render();
    });
  }

  function toggleAllTasks() {
    if (state.tasks.length === 0) return;
    const allCompleted = state.tasks.every((t) => t.completed);
    const nextCompleted = !allCompleted;
    const now = Date.now();

    state.tasks = state.tasks.map((t) => ({
      ...t,
      completed: nextCompleted,
      completedAt: nextCompleted ? t.completedAt ?? now : null,
    }));

    saveState();
    render();
  }

  /**
   * Move a dragged task before or after a target task inside the visible list.
   * Switches to custom manual order so the dropped arrangement persists cleanly.
   * @param {string} sourceId
   * @param {string} targetId
   * @param {boolean} placeAfter
   */
  function reorderTasks(sourceId, targetId, placeAfter) {
    if (!sourceId || !targetId || sourceId === targetId) return;

    const visibleIds = getVisibleTasks().map((t) => t.id);
    const fromIdx = visibleIds.indexOf(sourceId);
    const toIdx = visibleIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    visibleIds.splice(fromIdx, 1);
    const adjustedTargetIdx = visibleIds.indexOf(targetId);
    const insertIdx = placeAfter ? adjustedTargetIdx + 1 : adjustedTargetIdx;
    visibleIds.splice(insertIdx, 0, sourceId);

    applyTaskOrder(visibleIds);
    state.sortBy = "manual";
    saveState();
    render();
  }

  /**
   * Shift a task one step up or down in the visible list (keyboard accessibility).
   * @param {string} taskId
   * @param {-1 | 1} direction
   */
  function nudgeTaskOrder(taskId, direction) {
    const visibleIds = getVisibleTasks().map((t) => t.id);
    const idx = visibleIds.indexOf(taskId);
    const swapIdx = idx + direction;
    if (idx === -1 || swapIdx < 0 || swapIdx >= visibleIds.length) return;

    const [moved] = visibleIds.splice(idx, 1);
    visibleIds.splice(swapIdx, 0, moved);
    applyTaskOrder(visibleIds);
    state.sortBy = "manual";
    saveState();
    render();

    const item = dom.taskList.querySelector(`[data-task-id="${CSS.escape(taskId)}"]`);
    if (item) {
      const handle = /** @type {HTMLElement | null} */ (item.querySelector(".drag-handle"));
      handle?.focus();
    }
  }

  function loadSampleTasks() {
    const baseTime = Date.now();
    /** @type {Task[]} */
    const samples = [
      {
        id: generateId(),
        title: "Finalize Q4 sprint goals & share agenda",
        notes: "Include design review milestones and QA sign-off checklist.",
        completed: false,
        priority: "high",
        category: "Work",
        dueDate: getOffsetIsoDate(0),
        createdAt: baseTime - 3000,
        completedAt: null,
        order: 0,
      },
      {
        id: generateId(),
        title: "Review pull request for notification service",
        notes: "",
        completed: false,
        priority: "medium",
        category: "Work",
        dueDate: getOffsetIsoDate(-1),
        createdAt: baseTime - 4000,
        completedAt: null,
        order: 1,
      },
      {
        id: generateId(),
        title: "Pick up fresh coffee beans & groceries",
        notes: "Oat milk, spinach, sourdough, and dark roast.",
        completed: false,
        priority: "low",
        category: "Errands",
        dueDate: getOffsetIsoDate(1),
        createdAt: baseTime - 5000,
        completedAt: null,
        order: 2,
      },
      {
        id: generateId(),
        title: "30-minute evening mobility & stretch session",
        notes: "",
        completed: true,
        priority: "medium",
        category: "Health",
        dueDate: getOffsetIsoDate(0),
        createdAt: baseTime - 6000,
        completedAt: baseTime - 1000,
        order: 3,
      },
    ];

    state.tasks = samples;
    resetFilters(false);
    saveState();
    render();
  }

  /**
   * Reset active view filters back to defaults.
   * @param {boolean} shouldRender
   */
  function resetFilters(shouldRender = true) {
    state.filter = "all";
    state.category = "all";
    state.priority = "all";
    state.search = "";
    if (shouldRender) {
      saveState();
      render();
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Undo Toast                                                                 */
  /* -------------------------------------------------------------------------- */

  function hideToast() {
    if (activeUndo?.timerId) {
      window.clearTimeout(activeUndo.timerId);
    }
    activeUndo = null;
    dom.toast.hidden = true;
  }

  /**
   * Show an undo toast notification for 5 seconds.
   * @param {string} message
   * @param {() => void} restore
   */
  function showUndoToast(message, restore) {
    hideToast();

    const timerId = window.setTimeout(() => {
      hideToast();
    }, 5000);

    activeUndo = { message, restore, timerId };
    dom.toastMessage.textContent = message;
    dom.toast.hidden = false;
  }

  function executeUndo() {
    if (!activeUndo) return;
    const { restore } = activeUndo;
    hideToast();
    restore();
  }

  /* -------------------------------------------------------------------------- */
  /* Rendering                                                                  */
  /* -------------------------------------------------------------------------- */

  function renderHeaderDate() {
    const formatted = new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(new Date());
    dom.todayDate.textContent = formatted;
  }

  function renderProgress() {
    const stats = getTaskStats(state.tasks);
    dom.progressText.textContent = `${stats.completed} of ${stats.total} done`;
    dom.progressPercent.textContent = `${stats.percent}%`;
    dom.progressTrack.setAttribute("aria-valuenow", String(stats.percent));
    dom.progressFill.style.width = `${stats.percent}%`;
    dom.progressFill.classList.toggle("is-complete", stats.total > 0 && stats.percent === 100);
  }

  function syncCategoryFilterOptions() {
    const categories = new Set(PRESET_CATEGORIES);
    for (const task of state.tasks) {
      if (task.category) categories.add(task.category);
    }

    const currentValue = state.category;
    dom.filterCategory.textContent = "";

    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "All";
    dom.filterCategory.appendChild(allOption);

    for (const cat of categories) {
      const option = document.createElement("option");
      option.value = cat;
      option.textContent = cat;
      dom.filterCategory.appendChild(option);
    }

    dom.filterCategory.value = categories.has(currentValue) ? currentValue : "all";
    if (dom.filterCategory.value !== currentValue) {
      state.category = "all";
    }
  }

  function renderToolbar() {
    const stats = getTaskStats(state.tasks);
    dom.countAll.textContent = String(stats.total);
    dom.countActive.textContent = String(stats.active);
    dom.countCompleted.textContent = String(stats.completed);

    for (const btn of dom.tabButtons) {
      const isSelected = btn.dataset.filter === state.filter;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-selected", String(isSelected));
    }

    if (dom.searchInput.value !== state.search) {
      dom.searchInput.value = state.search;
    }
    dom.clearSearchBtn.hidden = state.search.length === 0;
    dom.filterPriority.value = state.priority;
    syncCategoryFilterOptions();
    dom.sortSelect.value = state.sortBy;
  }

  /**
   * Build a standard task item DOM node.
   * @param {Task} task
   * @returns {HTMLLIElement}
   */
  function createTaskElement(task) {
    const li = document.createElement("li");
    li.className = `task-item${task.completed ? " is-completed" : ""}`;
    li.dataset.taskId = task.id;
    li.dataset.priority = task.priority;
    li.draggable = true;

    // Drag grip handle
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "drag-handle";
    handle.title = "Drag to reorder (or Alt + Up/Down)";
    handle.setAttribute("aria-label", `Reorder task "${task.title}". Use Alt plus Up or Down arrow.`);
    handle.appendChild(
      createSvgIcon("0 0 24 24", [
        { tag: "circle", attrs: { cx: "9", cy: "6", r: "1.2", fill: "currentColor", stroke: "none" } },
        { tag: "circle", attrs: { cx: "15", cy: "6", r: "1.2", fill: "currentColor", stroke: "none" } },
        { tag: "circle", attrs: { cx: "9", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" } },
        { tag: "circle", attrs: { cx: "15", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" } },
        { tag: "circle", attrs: { cx: "9", cy: "18", r: "1.2", fill: "currentColor", stroke: "none" } },
        { tag: "circle", attrs: { cx: "15", cy: "18", r: "1.2", fill: "currentColor", stroke: "none" } },
      ])
    );

    // Accessible checkbox
    const checkWrap = document.createElement("label");
    checkWrap.className = "task-check-wrap";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "task-checkbox-native";
    checkbox.checked = task.completed;
    checkbox.setAttribute(
      "aria-label",
      task.completed ? `Mark "${task.title}" as active` : `Mark "${task.title}" as completed`
    );
    checkbox.addEventListener("change", () => toggleTask(task.id));

    const checkVisual = document.createElement("span");
    checkVisual.className = "task-checkbox-visual";
    checkVisual.appendChild(
      createSvgIcon("0 0 24 24", [
        { tag: "path", attrs: { d: "M5 13l4 4L19 7", "stroke-width": "2.6" } },
      ])
    );

    checkWrap.append(checkbox, checkVisual);

    // Content column
    const content = document.createElement("div");
    content.className = "task-content";

    const title = document.createElement("p");
    title.className = "task-title";
    title.textContent = task.title;
    title.title = "Double-click to edit";
    title.addEventListener("dblclick", () => {
      state.editingId = task.id;
      render();
    });
    content.appendChild(title);

    if (task.notes.trim()) {
      const notes = document.createElement("p");
      notes.className = "task-notes";
      notes.textContent = task.notes;
      content.appendChild(notes);
    }

    const badges = document.createElement("div");
    badges.className = "task-badges";

    const priorityBadge = document.createElement("span");
    priorityBadge.className = `badge badge-priority-${task.priority}`;
    priorityBadge.textContent = PRIORITY_LABELS[task.priority];
    badges.appendChild(priorityBadge);

    if (task.category) {
      const catBadge = document.createElement("span");
      catBadge.className = "badge badge-category";
      catBadge.textContent = task.category;
      badges.appendChild(catBadge);
    }

    const dueInfo = formatDueDate(task.dueDate, task.completed);
    if (dueInfo) {
      const dueBadge = document.createElement("span");
      dueBadge.className = "badge badge-due";
      if (dueInfo.status === "today") dueBadge.classList.add("is-today");
      if (dueInfo.status === "overdue") dueBadge.classList.add("is-overdue");
      dueBadge.appendChild(
        createSvgIcon("0 0 24 24", [
          { tag: "rect", attrs: { x: "3", y: "4", width: "18", height: "18", rx: "2" } },
          { tag: "path", attrs: { d: "M16 2v4" } },
          { tag: "path", attrs: { d: "M8 2v4" } },
          { tag: "path", attrs: { d: "M3 10h18" } },
        ])
      );
      const dueText = document.createElement("span");
      dueText.textContent = dueInfo.label;
      dueBadge.appendChild(dueText);
      badges.appendChild(dueBadge);
    }

    content.appendChild(badges);

    // Action buttons
    const actions = document.createElement("div");
    actions.className = "task-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "action-btn edit-btn";
    editBtn.title = "Edit task";
    editBtn.setAttribute("aria-label", `Edit "${task.title}"`);
    editBtn.appendChild(
      createSvgIcon("0 0 24 24", [
        { tag: "path", attrs: { d: "M12 20h9" } },
        { tag: "path", attrs: { d: "M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" } },
      ])
    );
    editBtn.addEventListener("click", () => {
      state.editingId = task.id;
      render();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "action-btn delete-btn";
    deleteBtn.title = "Delete task";
    deleteBtn.setAttribute("aria-label", `Delete "${task.title}"`);
    deleteBtn.appendChild(
      createSvgIcon("0 0 24 24", [
        { tag: "path", attrs: { d: "M3 6h18" } },
        { tag: "path", attrs: { d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" } },
        { tag: "path", attrs: { d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" } },
      ])
    );
    deleteBtn.addEventListener("click", () => deleteTask(task.id));

    actions.append(editBtn, deleteBtn);
    li.append(handle, checkWrap, content, actions);

    return li;
  }

  /**
   * Build an inline editing form element for the active `editingId`.
   * @param {Task} task
   * @returns {HTMLLIElement}
   */
  function createEditElement(task) {
    const li = document.createElement("li");
    li.className = "task-item is-editing";
    li.dataset.taskId = task.id;
    li.draggable = false;

    const form = document.createElement("form");
    form.className = "edit-form";
    form.noValidate = true;

    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.className = "edit-title-input";
    titleInput.value = task.title;
    titleInput.maxLength = 200;
    titleInput.required = true;
    titleInput.setAttribute("aria-label", "Edit task title");

    const notesInput = document.createElement("textarea");
    notesInput.className = "edit-notes";
    notesInput.rows = 2;
    notesInput.maxLength = 600;
    notesInput.value = task.notes;
    notesInput.placeholder = "Optional notes...";
    notesInput.setAttribute("aria-label", "Edit task notes");

    const controlsRow = document.createElement("div");
    controlsRow.className = "edit-controls-row";

    const prioritySelect = document.createElement("select");
    prioritySelect.className = "meta-select";
    prioritySelect.setAttribute("aria-label", "Edit priority");
    for (const [val, label] of Object.entries(PRIORITY_LABELS)) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      prioritySelect.appendChild(opt);
    }
    prioritySelect.value = task.priority;

    const categorySelect = document.createElement("select");
    categorySelect.className = "meta-select";
    categorySelect.setAttribute("aria-label", "Edit category");
    const noCatOpt = document.createElement("option");
    noCatOpt.value = "";
    noCatOpt.textContent = "No tag";
    categorySelect.appendChild(noCatOpt);
    const allCats = new Set(PRESET_CATEGORIES);
    if (task.category) allCats.add(task.category);
    for (const cat of allCats) {
      const opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = cat;
      categorySelect.appendChild(opt);
    }
    categorySelect.value = task.category;

    const dueInput = document.createElement("input");
    dueInput.type = "date";
    dueInput.className = "meta-date";
    dueInput.value = task.dueDate ?? "";
    dueInput.setAttribute("aria-label", "Edit due date");

    controlsRow.append(prioritySelect, categorySelect, dueInput);

    const errorEl = document.createElement("p");
    errorEl.className = "form-error";
    errorEl.hidden = true;

    const actionsRow = document.createElement("div");
    actionsRow.className = "edit-actions-row";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-secondary btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      state.editingId = null;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary btn-sm";
    saveBtn.textContent = "Save";

    actionsRow.append(cancelBtn, saveBtn);
    form.append(titleInput, notesInput, controlsRow, errorEl, actionsRow);

    titleInput.addEventListener("input", () => {
      errorEl.hidden = true;
    });

    form.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        state.editingId = null;
        render();
      }
    });

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const trimmedTitle = titleInput.value.trim();
      if (!trimmedTitle) {
        errorEl.textContent = "Task title cannot be empty.";
        errorEl.hidden = false;
        titleInput.focus();
        return;
      }

      saveTaskEdit(task.id, {
        title: trimmedTitle,
        notes: notesInput.value.trim(),
        priority: /** @type {Priority} */ (prioritySelect.value),
        category: categorySelect.value,
        dueDate: dueInput.value || null,
      });
    });

    li.appendChild(form);

    // Defer focus until element is attached in DOM.
    window.requestAnimationFrame(() => {
      titleInput.focus();
      titleInput.setSelectionRange(titleInput.value.length, titleInput.value.length);
    });

    return li;
  }

  /**
   * Render either the task list or the appropriate empty state.
   * @param {Task[]} visibleTasks
   */
  function renderTaskList(visibleTasks) {
    dom.taskList.textContent = "";

    if (visibleTasks.length === 0) {
      dom.taskList.hidden = true;
      dom.emptyState.hidden = false;

      if (state.tasks.length === 0) {
        dom.emptyTitle.textContent = "Your list is clear";
        dom.emptySubtitle.textContent =
          "Add a task above to plan your day, or load sample tasks to explore features.";
        dom.loadSamplesBtn.hidden = false;
        dom.resetFiltersBtn.hidden = true;
      } else {
        dom.emptyTitle.textContent = "No matching tasks";
        dom.emptySubtitle.textContent = hasActiveFilters()
          ? "Try adjusting your search query or active filters."
          : "No tasks in this view.";
        dom.loadSamplesBtn.hidden = true;
        dom.resetFiltersBtn.hidden = !hasActiveFilters();
      }
      return;
    }

    dom.taskList.hidden = false;
    dom.emptyState.hidden = true;

    const fragment = document.createDocumentFragment();
    for (const task of visibleTasks) {
      const el =
        state.editingId === task.id
          ? createEditElement(task)
          : createTaskElement(task);
      fragment.appendChild(el);
    }
    dom.taskList.appendChild(fragment);
  }

  function renderFooter() {
    const stats = getTaskStats(state.tasks);
    if (stats.total === 0) {
      dom.listFooter.hidden = true;
      return;
    }

    dom.listFooter.hidden = false;
    dom.itemsLeftText.textContent =
      stats.active === 1 ? "1 task left" : `${stats.active} tasks left`;
    dom.toggleAllBtn.textContent = stats.active === 0 ? "Reopen all" : "Complete all";

    dom.clearCompletedBtn.hidden = stats.completed === 0;
    dom.completedClearCount.textContent = String(stats.completed);
  }

  function render() {
    const visibleTasks = getVisibleTasks();
    renderProgress();
    renderToolbar();
    renderTaskList(visibleTasks);
    renderFooter();
  }

  /* -------------------------------------------------------------------------- */
  /* Event Handlers                                                             */
  /* -------------------------------------------------------------------------- */

  function clearDropIndicators() {
    const items = dom.taskList.querySelectorAll(".drag-over-top, .drag-over-bottom");
    for (const item of items) {
      item.classList.remove("drag-over-top", "drag-over-bottom");
    }
  }

  function bindEvents() {
    dom.themeToggle.addEventListener("click", toggleTheme);

    dom.toggleNotesBtn.addEventListener("click", () => {
      const isExpanded = dom.toggleNotesBtn.getAttribute("aria-expanded") === "true";
      const nextExpanded = !isExpanded;
      dom.toggleNotesBtn.setAttribute("aria-expanded", String(nextExpanded));
      dom.toggleNotesBtn.textContent = nextExpanded ? "− Hide note" : "+ Add note";
      dom.notesWrap.hidden = !nextExpanded;
      if (nextExpanded) {
        dom.notesInput.focus();
      }
    });

    dom.titleInput.addEventListener("input", () => {
      dom.formError.hidden = true;
    });

    dom.taskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = dom.titleInput.value.trim();
      if (!title) {
        dom.formError.textContent = "Please enter a task title.";
        dom.formError.hidden = false;
        dom.titleInput.focus();
        return;
      }

      addTask({
        title,
        notes: dom.notesInput.value.trim(),
        priority: /** @type {Priority} */ (dom.priorityInput.value),
        category: dom.categoryInput.value,
        dueDate: dom.dueInput.value || null,
      });

      dom.titleInput.value = "";
      dom.notesInput.value = "";
      dom.dueInput.value = "";
      dom.priorityInput.value = "medium";
      dom.categoryInput.value = "";
      dom.formError.hidden = true;
      dom.notesWrap.hidden = true;
      dom.toggleNotesBtn.setAttribute("aria-expanded", "false");
      dom.toggleNotesBtn.textContent = "+ Add note";
      dom.titleInput.focus();
    });

    for (const btn of dom.tabButtons) {
      btn.addEventListener("click", () => {
        const nextFilter = /** @type {StatusFilter} */ (btn.dataset.filter || "all");
        if (state.filter === nextFilter) return;
        state.filter = nextFilter;
        saveState();
        render();
      });
    }

    dom.searchInput.addEventListener("input", () => {
      state.search = dom.searchInput.value;
      render();
    });

    dom.clearSearchBtn.addEventListener("click", () => {
      state.search = "";
      render();
      dom.searchInput.focus();
    });

    dom.filterPriority.addEventListener("change", () => {
      state.priority = /** @type {"all" | Priority} */ (dom.filterPriority.value);
      saveState();
      render();
    });

    dom.filterCategory.addEventListener("change", () => {
      state.category = dom.filterCategory.value;
      saveState();
      render();
    });

    dom.sortSelect.addEventListener("change", () => {
      state.sortBy = /** @type {SortOption} */ (dom.sortSelect.value);
      saveState();
      render();
    });

    dom.loadSamplesBtn.addEventListener("click", loadSampleTasks);
    dom.resetFiltersBtn.addEventListener("click", () => resetFilters(true));
    dom.toggleAllBtn.addEventListener("click", toggleAllTasks);
    dom.clearCompletedBtn.addEventListener("click", clearCompleted);

    dom.toastUndoBtn.addEventListener("click", executeUndo);
    dom.toastCloseBtn.addEventListener("click", hideToast);

    // Drag & Drop + Keyboard Reorder on task list
    dom.taskList.addEventListener("dragstart", (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      const item = target.closest(".task-item");
      if (!item || item.classList.contains("is-editing")) {
        e.preventDefault();
        return;
      }
      draggedTaskId = item.getAttribute("data-task-id");
      item.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggedTaskId || "");
      }
    });

    dom.taskList.addEventListener("dragover", (e) => {
      if (!draggedTaskId) return;
      const target = /** @type {HTMLElement} */ (e.target);
      const item = target.closest(".task-item");
      if (!item) return;

      const targetId = item.getAttribute("data-task-id");
      if (!targetId || targetId === draggedTaskId) return;

      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "move";
      }

      clearDropIndicators();
      const rect = item.getBoundingClientRect();
      const isBottomHalf = e.clientY > rect.top + rect.height / 2;
      item.classList.add(isBottomHalf ? "drag-over-bottom" : "drag-over-top");
    });

    dom.taskList.addEventListener("dragleave", (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      const item = target.closest(".task-item");
      const related = /** @type {Node | null} */ (e.relatedTarget);
      if (item && (!related || !item.contains(related))) {
        item.classList.remove("drag-over-top", "drag-over-bottom");
      }
    });

    dom.taskList.addEventListener("drop", (e) => {
      if (!draggedTaskId) return;
      const target = /** @type {HTMLElement} */ (e.target);
      const item = target.closest(".task-item");
      if (!item) return;

      e.preventDefault();
      const targetId = item.getAttribute("data-task-id");
      const rect = item.getBoundingClientRect();
      const placeAfter = e.clientY > rect.top + rect.height / 2;

      clearDropIndicators();
      if (targetId && targetId !== draggedTaskId) {
        reorderTasks(draggedTaskId, targetId, placeAfter);
      }
      draggedTaskId = null;
    });

    dom.taskList.addEventListener("dragend", () => {
      draggedTaskId = null;
      clearDropIndicators();
      const dragging = dom.taskList.querySelector(".is-dragging");
      dragging?.classList.remove("is-dragging");
    });

    dom.taskList.addEventListener("keydown", (e) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      const target = /** @type {HTMLElement} */ (e.target);
      const item = target.closest(".task-item");
      const taskId = item?.getAttribute("data-task-id");
      if (!taskId || item?.classList.contains("is-editing")) return;

      e.preventDefault();
      nudgeTaskOrder(taskId, e.key === "ArrowUp" ? -1 : 1);
    });

    // Global keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const activeTag = document.activeElement?.tagName;
      const isTyping =
        activeTag === "INPUT" ||
        activeTag === "TEXTAREA" ||
        activeTag === "SELECT";

      if (e.key === "Escape") {
        if (state.editingId) {
          state.editingId = null;
          render();
          return;
        }
        if (document.activeElement === dom.searchInput) {
          if (state.search) {
            state.search = "";
            render();
          } else {
            dom.searchInput.blur();
          }
          return;
        }
        if (isTyping && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "/") {
        e.preventDefault();
        dom.searchInput.focus();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        dom.titleInput.focus();
      }
    });
  }

  /* -------------------------------------------------------------------------- */
  /* Bootstrap                                                                  */
  /* -------------------------------------------------------------------------- */

  function init() {
    initTheme();
    renderHeaderDate();
    loadState();
    bindEvents();
    render();
  }

  init();
})();
