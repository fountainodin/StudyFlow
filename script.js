"use strict";

// ---------- Storage keys ----------
// "studyflow-tasks", "studyflow-sessions", "studyflow-skills", "studyflow-notes"
// and "studyflow-session-log" keep their original names so saved data carries over.

const TASK_LOG_KEY = "studyflow-task-log";
const FOCUS_KEY = "studyflow-focus-minutes";
const GOAL_KEY = "studyflow-daily-goal";
const SNAPSHOT_KEY = "studyflow-before-restore";

// ---------- Shared helpers ----------

function getElement(id) {
    return document.getElementById(id);
}

// localStorage can throw (private mode, storage full, blocked by settings).
// The app keeps working and tells the student instead of crashing.
let storageWarned = false;

function storageGet(key) {
    try {
        return localStorage.getItem(key);
    } catch (error) {
        return null;
    }
}

function storageSet(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (error) {
        if (!storageWarned) {
            storageWarned = true;
            showMessage(
                "Could not save in this browser. Download a backup to keep your data."
            );
        }
        return false;
    }
}

function storageRemove(key) {
    try {
        localStorage.removeItem(key);
    } catch (error) {
        // Nothing to do
    }
}

function readArray(key) {
    const raw = storageGet(key);

    if (raw === null) {
        return [];
    }

    try {
        const value = JSON.parse(raw);

        if (Array.isArray(value)) {
            return value;
        }

        if (value === null) {
            return [];
        }
    } catch (error) {
        // Fall through to the safety copy below
    }

    // Unreadable data: keep a copy so the next save cannot wipe it out
    storageSet(`${key}-unreadable`, raw);
    return [];
}

function readObjects(key) {
    return readArray(key).filter((item) => item && typeof item === "object");
}

function readNumber(key) {
    const value = Number(storageGet(key));
    return Number.isFinite(value) && value >= 0 ? value : 0;
}

function saveArray(key, value) {
    storageSet(key, JSON.stringify(value));
}

function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function isDateKey(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Turns "2026-11-30" into a readable local date like "30 Nov 2026"
function formatDueDate(dateKey) {
    const [year, month, day] = dateKey.split("-").map(Number);
    const date = new Date(year, month - 1, day);

    return date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

// Whole days between today and a date key (negative = in the past)
function daysFromToday(dateKey) {
    const [year, month, day] = dateKey.split("-").map(Number);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return Math.round((new Date(year, month - 1, day) - today) / 86400000);
}

function formatSavedDate(isoString) {
    const date = new Date(isoString);

    if (Number.isNaN(date.getTime())) {
        return "";
    }

    return date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

function formatMinutes(total) {
    const minutes = Math.round(total);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;

    if (hours === 0) {
        return `${rest}m`;
    }

    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

function removeOne(list, value) {
    const position = list.indexOf(value);

    if (position !== -1) {
        list.splice(position, 1);
    }
}

// Small message that slides up from the bottom (replaces alert).
// An optional action adds a button, used for "Undo".
let toastTimeout = null;

function showMessage(message, action) {
    const toast = getElement("toast");

    if (!toast) {
        return;
    }

    toast.textContent = message;

    if (action) {
        const button = document.createElement("button");

        button.type = "button";
        button.textContent = action.label;
        button.addEventListener("click", () => {
            toast.classList.remove("show");
            action.run();
        });

        toast.appendChild(button);
    }

    toast.classList.add("show");

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        toast.classList.remove("show");
    }, action ? 7000 : 4000);
}

// Deletes items right away but offers Undo, so nothing is lost by accident.
// getList is a function because the arrays can be replaced (restore, other tabs).
function removeWithUndo(getList, indexes, message, save, render) {
    const removed = indexes
        .slice()
        .sort((a, b) => a - b)
        .map((index) => ({ index, item: getList()[index] }));

    removed
        .slice()
        .reverse()
        .forEach(({ index }) => getList().splice(index, 1));

    save();
    render();

    showMessage(message, {
        label: "Undo",
        run: () => {
            const list = getList();

            removed.forEach(({ index, item }) => {
                list.splice(Math.min(index, list.length), 0, item);
            });

            save();
            render();
        }
    });
}

// ---------- Tasks ----------

const taskForm = getElement("task-form");
const taskInput = getElement("task-input");
const taskList = getElement("task-list");
const taskPriority = getElement("task-priority");
const taskDue = getElement("task-due");
const taskFilters = getElement("task-filters");
const taskSort = getElement("task-sort");
const clearCompletedButton = getElement("clear-completed");

const PRIORITY_ORDER = { High: 0, Normal: 1, Low: 2 };

let currentTaskFilter = "all";
let currentTaskSort = "added";
let editingTaskIndex = null;

let tasks = readObjects("studyflow-tasks");

// One date per completed task. It is kept separately from the tasks, so
// deleting a finished task never erases it from your daily and weekly progress.
function readTaskLog() {
    if (storageGet(TASK_LOG_KEY) !== null) {
        return readArray(TASK_LOG_KEY).filter(isDateKey);
    }

    // First run: build the history from tasks completed earlier
    const log = tasks
        .filter((task) => task.completed && isDateKey(task.completedDate))
        .map((task) => task.completedDate);

    saveArray(TASK_LOG_KEY, log);
    return log;
}

let taskLog = readTaskLog();

function readDailyGoal() {
    const value = Math.floor(readNumber(GOAL_KEY));
    return value >= 1 && value <= 20 ? value : 5;
}

let dailyGoal = readDailyGoal();

function saveTasks() {
    saveArray("studyflow-tasks", tasks);
}

function saveTaskLog() {
    saveArray(TASK_LOG_KEY, taskLog);
}

function normalPriority(task) {
    return PRIORITY_ORDER[task.priority] === undefined
        ? "Normal"
        : task.priority;
}

function completedToday() {
    const today = localDateKey();
    return taskLog.filter((day) => day === today).length;
}

// Which tasks to show (filter) and in what order (sort).
// The numbers are real positions in "tasks", so Edit and Delete stay correct.
function visibleTaskIndexes() {
    const indexes = [];

    tasks.forEach((task, index) => {
        const shouldShowTask =
            currentTaskFilter === "all" ||
            (currentTaskFilter === "active" && !task.completed) ||
            (currentTaskFilter === "completed" && task.completed);

        if (shouldShowTask) {
            indexes.push(index);
        }
    });

    if (currentTaskSort === "due" || currentTaskSort === "priority") {
        indexes.sort((a, b) => {
            const first = tasks[a];
            const second = tasks[b];
            const doneDifference =
                Number(Boolean(first.completed)) -
                Number(Boolean(second.completed));

            if (doneDifference !== 0) {
                return doneDifference;
            }

            if (currentTaskSort === "due") {
                const firstDue = isDateKey(first.dueDate) ? first.dueDate : "9999-99-99";
                const secondDue = isDateKey(second.dueDate) ? second.dueDate : "9999-99-99";

                return firstDue.localeCompare(secondDue) || a - b;
            }

            return (
                PRIORITY_ORDER[normalPriority(first)] -
                    PRIORITY_ORDER[normalPriority(second)] || a - b
            );
        });
    }

    return indexes;
}

function buildDueText(task) {
    if (!isDateKey(task.dueDate)) {
        return null;
    }

    const dueText = document.createElement("span");
    const days = daysFromToday(task.dueDate);

    dueText.className = "due-date";
    dueText.title = formatDueDate(task.dueDate);

    if (task.completed || days > 1) {
        dueText.textContent = `Due ${formatDueDate(task.dueDate)}`;
    } else if (days === 1) {
        dueText.textContent = "Due tomorrow";
        dueText.classList.add("due-soon");
    } else if (days === 0) {
        dueText.textContent = "Due today";
        dueText.classList.add("due-soon");
    } else {
        dueText.textContent =
            `Overdue by ${-days} ${-days === 1 ? "day" : "days"}`;
        dueText.classList.add("overdue");
    }

    return dueText;
}

function toggleTask(index) {
    const task = tasks[index];

    task.completed = !task.completed;

    if (task.completed) {
        task.completedDate = localDateKey();
        taskLog.push(task.completedDate);
    } else {
        removeOne(taskLog, task.completedDate);
        delete task.completedDate;
    }

    saveTasks();
    saveTaskLog();
    renderTasks();

    // Keep keyboard focus on the same task after the list redraws
    const checkbox = taskList
        ? taskList.querySelector(`[data-index="${index}"] .task-check`)
        : null;

    if (checkbox) {
        checkbox.focus();
    }

    if (task.completed && completedToday() === dailyGoal) {
        showMessage("Daily goal reached. Great work!");
    }
}

function buildTaskEditor(task, index) {
    const item = document.createElement("li");
    const textField = document.createElement("input");
    const prioritySelect = document.createElement("select");
    const dueField = document.createElement("input");
    const saveButton = document.createElement("button");
    const cancelButton = document.createElement("button");
    const fields = document.createElement("div");
    const buttons = document.createElement("div");

    item.className = "task-edit";
    item.dataset.index = String(index);
    fields.className = "task-edit-fields";
    buttons.className = "task-actions";

    textField.type = "text";
    textField.value = task.text || "";
    textField.maxLength = 120;
    textField.setAttribute("aria-label", "Edit task");

    Object.keys(PRIORITY_ORDER).forEach((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = `${name} priority`;
        prioritySelect.appendChild(option);
    });
    prioritySelect.value = normalPriority(task);
    prioritySelect.setAttribute("aria-label", "Edit priority");

    dueField.type = "date";
    dueField.value = isDateKey(task.dueDate) ? task.dueDate : "";
    dueField.setAttribute("aria-label", "Edit due date");

    saveButton.type = "button";
    saveButton.textContent = "Save";
    saveButton.className = "primary-button";

    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";

    function save() {
        const text = textField.value.trim();

        if (text === "") {
            showMessage("A task cannot be empty.");
            textField.focus();
            return;
        }

        tasks[index].text = text;
        tasks[index].priority = prioritySelect.value;
        tasks[index].dueDate = dueField.value;
        editingTaskIndex = null;

        saveTasks();
        renderTasks();
        showMessage("Task updated.");
    }

    function cancel() {
        editingTaskIndex = null;
        renderTasks();
    }

    saveButton.addEventListener("click", save);
    cancelButton.addEventListener("click", cancel);

    item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && event.target.tagName !== "BUTTON") {
            event.preventDefault();
            save();
        } else if (event.key === "Escape") {
            cancel();
        }
    });

    fields.append(textField, prioritySelect, dueField);
    buttons.append(saveButton, cancelButton);
    item.append(fields, buttons);

    return item;
}

function buildTaskItem(task, index) {
    if (editingTaskIndex === index) {
        return buildTaskEditor(task, index);
    }

    const listItem = document.createElement("li");
    const checkbox = document.createElement("input");
    const body = document.createElement("div");
    const taskText = document.createElement("span");
    const meta = document.createElement("div");
    const priorityText = document.createElement("span");
    const actions = document.createElement("div");
    const editButton = document.createElement("button");
    const deleteButton = document.createElement("button");
    const priority = normalPriority(task);

    listItem.dataset.index = String(index);

    checkbox.type = "checkbox";
    checkbox.className = "task-check";
    checkbox.checked = Boolean(task.completed);
    checkbox.setAttribute(
        "aria-label",
        `${task.completed ? "Mark as not done" : "Mark as done"}: ${task.text || ""}`
    );

    body.className = "task-body";
    taskText.className = "task-text";
    taskText.textContent = task.text || "";

    meta.className = "task-meta";
    priorityText.className = `priority-${priority.toLowerCase()}`;
    priorityText.textContent = `${priority} priority`;
    meta.appendChild(priorityText);

    const dueText = buildDueText(task);

    if (dueText) {
        meta.appendChild(dueText);
    }

    actions.className = "task-actions";

    editButton.type = "button";
    editButton.textContent = "Edit";

    deleteButton.type = "button";
    deleteButton.textContent = "Delete";
    deleteButton.className = "delete-button";

    if (task.completed) {
        listItem.classList.add("completed");
    }

    if (priority === "High") {
        listItem.classList.add("high-priority-task");
    }

    checkbox.addEventListener("change", () => toggleTask(index));

    editButton.addEventListener("click", () => {
        editingTaskIndex = index;
        renderTasks();
    });

    deleteButton.addEventListener("click", () => {
        editingTaskIndex = null;
        removeWithUndo(
            () => tasks,
            [index],
            "Task deleted.",
            saveTasks,
            renderTasks
        );
    });

    body.append(taskText, meta);
    actions.append(editButton, deleteButton);
    listItem.append(checkbox, body, actions);

    return listItem;
}

// Filter buttons show a count and which one is selected
function updateTaskControls() {
    const counts = {
        all: tasks.length,
        active: tasks.filter((task) => !task.completed).length,
        completed: tasks.filter((task) => task.completed).length
    };

    if (taskFilters) {
        taskFilters.querySelectorAll("[data-task-filter]").forEach((button) => {
            const name = button.dataset.taskFilter;
            const count = document.createElement("span");
            const selected = name === currentTaskFilter;

            if (!button.dataset.label) {
                button.dataset.label = button.textContent.trim();
            }

            count.className = "filter-count";
            count.textContent = String(counts[name]);

            button.replaceChildren(button.dataset.label, count);
            button.classList.toggle("selected-filter", selected);
            button.setAttribute("aria-pressed", String(selected));
        });
    }

    if (clearCompletedButton) {
        clearCompletedButton.hidden = counts.completed === 0;
    }
}

function renderTasks() {
    if (taskList) {
        taskList.replaceChildren();

        visibleTaskIndexes().forEach((index) => {
            taskList.appendChild(buildTaskItem(tasks[index], index));
        });

        // Empty state: runs once, after the loop
        if (taskList.children.length === 0) {
            const empty = document.createElement("li");
            empty.className = "empty-state";
            empty.textContent =
                tasks.length === 0
                    ? "No tasks yet. Add one above to get started."
                    : "No tasks in this view.";
            taskList.appendChild(empty);
        }

        const editField = taskList.querySelector(".task-edit input[type='text']");

        if (editField) {
            editField.focus();
        }
    }

    updateTaskControls();
    updateDashboardStats();
}

if (taskForm && taskInput) {
    taskForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const text = taskInput.value.trim();

        if (text === "") {
            return;
        }

        tasks.push({
            text,
            priority: taskPriority ? taskPriority.value : "Normal",
            dueDate: taskDue && taskDue.value ? taskDue.value : "",
            completed: false
        });

        // A new task would be hidden by the "Completed" filter
        if (currentTaskFilter === "completed") {
            currentTaskFilter = "all";
        }

        editingTaskIndex = null;
        saveTasks();
        renderTasks();

        taskInput.value = "";

        if (taskDue) {
            taskDue.value = "";
        }

        taskInput.focus();
    });
}

if (taskFilters) {
    taskFilters.addEventListener("click", (event) => {
        const button = event.target.closest("[data-task-filter]");

        if (!button) {
            return;
        }

        currentTaskFilter = button.dataset.taskFilter;
        editingTaskIndex = null;
        renderTasks();
    });
}

if (taskSort) {
    taskSort.addEventListener("change", () => {
        currentTaskSort = taskSort.value;
        editingTaskIndex = null;
        renderTasks();
    });
}

if (clearCompletedButton) {
    clearCompletedButton.addEventListener("click", () => {
        const indexes = [];

        tasks.forEach((task, index) => {
            if (task.completed) {
                indexes.push(index);
            }
        });

        if (indexes.length === 0) {
            return;
        }

        editingTaskIndex = null;
        removeWithUndo(
            () => tasks,
            indexes,
            `${indexes.length} completed ${indexes.length === 1 ? "task" : "tasks"} cleared.`,
            saveTasks,
            renderTasks
        );
    });
}

// ---------- Coding skills ----------

const skillForm = getElement("skill-form");
const skillInput = getElement("skill-input");
const skillList = getElement("skill-list");
const skillsSummary = getElement("skills-summary");

let skills = readObjects("studyflow-skills");

function saveSkills() {
    saveArray("studyflow-skills", skills);
}

function skillLevel(progress) {
    if (progress <= 0) {
        return "Not started";
    }

    if (progress < 34) {
        return "Beginner";
    }

    if (progress < 67) {
        return "Intermediate";
    }

    return progress < 100 ? "Advanced" : "Mastered";
}

function updateSkillSummary() {
    if (!skillsSummary) {
        return;
    }

    if (skills.length === 0) {
        skillsSummary.textContent = "";
        return;
    }

    const total = skills.reduce(
        (sum, skill) => sum + (Number(skill.progress) || 0),
        0
    );

    skillsSummary.textContent =
        `${skills.length} ${skills.length === 1 ? "skill" : "skills"} · ` +
        `${Math.round(total / skills.length)}% average progress`;
}

function renderSkills() {
    if (skillList) {
        skillList.replaceChildren();

        skills.forEach((skill, index) => {
            const container = document.createElement("div");
            const head = document.createElement("div");
            const label = document.createElement("label");
            const levelText = document.createElement("span");
            const progress = document.createElement("input");
            const progressText = document.createElement("span");
            const deleteButton = document.createElement("button");

            container.className = "skill-item";
            head.className = "skill-head";
            levelText.className = "skill-level";

            label.textContent = skill.name || "";
            label.htmlFor = `skill-progress-${index}`;

            progress.type = "range";
            progress.id = `skill-progress-${index}`;
            progress.min = "0";
            progress.max = "100";
            progress.value = String(Number(skill.progress) || 0);
            progress.style.setProperty("--fill", `${progress.value}%`);

            progressText.className = "skill-percent";
            progressText.textContent = `${progress.value}%`;
            levelText.textContent = skillLevel(Number(progress.value));

            progress.addEventListener("input", () => {
                skills[index].progress = Number(progress.value);
                progress.style.setProperty("--fill", `${progress.value}%`);
                progressText.textContent = `${progress.value}%`;
                levelText.textContent = skillLevel(Number(progress.value));

                saveSkills();
                updateDashboardStats();
            });

            deleteButton.type = "button";
            deleteButton.textContent = "Delete";
            deleteButton.className = "delete-button";

            deleteButton.addEventListener("click", () => {
                removeWithUndo(
                    () => skills,
                    [index],
                    "Skill deleted.",
                    saveSkills,
                    renderSkills
                );
            });

            head.append(label, levelText);
            container.append(head, progress, progressText, deleteButton);
            skillList.appendChild(container);
        });

        // Empty state: runs once, after the loop
        if (skillList.children.length === 0) {
            const empty = document.createElement("div");
            empty.className = "empty-state";
            empty.textContent = "No skills yet. Add one above to start tracking.";
            skillList.appendChild(empty);
        }
    }

    updateDashboardStats();
}

if (skillForm && skillInput) {
    skillForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const name = skillInput.value.trim();

        if (name === "") {
            return;
        }

        const exists = skills.some(
            (skill) => (skill.name || "").toLowerCase() === name.toLowerCase()
        );

        if (exists) {
            showMessage(`${name} is already on your list.`);
            return;
        }

        skills.push({
            name,
            progress: 0
        });

        saveSkills();
        renderSkills();

        skillInput.value = "";
        skillInput.focus();
    });
}

// ---------- Study timer ----------

const timerDisplay = getElement("timer");
const startButton = getElement("start-timer");
const pauseButton = getElement("pause-timer");
const resetButton = getElement("reset-timer");
const sessionCount = getElement("session-count");
const todaySessions = getElement("today-sessions");
const focusTime = getElement("focus-time");
const timerRing = getElement("timer-ring-progress");
const timerStatus = getElement("timer-status");

const TIMER_KEY = "studyflow-timer";
const LENGTH_KEY = "studyflow-timer-minutes";
const ALLOWED_MINUTES = [15, 25, 45, 50];
const RING_LENGTH = 2 * Math.PI * 54;
const BASE_TITLE = document.title;
const timerLength = getElement("timer-length");

function readTimerMinutes() {
    const saved = readNumber(LENGTH_KEY);
    return ALLOWED_MINUTES.includes(saved) ? saved : 25;
}

// Session length in seconds (chosen by the student, default 25 minutes)
let focusDuration = readTimerMinutes() * 60;

let timeLeft = focusDuration;
let timerInterval = null;
let timerEndTime = null;
let completedSessions = readNumber("studyflow-sessions");
let focusMinutes = readNumber(FOCUS_KEY);

// One date entry for every finished session, used for the weekly chart
let sessionLog = readArray("studyflow-session-log").filter(isDateKey);

function saveTimerState() {
    storageSet(TIMER_KEY, JSON.stringify({ timeLeft, timerEndTime }));
}

function loadTimerState() {
    try {
        const saved = JSON.parse(storageGet(TIMER_KEY));

        if (!saved) {
            return;
        }

        if (Number.isFinite(saved.timerEndTime)) {
            timerEndTime = saved.timerEndTime;
            timeLeft = Math.max(
                0,
                Math.ceil((timerEndTime - Date.now()) / 1000)
            );
        } else if (
            Number.isFinite(saved.timeLeft) &&
            saved.timeLeft >= 0 &&
            saved.timeLeft <= focusDuration
        ) {
            timeLeft = saved.timeLeft;
        }
    } catch (error) {
        // Ignore broken saved data and start fresh
    }
}

// Draws the clock, the progress ring, the status text and the tab title
function displayTime() {
    if (!timerDisplay) {
        return;
    }

    const minutes = Math.floor(timeLeft / 60);
    const seconds = timeLeft % 60;
    const clock =
        `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

    const running = timerEndTime !== null;
    const finished = !running && timeLeft === 0;
    const paused = !running && timeLeft > 0 && timeLeft < focusDuration;

    timerDisplay.textContent = clock;

    if (timerRing) {
        const remaining = Math.min(1, timeLeft / focusDuration);

        timerRing.style.strokeDasharray = String(RING_LENGTH);
        timerRing.style.strokeDashoffset = String(RING_LENGTH * (1 - remaining));
        timerRing.classList.toggle("done", finished);
    }

    if (timerStatus) {
        timerStatus.textContent = running
            ? "Focusing"
            : finished
                ? "Session complete"
                : paused
                    ? "Paused"
                    : "Ready to focus";
    }

    if (startButton) {
        startButton.disabled = running;
        startButton.textContent = paused ? "Resume" : "Start";
    }

    if (pauseButton) {
        pauseButton.disabled = !running;
    }

    document.title = running
        ? `${clock} · StudyFlow`
        : finished
            ? "Session complete · StudyFlow"
            : BASE_TITLE;
}

function updateSessionCount() {
    if (sessionCount) {
        sessionCount.textContent = String(completedSessions);
    }

    if (todaySessions) {
        const today = localDateKey();
        todaySessions.textContent = String(
            sessionLog.filter((day) => day === today).length
        );
    }

    if (focusTime) {
        focusTime.textContent = formatMinutes(focusMinutes);
    }

    updateDashboardStats();
}

function finishTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
    timerEndTime = null;
    timeLeft = 0;
    displayTime();

    sessionLog.push(localDateKey());
    saveArray("studyflow-session-log", sessionLog);

    completedSessions += 1;
    storageSet("studyflow-sessions", String(completedSessions));

    focusMinutes += focusDuration / 60;
    storageSet(FOCUS_KEY, String(focusMinutes));

    saveTimerState();
    updateSessionCount();
    showMessage("Focus session completed! Great work!");
}

function tick() {
    timeLeft = Math.max(
        0,
        Math.ceil((timerEndTime - Date.now()) / 1000)
    );
    displayTime();

    if (timeLeft <= 0) {
        finishTimer();
    }
}

function startTimer() {
    if (timerInterval !== null) {
        return;
    }

    if (timeLeft <= 0) {
        timeLeft = focusDuration;
    }

    timerEndTime = Date.now() + timeLeft * 1000;
    saveTimerState();
    displayTime();

    timerInterval = setInterval(tick, 1000);
}

function pauseTimer() {
    if (timerInterval === null) {
        return;
    }

    clearInterval(timerInterval);
    timerInterval = null;

    timeLeft = Math.max(
        0,
        Math.ceil((timerEndTime - Date.now()) / 1000)
    );
    timerEndTime = null;

    saveTimerState();
    displayTime();
}

function resetTimer() {
    if (timerInterval !== null) {
        clearInterval(timerInterval);
        timerInterval = null;
    }

    timerEndTime = null;
    timeLeft = focusDuration;

    saveTimerState();
    displayTime();
}

if (startButton) {
    startButton.addEventListener("click", startTimer);
}

if (pauseButton) {
    pauseButton.addEventListener("click", pauseTimer);
}

if (resetButton) {
    resetButton.addEventListener("click", resetTimer);
}

// Browsers slow down timers in background tabs, so catch up when you return
document.addEventListener("visibilitychange", () => {
    if (!document.hidden && timerEndTime !== null) {
        tick();
    }
});

if (timerLength) {
    timerLength.value = String(focusDuration / 60);

    timerLength.addEventListener("change", () => {
        if (timerInterval !== null) {
            timerLength.value = String(focusDuration / 60);
            showMessage("Pause the timer before changing its length.");
            return;
        }

        const minutes = Number(timerLength.value);

        if (!ALLOWED_MINUTES.includes(minutes)) {
            timerLength.value = String(focusDuration / 60);
            return;
        }

        focusDuration = minutes * 60;
        storageSet(LENGTH_KEY, String(minutes));
        resetTimer();
        showMessage(`Timer set to ${minutes} minutes.`);
    });
}

// ---------- Study notes ----------

const notesForm = getElement("notes-form");
const subjectInput = getElement("subject-input");
const noteInput = getElement("note-input");
const notesList = getElement("notes-list");
const notesCount = getElement("notes-count");
const subjectOptions = getElement("subject-options");

let notes = readObjects("studyflow-notes");
let editingNoteIndex = null;

// Search, subject filter and sort order
const notesSearch = getElement("notes-search");
const notesSubjectFilter = getElement("notes-subject-filter");
const notesSort = getElement("notes-sort");
let noteSearchText = "";
let noteSubject = "all";
let noteSortOrder = "newest";

// Rebuilds the subject dropdown from the subjects your notes use
function updateSubjectFilter() {
    const subjects = [
        ...new Set(
            notes
                .map((note) => (note.subject || "").trim())
                .filter(Boolean)
        )
    ].sort((a, b) => a.localeCompare(b));

    // Suggest existing subjects while typing a new note
    if (subjectOptions) {
        subjectOptions.replaceChildren();

        subjects.forEach((subject) => {
            const option = document.createElement("option");
            option.value = subject;
            subjectOptions.appendChild(option);
        });
    }

    if (!notesSubjectFilter) {
        return;
    }

    if (noteSubject !== "all" && !subjects.includes(noteSubject)) {
        noteSubject = "all";
    }

    notesSubjectFilter.replaceChildren();

    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "All subjects";
    notesSubjectFilter.appendChild(allOption);

    subjects.forEach((subject) => {
        const option = document.createElement("option");
        option.value = subject;
        option.textContent = subject;
        notesSubjectFilter.appendChild(option);
    });

    notesSubjectFilter.value = noteSubject;
}

function noteMatchesFilters(note) {
    const subject = (note.subject || "").trim();

    if (noteSubject !== "all" && subject !== noteSubject) {
        return false;
    }

    const query = noteSearchText.trim().toLowerCase();

    if (query === "") {
        return true;
    }

    return (
        subject.toLowerCase().includes(query) ||
        (note.text || "").toLowerCase().includes(query)
    );
}

// Pinned notes first, then the chosen order.
// The numbers are real positions in "notes", so Edit and Delete stay correct.
function visibleNoteIndexes() {
    const indexes = [];

    notes.forEach((note, index) => {
        if (noteMatchesFilters(note)) {
            indexes.push(index);
        }
    });

    const newestFirst = (a, b) =>
        (notes[b].createdAt || "").localeCompare(notes[a].createdAt || "") ||
        b - a;

    indexes.sort((a, b) => {
        const pinDifference =
            Number(Boolean(notes[b].pinned)) - Number(Boolean(notes[a].pinned));

        if (pinDifference !== 0) {
            return pinDifference;
        }

        if (noteSortOrder === "oldest") {
            return newestFirst(b, a);
        }

        if (noteSortOrder === "subject") {
            return (
                (notes[a].subject || "").localeCompare(notes[b].subject || "") ||
                newestFirst(a, b)
            );
        }

        return newestFirst(a, b);
    });

    return indexes;
}

if (notesSearch) {
    notesSearch.addEventListener("input", () => {
        noteSearchText = notesSearch.value;
        editingNoteIndex = null;
        renderNotes();
    });
}

if (notesSubjectFilter) {
    notesSubjectFilter.addEventListener("change", () => {
        noteSubject = notesSubjectFilter.value;
        editingNoteIndex = null;
        renderNotes();
    });
}

if (notesSort) {
    notesSort.addEventListener("change", () => {
        noteSortOrder = notesSort.value;
        editingNoteIndex = null;
        renderNotes();
    });
}

function saveNotes() {
    saveArray("studyflow-notes", notes);
}

function buildNoteEditor(note, index) {
    const noteCard = document.createElement("article");
    const subjectField = document.createElement("input");
    const textField = document.createElement("textarea");
    const buttons = document.createElement("div");
    const saveButton = document.createElement("button");
    const cancelButton = document.createElement("button");

    noteCard.className = "note-card";
    buttons.className = "note-actions";

    subjectField.type = "text";
    subjectField.value = note.subject || "";
    subjectField.setAttribute("list", "subject-options");
    subjectField.setAttribute("aria-label", "Edit subject");

    textField.value = note.text || "";
    textField.rows = 4;
    textField.setAttribute("aria-label", "Edit note");

    saveButton.type = "button";
    saveButton.textContent = "Save";
    saveButton.className = "primary-button";

    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";

    saveButton.addEventListener("click", () => {
        const subject = subjectField.value.trim();
        const text = textField.value.trim();

        if (subject === "" || text === "") {
            showMessage("The subject and note cannot be empty.");
            return;
        }

        notes[index].subject = subject;
        notes[index].text = text;
        notes[index].updatedAt = new Date().toISOString();
        editingNoteIndex = null;

        saveNotes();
        renderNotes();
        showMessage("Note updated.");
    });

    cancelButton.addEventListener("click", () => {
        editingNoteIndex = null;
        renderNotes();
    });

    noteCard.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            editingNoteIndex = null;
            renderNotes();
        }
    });

    buttons.append(saveButton, cancelButton);
    noteCard.append(subjectField, textField, buttons);

    return noteCard;
}

function buildNoteCard(note, index) {
    if (editingNoteIndex === index) {
        return buildNoteEditor(note, index);
    }

    const noteCard = document.createElement("article");
    const header = document.createElement("div");
    const subjectHeading = document.createElement("h3");
    const noteText = document.createElement("p");
    const noteDate = document.createElement("small");
    const actions = document.createElement("div");
    const pinButton = document.createElement("button");
    const editButton = document.createElement("button");
    const deleteButton = document.createElement("button");

    noteCard.className = "note-card";
    header.className = "note-header";
    actions.className = "note-actions";

    subjectHeading.textContent = note.subject || "Study note";
    noteText.textContent = note.text || "";
    header.appendChild(subjectHeading);

    if (note.pinned) {
        const badge = document.createElement("span");

        badge.className = "pin-badge";
        badge.textContent = "Pinned";
        header.appendChild(badge);
        noteCard.classList.add("pinned");
    }

    if (note.createdAt && formatSavedDate(note.createdAt)) {
        noteDate.textContent = `Saved ${formatSavedDate(note.createdAt)}`;

        if (note.updatedAt && formatSavedDate(note.updatedAt)) {
            noteDate.textContent +=
                ` · Edited ${formatSavedDate(note.updatedAt)}`;
        }
    }

    pinButton.type = "button";
    pinButton.textContent = note.pinned ? "Unpin" : "Pin";
    pinButton.setAttribute("aria-pressed", String(Boolean(note.pinned)));

    pinButton.addEventListener("click", () => {
        if (note.pinned) {
            delete notes[index].pinned;
        } else {
            notes[index].pinned = true;
        }

        saveNotes();
        renderNotes();
        showMessage(notes[index].pinned ? "Note pinned." : "Note unpinned.");
    });

    editButton.type = "button";
    editButton.textContent = "Edit";

    editButton.addEventListener("click", () => {
        editingNoteIndex = index;
        renderNotes();

        const field = notesList.querySelector(".note-card input");

        if (field) {
            field.focus();
        }
    });

    deleteButton.type = "button";
    deleteButton.textContent = "Delete";
    deleteButton.className = "delete-button";

    deleteButton.addEventListener("click", () => {
        editingNoteIndex = null;
        removeWithUndo(
            () => notes,
            [index],
            "Note deleted.",
            saveNotes,
            renderNotes
        );
    });

    actions.append(pinButton, editButton, deleteButton);
    noteCard.append(header, noteText, noteDate, actions);

    return noteCard;
}

function renderNotes() {
    if (!notesList) {
        return;
    }

    updateSubjectFilter();
    notesList.replaceChildren();

    const indexes = visibleNoteIndexes();

    indexes.forEach((index) => {
        notesList.appendChild(buildNoteCard(notes[index], index));
    });

    if (notesCount) {
        notesCount.textContent =
            notes.length === 0
                ? ""
                : indexes.length === notes.length
                    ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}`
                    : `Showing ${indexes.length} of ${notes.length} notes`;
    }

    if (notesList.children.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent =
            notes.length === 0
                ? "No notes yet. Write your first one above."
                : "No notes match your search.";
        notesList.appendChild(empty);
    }
}

if (notesForm && subjectInput && noteInput) {
    notesForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const subject = subjectInput.value.trim();
        const text = noteInput.value.trim();

        if (subject === "" || text === "") {
            return;
        }

        notes.push({
            subject,
            text,
            createdAt: new Date().toISOString()
        });

        editingNoteIndex = null;
        saveNotes();
        renderNotes();
        showMessage("Note saved.");

        subjectInput.value = "";
        noteInput.value = "";
        subjectInput.focus();
    });
}

// ---------- Backup and restore ----------

const downloadBackupButton = getElement("download-backup");
const restoreBackupInput = getElement("restore-backup");
const undoRestoreButton = getElement("undo-restore");

function buildBackup() {
    return {
        app: "StudyFlow",
        version: 2,
        exportedAt: new Date().toISOString(),
        tasks,
        skills,
        notes,
        sessions: completedSessions,
        sessionLog,
        taskLog,
        focusMinutes,
        dailyGoal,
        timerMinutes: focusDuration / 60
    };
}

function downloadBackup() {
    const blob = new Blob(
        [JSON.stringify(buildBackup(), null, 2)],
        { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `studyflow-backup-${localDateKey()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    showMessage("Backup downloaded.");
}

// Keeps only items that have the fields the app needs
function cleanTask(task) {
    if (!task || typeof task.text !== "string") {
        return null;
    }

    const clean = {
        text: task.text,
        priority:
            PRIORITY_ORDER[task.priority] === undefined ? "Normal" : task.priority,
        dueDate: isDateKey(task.dueDate) ? task.dueDate : "",
        completed: task.completed === true
    };

    if (clean.completed && isDateKey(task.completedDate)) {
        clean.completedDate = task.completedDate;
    }

    return clean;
}

function applyBackup(data) {
    tasks = data.tasks.map(cleanTask).filter(Boolean);

    skills = data.skills
        .filter((skill) => skill && typeof skill.name === "string")
        .map((skill) => ({
            name: skill.name,
            progress: Math.min(100, Math.max(0, Number(skill.progress) || 0))
        }));

    notes = data.notes
        .filter(
            (note) =>
                note &&
                typeof note.subject === "string" &&
                typeof note.text === "string"
        )
        .map((note) => {
            const clean = { subject: note.subject, text: note.text };

            if (typeof note.createdAt === "string") {
                clean.createdAt = note.createdAt;
            }

            if (typeof note.updatedAt === "string") {
                clean.updatedAt = note.updatedAt;
            }

            if (note.pinned === true) {
                clean.pinned = true;
            }

            return clean;
        });

    completedSessions =
        Number.isFinite(data.sessions) && data.sessions >= 0
            ? Math.floor(data.sessions)
            : 0;

    sessionLog = Array.isArray(data.sessionLog)
        ? data.sessionLog.filter(isDateKey)
        : [];

    // Older backups have no task history, so rebuild it from the tasks
    taskLog = Array.isArray(data.taskLog)
        ? data.taskLog.filter(isDateKey)
        : tasks
            .filter((task) => task.completed && task.completedDate)
            .map((task) => task.completedDate);

    focusMinutes =
        Number.isFinite(data.focusMinutes) && data.focusMinutes >= 0
            ? data.focusMinutes
            : 0;

    if (
        Number.isInteger(data.dailyGoal) &&
        data.dailyGoal >= 1 &&
        data.dailyGoal <= 20
    ) {
        dailyGoal = data.dailyGoal;
        storageSet(GOAL_KEY, String(dailyGoal));
    }

    saveTasks();
    saveTaskLog();
    saveSkills();
    saveNotes();
    storageSet("studyflow-sessions", String(completedSessions));
    storageSet(FOCUS_KEY, String(focusMinutes));
    saveArray("studyflow-session-log", sessionLog);

    editingNoteIndex = null;
    editingTaskIndex = null;
    renderTasks();
    renderSkills();
    renderNotes();
    updateSessionCount();
}

function looksLikeBackup(data) {
    return Boolean(
        data &&
        data.app === "StudyFlow" &&
        Array.isArray(data.tasks) &&
        Array.isArray(data.skills) &&
        Array.isArray(data.notes)
    );
}

function updateUndoRestoreButton() {
    if (undoRestoreButton) {
        undoRestoreButton.hidden = storageGet(SNAPSHOT_KEY) === null;
    }
}

async function restoreBackup(file) {
    try {
        const data = JSON.parse(await file.text());

        if (!looksLikeBackup(data)) {
            showMessage("That file is not a StudyFlow backup.");
            return;
        }

        // Restoring replaces current data, so ask first
        const confirmed = confirm(
            "Restoring will replace your current tasks, skills and notes. Continue?"
        );

        if (!confirmed) {
            return;
        }

        // Keep a copy of what is being replaced, so the restore can be undone
        storageSet(SNAPSHOT_KEY, JSON.stringify(buildBackup()));

        applyBackup(data);
        updateUndoRestoreButton();

        showMessage("Backup restored.");
    } catch (error) {
        showMessage("Could not read that file.");
    }
}

function undoRestore() {
    try {
        const data = JSON.parse(storageGet(SNAPSHOT_KEY));

        if (!looksLikeBackup(data)) {
            showMessage("There is nothing to undo.");
            return;
        }

        applyBackup(data);
        storageRemove(SNAPSHOT_KEY);
        updateUndoRestoreButton();
        showMessage("Your data from before the restore is back.");
    } catch (error) {
        showMessage("Could not undo the restore.");
    }
}

if (downloadBackupButton) {
    downloadBackupButton.addEventListener("click", downloadBackup);
}

if (undoRestoreButton) {
    undoRestoreButton.addEventListener("click", undoRestore);
}

if (restoreBackupInput) {
    restoreBackupInput.addEventListener("change", () => {
        const file = restoreBackupInput.files[0];

        if (file) {
            restoreBackup(file);
        }

        // Lets the same file be chosen again later
        restoreBackupInput.value = "";
    });
}

// ---------- Daily progress ----------

const dailyGoalInput = getElement("daily-goal-input");

function updateDailyProgress() {
    const dailyCompletedElement = getElement("daily-completed");
    const dailyGoalElement = getElement("daily-goal");
    const progressBar = getElement("daily-progress-bar");
    const progressMessage = getElement("daily-progress-message");

    const doneToday = completedToday();

    if (dailyCompletedElement) {
        dailyCompletedElement.textContent = String(doneToday);
    }

    if (dailyGoalElement) {
        dailyGoalElement.textContent = String(dailyGoal);
    }

    if (dailyGoalInput && document.activeElement !== dailyGoalInput) {
        dailyGoalInput.value = String(dailyGoal);
    }

    if (progressBar) {
        const percentage = Math.min(
            100,
            Math.round((doneToday / dailyGoal) * 100)
        );

        progressBar.style.width = `${percentage}%`;
        progressBar.setAttribute("aria-valuenow", String(percentage));
    }

    if (progressMessage) {
        if (doneToday === 0) {
            progressMessage.textContent = "Let's get started!";
        } else if (doneToday >= dailyGoal) {
            progressMessage.textContent =
                "Daily goal reached. Great work!";
        } else {
            const left = dailyGoal - doneToday;

            progressMessage.textContent =
                `${left} more ${left === 1 ? "task" : "tasks"} to reach your daily goal.`;
        }
    }
}

if (dailyGoalInput) {
    dailyGoalInput.addEventListener("input", () => {
        const value = Number(dailyGoalInput.value);

        if (Number.isInteger(value) && value >= 1 && value <= 20) {
            dailyGoal = value;
            storageSet(GOAL_KEY, String(value));
            updateDailyProgress();
        }
    });

    // Put the saved goal back if the box was left empty or invalid
    dailyGoalInput.addEventListener("blur", () => {
        dailyGoalInput.value = String(dailyGoal);
    });
}

// ---------- Weekly statistics ----------

let chartHasAnimated = false;

// The last 7 days, oldest first, ending with today
function lastSevenDays() {
    const days = [];

    for (let offset = 6; offset >= 0; offset -= 1) {
        const date = new Date();
        date.setDate(date.getDate() - offset);
        days.push(date);
    }

    return days;
}

function renderWeeklyStats() {
    const chart = getElement("weekly-chart");
    const weekTasksElement = getElement("week-tasks");
    const weekSessionsElement = getElement("week-sessions");

    if (!chart) {
        return;
    }

    const todayKey = localDateKey();

    const days = lastSevenDays().map((date) => {
        const key = localDateKey(date);

        return {
            key,
            label: date.toLocaleDateString(undefined, { weekday: "short" }),
            tasks: taskLog.filter((day) => day === key).length,
            sessions: sessionLog.filter((day) => day === key).length
        };
    });

    const tallest = Math.max(
        1,
        ...days.map((day) => Math.max(day.tasks, day.sessions))
    );

    chart.replaceChildren();

    // Bars grow in once, on the first draw only
    if (!chartHasAnimated) {
        chartHasAnimated = true;
        chart.classList.add("animate");
        setTimeout(() => chart.classList.remove("animate"), 900);
    }

    days.forEach((day) => {
        const column = document.createElement("div");
        const bars = document.createElement("div");
        const taskBar = document.createElement("div");
        const sessionBar = document.createElement("div");
        const label = document.createElement("span");

        column.className = "week-day";
        column.setAttribute("role", "img");
        column.setAttribute(
            "aria-label",
            `${day.label}: ${day.tasks} tasks completed, ${day.sessions} focus sessions`
        );
        column.title =
            `${day.label}: ${day.tasks} tasks, ${day.sessions} sessions`;

        if (day.key === todayKey) {
            column.classList.add("today");
        }

        bars.className = "week-bars";

        taskBar.className = "week-bar tasks";
        taskBar.style.height = `${(day.tasks / tallest) * 100}%`;
        taskBar.dataset.count = day.tasks > 0 ? String(day.tasks) : "";

        sessionBar.className = "week-bar sessions";
        sessionBar.style.height = `${(day.sessions / tallest) * 100}%`;
        sessionBar.dataset.count = day.sessions > 0 ? String(day.sessions) : "";

        label.className = "week-label";
        label.textContent = day.label;

        bars.append(taskBar, sessionBar);
        column.append(bars, label);
        chart.appendChild(column);
    });

    if (weekTasksElement) {
        weekTasksElement.textContent = String(
            days.reduce((sum, day) => sum + day.tasks, 0)
        );
    }

    if (weekSessionsElement) {
        weekSessionsElement.textContent = String(
            days.reduce((sum, day) => sum + day.sessions, 0)
        );
    }
}

// ---------- Dashboard statistics ----------

// Days in a row with a finished task or focus session.
// Today does not break the streak until the day is over.
function currentStreak() {
    const activeDays = new Set([...taskLog, ...sessionLog]);
    const day = new Date();
    let streak = 0;

    if (!activeDays.has(localDateKey(day))) {
        day.setDate(day.getDate() - 1);
    }

    while (activeDays.has(localDateKey(day))) {
        streak += 1;
        day.setDate(day.getDate() - 1);
    }

    return streak;
}

function updateOverdueAlert() {
    const alert = getElement("overdue-alert");

    if (!alert) {
        return;
    }

    const overdue = tasks.filter(
        (task) =>
            !task.completed &&
            isDateKey(task.dueDate) &&
            daysFromToday(task.dueDate) < 0
    ).length;

    alert.hidden = overdue === 0;
    alert.textContent =
        `${overdue} overdue ${overdue === 1 ? "task" : "tasks"}. View tasks`;
}

function updateDashboardStats() {
    const totalTasksElement = getElement("total-tasks");
    const completedTasksElement = getElement("completed-tasks");
    const totalSkillsElement = getElement("total-skills");
    const totalSessionsElement = getElement("total-sessions");
    const streakElement = getElement("total-streak");
    const focusElement = getElement("total-focus");

    const completedTaskCount = tasks.filter(
        (task) => task.completed
    ).length;

    if (totalTasksElement) {
        totalTasksElement.textContent = String(tasks.length);
    }

    if (completedTasksElement) {
        completedTasksElement.textContent = String(completedTaskCount);
    }

    if (totalSkillsElement) {
        totalSkillsElement.textContent = String(skills.length);
    }

    if (totalSessionsElement) {
        totalSessionsElement.textContent = String(completedSessions);
    }

    if (streakElement) {
        streakElement.textContent = String(currentStreak());
    }

    if (focusElement) {
        focusElement.textContent = formatMinutes(focusMinutes);
    }

    updateOverdueAlert();
    updateSkillSummary();
    updateDailyProgress();
    renderWeeklyStats();
}

// ---------- Header and greeting ----------

function setGreeting() {
    const title = getElement("welcome-title");
    const date = getElement("today-date");
    const hour = new Date().getHours();
    const part = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";

    if (title) {
        title.textContent = `Good ${part}! 👋`;
    }

    if (date) {
        date.textContent = new Date().toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long"
        });
    }
}

// ---------- Initial page setup ----------

setGreeting();
renderTasks();
renderSkills();
renderNotes();
loadTimerState();
displayTime();
updateSessionCount();
updateDashboardStats();
updateUndoRestoreButton();

// Resume a timer that was running before the page was refreshed
if (timerEndTime !== null) {
    if (timeLeft > 0) {
        timerInterval = setInterval(tick, 1000);
    } else {
        finishTimer();
    }
}

// If StudyFlow is open in two tabs, pick up changes made in the other one
// instead of overwriting them with out-of-date data.
window.addEventListener("storage", (event) => {
    if (event.key !== null && !event.key.startsWith("studyflow-")) {
        return;
    }

    if (event.key === TIMER_KEY || event.key === LENGTH_KEY) {
        return;
    }

    tasks = readObjects("studyflow-tasks");
    taskLog = readTaskLog();
    skills = readObjects("studyflow-skills");
    notes = readObjects("studyflow-notes");
    sessionLog = readArray("studyflow-session-log").filter(isDateKey);
    completedSessions = readNumber("studyflow-sessions");
    focusMinutes = readNumber(FOCUS_KEY);
    dailyGoal = readDailyGoal();

    editingTaskIndex = null;
    editingNoteIndex = null;
    renderTasks();
    renderSkills();
    renderNotes();
    updateSessionCount();
    updateUndoRestoreButton();
});

// ---------- Active nav link ----------

const navLinks = document.querySelectorAll("nav a");
const pageSections = document.querySelectorAll("main section");

function setActiveLink(id) {
    navLinks.forEach((link) => {
        const isActive = link.getAttribute("href") === `#${id}`;

        link.classList.toggle("active", isActive);

        if (isActive) {
            link.setAttribute("aria-current", "location");
            // Keep the active tab visible when the menu scrolls sideways on phones
            if (link.scrollIntoView && link.parentElement.scrollWidth > link.parentElement.clientWidth) {
                link.parentElement.scrollTo({
                    left: link.offsetLeft - 16,
                    behavior: "smooth"
                });
            }
        } else {
            link.removeAttribute("aria-current");
        }
    });
}

if ("IntersectionObserver" in window && pageSections.length > 0) {
    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    setActiveLink(entry.target.id);
                }
            });
        },
        { rootMargin: "-35% 0px -55% 0px" }
    );

    pageSections.forEach((section) => observer.observe(section));
}

navLinks.forEach((link) => {
    link.addEventListener("click", () => {
        setActiveLink(link.getAttribute("href").slice(1));
    });
});