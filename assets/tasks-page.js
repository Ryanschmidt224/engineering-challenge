import { node } from "./workshop-ui.js";
import { beginActivity } from "./activity-feedback.js";
import { initSiteHeader } from "./site-header.js";
import {
  getTasks,
  advanceTask,
  isNewTask,
  markTasksRead,
} from "./task-client.js";
import { teamHeader, signIn } from "./tasks-account.js";
import { partName, projectName, taskList } from "./tasks-list.js";

const { button } = window.BSUI;
const main = document.querySelector("main");
const byId = (id) => document.getElementById(id);
const buckets = {
  ready: "Ready",
  upcoming: "Upcoming",
  completed: "Completed",
};
const denied = (error) => error.status === 401 || error.status === 403;

function confirmation(task) {
  const subject = task.title + " for " + partName(task);
  if (task.bucket === "completed")
    return (
      "Reopen " +
      subject +
      "?" +
      (task.next ? " The next step will wait for this one again." : "")
    );
  const status = task.label === "Ordered" ? "Ready to order" : "Ordered";
  return (
    subject +
    " will return to “" +
    status +
    ".” This only changes the record in My tasks."
  );
}

function outcome(task, undo, next) {
  const summary = undo
    ? "Update reversed"
    : { order: "Ordered", receive: "Received", complete: "Completed" }[
        task.action
      ];
  const subject = summary + " · " + task.title + " · " + partName(task);
  if (undo) return subject;
  if (task.action === "order")
    return subject + " — Mark received when the delivery arrives.";
  if (task.action === "receive")
    return subject + " — Complete the step when ready.";
  return next ? subject + " — Next · " + next : subject + " — Final step";
}

function showBoard(initial) {
  main.replaceChildren(byId("task-board").content.cloneNode(true));
  const person = byId("person"),
    project = byId("project"),
    search = byId("search");
  const error = byId("error"),
    feedback = byId("feedback"),
    scope = byId("item-scope");
  const refresh = byId("refresh"),
    clear = byId("clear"),
    unread = byId("unread");
  const results = byId("results"),
    tabs = byId("buckets");
  const url = new URL(location.href);
  let itemId = url.searchParams.get("item") || "";
  let data = initial,
    bucket = "ready",
    refreshing = false,
    saving = false,
    stale = false;
  let generation = 0,
    feedbackTimer;
  if (data.admin) initSiteHeader();
  else {
    person.parentElement.remove();
    teamHeader(data.displayName || "Team member");
  }

  function setFilters(projectId, personId) {
    if (data.admin) {
      const names = data.people.map(
        (p) => new Option(p.name + (p.archived ? " (archived)" : ""), p.id),
      );
      person.replaceChildren(
        new Option("Everyone", ""),
        new Option("Unassigned", "unassigned"),
        ...names,
      );
      person.value = personId;
      if (person.selectedIndex === -1) person.value = "";
    }
    const projects = new Map(
      data.tasks.map((task) => [task.projectId, projectName(task)]),
    );
    const options = Array.from(projects, ([id, name]) => new Option(name, id));
    options.sort((a, b) => a.text.localeCompare(b.text));
    project.replaceChildren(new Option("All projects", ""), ...options);
    if (projectId && !projects.has(projectId))
      project.add(new Option("Selected project", projectId));
    project.value = projectId;
    scope.replaceChildren();
    if (itemId) {
      const part = data.tasks.find(
        (t) => matchesProject(t) && t.itemId === itemId,
      );
      scope.append(
        node("strong", part ? partName(part) : "Selected part"),
        button("Show all parts", () => changeScope(project.value), {
          small: true,
        }),
      );
    }
  }

  function changeScope(projectId) {
    itemId = "";
    if (projectId) url.searchParams.set("project", projectId);
    else url.searchParams.delete("project");
    url.searchParams.delete("item");
    history.replaceState(null, "", url);
    setFilters(projectId, person.value);
    render();
  }

  function matchesProject(task) {
    return !project.value || project.value === task.projectId;
  }

  function matches(task, text) {
    if (!matchesProject(task) || (itemId && task.itemId !== itemId))
      return false;
    if (
      data.admin &&
      person.value &&
      person.value !== (task.assigneeId || "unassigned")
    )
      return false;
    return (
      !text ||
      [
        partName(task),
        projectName(task),
        task.vendor,
        task.title,
        task.assignee,
        task.label,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(text)
    );
  }

  for (const [key, label] of Object.entries(buckets)) {
    const tab = button(label, () => {
      bucket = key;
      render();
    });
    tab.dataset.bucket = key;
    const count = node("span");
    count.setAttribute("aria-hidden", "true");
    tab.append(count);
    tabs.append(tab);
  }

  function render() {
    const mine = data.tasks.filter(
      (task) => task.assigneeId === data.personId && isNewTask(data, task),
    ).length;
    document.title =
      (mine ? "(" + mine + ") " : "") + "My tasks — Building Schmidt";
    const query = search.value.trim().toLocaleLowerCase();
    const groups = { ready: [], upcoming: [], completed: [] };
    for (const task of data.tasks) {
      if (matches(task, query)) groups[task.bucket].push(task);
    }
    clear.hidden = !(person.value || project.value || itemId || search.value);
    const fresh = groups.ready.filter((task) => isNewTask(data, task));
    for (const tab of tabs.children) {
      const key = tab.dataset.bucket;
      const count = groups[key].length;
      tab.setAttribute("aria-pressed", String(bucket === key));
      tab.setAttribute(
        "aria-description",
        count + (count === 1 ? " task" : " tasks"),
      );
      tab.lastChild.textContent = String(count);
    }
    unread.replaceChildren();
    if (fresh.length) {
      const message =
        fresh.length +
        (fresh.length === 1 ? " new ready task" : " new ready tasks");
      if (bucket === "ready") {
        unread.append(
          node("strong", message),
          button(
            "Mark as read",
            () => {
              markTasksRead(data, fresh);
              render();
              tabs.firstChild.focus();
            },
            { small: true, variant: "quiet" },
          ),
        );
      } else {
        unread.append(
          button(message, () => tabs.firstChild.click(), { small: true }),
        );
      }
    }
    const visible = groups[bucket];
    if (visible.length) {
      results.replaceChildren(taskList(data, visible, buckets[bucket], update));
    } else {
      const empty = node("div", "", "tasks-empty");
      empty.append(
        node("strong", "No " + buckets[bucket].toLowerCase() + " tasks"),
      );
      if (!clear.hidden)
        empty.append(node("span", "Try changing your filters."));
      else if (bucket === "ready" && groups.upcoming.length) {
        empty.append(
          node("span", "See Upcoming for work waiting on another step."),
        );
      } else if (!data.tasks.length) {
        empty.append(
          node(
            "span",
            data.admin
              ? "Add manufacturing steps and assign them to people in Projects."
              : "Tasks will appear here when someone assigns you a manufacturing step.",
          ),
        );
      }
      results.replaceChildren(empty);
    }
    setButtons();
  }

  function setButtons() {
    refresh.disabled = refreshing || saving;
    for (const control of results.querySelectorAll("button"))
      control.disabled = saving || stale;
  }

  function announce(message) {
    clearTimeout(feedbackTimer);
    feedback.textContent = message;
    feedbackTimer = setTimeout(() => {
      feedback.textContent = "";
    }, 10000);
  }

  function resetSession() {
    main.replaceChildren();
    document.querySelector("[data-site-header]").replaceChildren();
    location.replace("/tasks.html");
  }

  // A background read that started before a write must never replace its result.
  async function reload(manual = false) {
    if (refreshing || (saving && !manual)) return;
    const current = ++generation;
    refreshing = true;
    refresh.disabled = true;
    const finish = manual ? beginActivity(main, "Refreshing tasks…") : null;
    try {
      const latest = await getTasks();
      if (current !== generation) return;
      if (
        latest.userId !== data.userId ||
        latest.admin !== data.admin ||
        latest.personId !== data.personId
      )
        return resetSession();
      stale = false;
      error.textContent = "";
      if (manual || JSON.stringify(data) !== JSON.stringify(latest)) {
        if (!latest.admin && data.displayName !== latest.displayName)
          teamHeader(latest.displayName || "Team member");
        data = latest;
        setFilters(project.value, person.value);
        render();
      }
    } catch (cause) {
      if (current !== generation) return;
      if (denied(cause)) return resetSession();
      stale = true;
      error.textContent =
        "Could not refresh tasks. Refresh before making another change.";
    } finally {
      finish?.();
      if (current === generation) {
        refreshing = false;
        setButtons();
      }
    }
  }

  async function update(task, undo = false) {
    if (saving || stale) return;
    if (undo) {
      const ok = await window.BSConfirmation.open({
        title: task.undoLabel + "?",
        message: confirmation(task),
        confirmLabel: task.undoLabel,
      });
      if (!ok || saving || stale) return;
    }
    clearTimeout(feedbackTimer);
    feedback.textContent = "";
    error.textContent = "";
    saving = true;
    generation++;
    refreshing = false;
    setButtons();
    const finish = beginActivity(
      main,
      undo ? "Reopening step…" : "Updating task…",
    );
    let failure = "";
    try {
      const result = undo
        ? await advanceTask(task, "undo")
        : await advanceTask(task);
      if (!undo) markTasksRead(data, [task]);
      announce(outcome(task, undo, result.next));
    } catch (cause) {
      if (denied(cause)) return resetSession();
      failure =
        cause.status && cause.status < 500
          ? cause.message
          : "Update unconfirmed. Check the current step before trying again.";
    } finally {
      finish();
    }
    await reload(true);
    if (failure)
      error.textContent = [failure, error.textContent]
        .filter(Boolean)
        .join(" ");
    // Keep keyboard navigation at this list after the initiating button disappears.
    if (document.activeElement === document.body) {
      const sameTask = Array.from(
        results.querySelectorAll("[data-task-id]"),
      ).find((row) => row.dataset.taskId === task.opId);
      const target = sameTask || tabs.querySelector('[aria-pressed="true"]');
      if (sameTask) sameTask.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
    // A rapid double tap should never mark an order received or finish another task.
    await new Promise((resolve) => setTimeout(resolve, 450));
    saving = false;
    setButtons();
  }

  const projectId = url.searchParams.get("project") || "";
  setFilters(projectId, projectId || itemId ? "" : data.personId || "");
  person.onchange = search.oninput = render;
  project.onchange = () => changeScope(project.value);
  clear.onclick = () => {
    search.value = person.value = "";
    changeScope("");
    search.focus();
  };
  refresh.onclick = () => reload(true);
  render();
  const poll = () => {
    if (!document.hidden) reload();
  };
  window.addEventListener("focus", poll);
  document.addEventListener("visibilitychange", poll);
  // A page restored from history could belong to a different account.
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) main.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  setInterval(poll, 30000);
}

async function start() {
  const invitation = new URLSearchParams(location.hash.slice(1));
  if (invitation.has("invite")) {
    history.replaceState(null, "", location.pathname);
    const token = invitation.get("invite");
    return signIn(
      token
        ? { token }
        : { notice: "This invitation is incomplete. Ask for a new link." },
    );
  }
  const finish = beginActivity(main, "Loading tasks…");
  let data;
  try {
    data = await getTasks();
  } catch (error) {
    if (denied(error))
      return signIn(
        error.status === 403
          ? {
              notice:
                "Task access is unavailable for this account. Sign in with an active account.",
            }
          : {},
      );
    teamHeader();
    main.replaceChildren(
      node("h1", "My tasks"),
      node("p", "Could not load your tasks."),
      button("Try again", () => location.reload()),
    );
    return;
  } finally {
    finish();
  }
  showBoard(data);
}

// Opening another invitation in this same tab may change only the fragment.
window.addEventListener("hashchange", () => {
  if (new URLSearchParams(location.hash.slice(1)).has("invite"))
    location.reload();
});

start();
