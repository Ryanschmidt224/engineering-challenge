import {
  departmentNames,
  departmentKey,
  inDepartment,
} from "./manufacturing/departments.js";
import { workHeading, workTabs } from "./work-tabs.js";
import { changeShortcuts, showChangeTasks } from "./tasks-changes.js";
import { taskFilter } from "./task-routing.js";
import { node } from "./workshop-ui.js";
import { beginActivity } from "./activity-feedback.js";
import { initSiteHeader } from "./site-header.js";
import {
  applyFeatureVisibility,
  featureVisibility,
} from "./feature-visibility.js";
import {
  getTasks,
  isOrder,
  advanceTask,
  isNewTask,
  markTasksRead,
} from "./task-client.js";
import { purchaseForm, qtyField } from "./purchase-dialog.js";
import {
  componentFields,
  assemblyFields,
} from "./manufacturing/assembly-fields.js";
import { teamHeader, signIn } from "./tasks-account.js";
import {
  partName,
  projectName,
  purchasingNotice,
  taskList,
} from "./tasks-list.js";

const { button } = window.BSUI;
const main = document.querySelector("main");
const byId = (id) => document.getElementById(id);
const buckets = {
  ready: "Ready",
  upcoming: "Waiting",
  completed: "Completed",
};
const denied = (error) => error.status === 401 || error.status === 403;

// Keep the original queue for notification history. Hidden orders must not
// appear in searches, filter choices, counts or the displayed task rows.
function visibleTasks(data) {
  applyFeatureVisibility(data.visibility);
  const tasks = data.tasks.concat(
    (data.releaseChecks || []).map((check) => ({
      ...check,
      source: "release-check",
      opId: check.stockId,
      assigneeId: data.personId,
      assignee: data.displayName,
      title: check.reason || "Check manufacturing release",
      projectName: "Work Orders",
      projectId: "replenishment",
      bucket: "ready",
      label: "Needs attention",
    })),
  );
  if (featureVisibility().purchasing) return tasks;
  return tasks
    .filter((task) => !isOrder(task))
    .map((task) =>
      task.batchId ? { ...task, orderNumber: "", paperwork: "" } : task,
    );
}

const administrative = (task) =>
  isOrder(task) ||
  task.source === "development-test" ||
  task.source === "release-check";
const taskBucket = (task) =>
  task.bucket === "ready" && task.blocked && !administrative(task)
    ? "upcoming"
    : task.bucket;
function emptyHint(admin, engineering) {
  if (engineering)
    return featureVisibility().purchasing
      ? "Purchase orders and development tests assigned to you will appear here."
      : "Development tests assigned to you will appear here.";
  if (!admin) return "Assigned manufacturing steps will appear here.";
  return "Open a part to create a work order.";
}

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

function issueComponents(task, save) {
  const body = node("div", "", "purchase-receipt");
  body.append(
    node("strong", partName(task)),
    node(
      "p",
      "Record the labels on the components you picked. This removes the reserved quantities from stock.",
    ),
  );
  const fields = task.materials
    .filter((line) => line.reserved > 0)
    .map((line) => {
      body.append(
        node(
          "strong",
          [
            line.partNumber,
            line.name,
            line.revision &&
              (line.released ? "Rev " : "Draft ") + line.revision,
            line.reserved + " " + line.unit,
            line.location,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
      return componentFields(body, line);
    });
  return purchaseForm({
    title: "Issue components · " + task.workOrderNumber,
    submitLabel: "Issue components",
    content: body,
    collect: () => ({ inputs: fields.map((read) => read()) }),
    save,
  });
}

function completeProduction(task, save) {
  const body = node("div", "", "purchase-receipt");
  body.append(
    node("strong", partName(task) + " · " + task.title),
    node(
      "p",
      "This closes " +
        task.workOrderNumber +
        (task.tracksStock
          ? " and adds the good quantity to stock. Planned quantity is "
          : featureVisibility().inventory
            ? " and records the good quantity without updating stock. Planned quantity is "
            : " and records the good quantity. Planned quantity is ") +
        task.quantity +
        ".",
    ),
  );
  const good = qtyField(
    body,
    "Good quantity",
    task.orderQuantity,
    task.orderQuantity,
  );
  good.required = true;
  if (task.unit.toLowerCase() === "pcs") good.step = "1";
  const trace =
    task.assembly &&
    assemblyFields(body, () => task.serialComponents || [], task.orderQuantity);
  return purchaseForm({
    title: "Complete " + task.workOrderNumber + "?",
    submitLabel: "Complete",
    content: body,
    collect: () => ({
      good: good.valueAsNumber,
      ...(trace && { trace: trace() }),
    }),
    save,
  });
}

function outcome(task, undo, next, receipt) {
  if (task.action === "issue")
    return "Material use recorded · " + task.partNumber;
  if (task.action === "claim")
    return "Assigned to you · " + task.title + " · " + partName(task);
  if (task.action === "assign")
    return "Assignment saved · " + task.title + " · " + partName(task);
  if (task.action === "draftBatches")
    return (
      "Draft PO created for " +
      task.vendor +
      ". Review the order before placing it."
    );
  if (task.batchId)
    return [
      "Updated",
      task.title,
      partName(task),
      task.lot && "Lot " + task.lot,
      next && "Next · " + next,
    ]
      .filter(Boolean)
      .join(" · ");
  if (isOrder(task)) {
    return (
      (task.action === "place" ? "Marked ordered" : "Receipt recorded") +
      " · " +
      partName(task)
    );
  }
  const summary = undo
    ? "Update reversed"
    : { order: "Ordered", receive: "Received", complete: "Completed" }[
        task.action
      ];
  const subject = [summary, task.title, task.partNumber]
    .filter(Boolean)
    .join(" · ");
  if (task.workOrderId && task.action === "complete") {
    if (receipt)
      return (
        subject +
        " · " +
        receipt.good +
        " " +
        task.unit +
        (task.tracksStock ? " added to stock" : " good recorded")
      );
    return subject + " · Next · " + (next || task.next);
  }
  if (undo) return subject;
  if (task.action === "order")
    return subject + " — Mark received when the delivery arrives.";
  if (task.action === "receive")
    return subject + " — Complete the step when ready.";
  return next ? subject + " — Next · " + next : subject + " — Final step";
}

function showBoard(initial) {
  main.replaceChildren(byId("task-board").content.cloneNode(true));
  main.querySelector("h1").textContent = workHeading();
  if (new URLSearchParams(location.search).get("view") === "tasks")
    byId("person").placeholder = "Everyone";
  const person = taskFilter(byId("person"), changePerson),
    department = taskFilter(byId("department"), render),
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
  const area = node("div");
  results.before(area);
  const queue = import("./prototype-queue.js").then((m) =>
    m.prototypeQueue(area),
  );
  let lastPrototypeRead;
  const prototypes = (opts) => {
    const refresh = lastPrototypeRead !== data;
    lastPrototypeRead = data;
    return queue
      .then((render) => render(opts, refresh))
      .catch(() => (area.textContent = "Prototype orders unavailable"));
  };
  const url = new URL(location.href);
  const defaultPlaceholder = search.placeholder;
  let partId = url.searchParams.get("partId") || "",
    itemId = partId ? "" : url.searchParams.get("item") || "";
  const orderId =
    url.searchParams.get("workOrder") || url.searchParams.get("workOrderId");
  const operation = url.searchParams.get("operation");
  const view = url.searchParams.get("view");
  if (view === "tasks") {
    main.querySelector("h1").textContent = "Tasks";
  }
  const allTasks = visibleTasks(initial);
  const engineering =
    !featureVisibility().production ||
    view === "admin" ||
    url.searchParams.get("project") === "purchasing" ||
    (!view &&
      !orderId &&
      !itemId &&
      !partId &&
      allTasks.length > 0 &&
      allTasks.every(administrative));
  const other =
    initial.admin &&
    !engineering &&
    !orderId &&
    url.searchParams.get("other") === "1";
  const inPath = (task) =>
    (view === "tasks" && !other && !orderId && !itemId && !partId) ||
    (administrative(task) === engineering && (!other || !task.workOrderId));
  const filter = byId("task-filter"),
    filterPanel = byId("task-filters");
  const expanded = new Set();
  let data = initial,
    tasks = allTasks.filter(inPath),
    bucket = "ready",
    refreshing = false,
    saving = false,
    stale = false;
  let generation = 0,
    feedbackTimer;
  const links =
    data.admin && engineering && featureVisibility().team
      ? changeShortcuts("admin")
      : workTabs(engineering ? "admin" : "tasks", data.admin);
  if (!featureVisibility().team) {
    byId("person").parentElement.remove();
    byId("department").parentElement.remove();
    url.searchParams.delete("person");
  }
  const personId = () => person.selectedId;
  main.querySelector(".tasks-heading").after(links.nav);
  if (other) links.nav.after(node("h2", "Other shop work"));
  if (data.admin) {
    links.refresh?.(personId);
    initSiteHeader();
  } else {
    byId("person").parentElement.remove();
    teamHeader(data.displayName || "Team member");
  }
  function displayFilters(open) {
    filterPanel.hidden = !open;
    filter.setAttribute("aria-expanded", String(open));
  }
  filter.onclick = () => displayFilters(filterPanel.hidden);
  filterPanel.onkeydown = (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      displayFilters(false);
      filter.focus();
    }
  };

  function setFilters(projectId, personId) {
    const { purchasing } = featureVisibility();
    links.nav.hidden =
      !data.admin && !visibleTasks(data).some((t) => !inPath(t));
    search.placeholder =
      purchasing && engineering
        ? defaultPlaceholder
        : purchasing
          ? "Part, operation or vendor"
          : "Part or operation";
    if (!purchasing && projectId === "purchasing") {
      projectId = "";
      writeScope(projectId);
    }
    if (data.admin && featureVisibility().team) {
      const names = data.people.map((p) => [
        p.id,
        p.name + (p.archived ? " (archived)" : ""),
      ]);
      person.set([["unassigned", "Unassigned"], ...names], personId);
    }
    department.set([
      ["-", "No department"],
      ...departmentNames(data.people, tasks).map((name) => [
        "d:" + departmentKey(name),
        name,
      ]),
    ]);
    const projects = new Map(
      tasks.map((task) => [taskProject(task), projectName(task)]),
    );
    const options = Array.from(projects, ([id, name]) => new Option(name, id));
    options.sort((a, b) => a.text.localeCompare(b.text));
    const all = tasks.some(isOrder)
      ? "All projects and orders"
      : "All projects";
    project.replaceChildren(new Option(all, ""), ...options);
    if (projectId && !projects.has(projectId))
      project.add(new Option("Selected project", projectId));
    project.value = projectId;
    scope.replaceChildren();
    // The server replaces a linked operation with its ordering task until
    // delivery. Give its owner a way back even when the queue is empty.
    if (!engineering && !purchasing && data.waitingOnPurchasing)
      scope.append(
        node("span", "Linked work is waiting on purchasing."),
        purchasingNotice(data.admin),
      );
    if (partId || itemId) {
      const part = tasks.find((t) => matchesProject(t) && matchesItem(t));
      const orders = projectId === "purchasing";
      scope.append(
        node(
          "strong",
          part
            ? part.partNumber || "Selected part"
            : orders
              ? "Selected order"
              : "Selected part",
        ),
        button(
          orders ? "Show all orders" : "Show all parts",
          () => changeScope(project.value),
          {
            small: true,
          },
        ),
      );
    }
  }

  function writeScope(projectId) {
    partId = "";
    itemId = "";
    if (projectId) url.searchParams.set("project", projectId);
    else url.searchParams.delete("project");
    url.searchParams.delete("item");
    url.searchParams.delete("partId");
    history.replaceState(null, "", url);
  }

  function changePerson() {
    const selected = personId() || "all";
    if (url.searchParams.get("person") !== selected) {
      url.searchParams.set("person", selected);
      history.replaceState(null, "", url);
    }
    render();
  }

  function changeScope(projectId) {
    writeScope(projectId);
    setFilters(projectId);
    render();
  }

  function taskProject(task) {
    return task.fromParts ? "parts" : task.projectId;
  }
  function matchesProject(task) {
    return !project.value || project.value === taskProject(task);
  }
  function matchesItem(task) {
    return partId ? task.partId === partId : !itemId || task.itemId === itemId;
  }

  function matches(task, text) {
    if (!matchesProject(task) || !matchesItem(task)) return false;
    if (data.admin && !person.matches(task.assigneeId || "unassigned")) {
      // The Operations view includes the same unclaimed department work as Open.
      if (
        !task.canClaim ||
        !inDepartment(
          data.people.find((p) => p.id === personId()),
          task.department,
        )
      )
        return false;
    }
    if (
      !department.matches(
        task.department ? "d:" + departmentKey(task.department) : "-",
      )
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
        task.department,
        task.label,
        task.reference,
        task.orderNumber,
        task.workOrderNumber,
        task.lot,
        task.location,
        task.destination,
        ...(task.lines || []).flatMap((line) => [line.sku, line.description]),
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
    if (links.render) links.render(personId());
    else links.setPerson(personId() || "all");
    const activeFilters = [
      department.active,
      project.value,
      search.value.trim(),
      itemId || partId,
    ].filter(Boolean).length;
    filter.textContent = activeFilters ? "Filter · " + activeFilters : "Filter";
    const mine = tasks.filter(
      (task) => task.assigneeId === data.personId && isNewTask(data, task),
    ).length;
    document.title =
      (mine ? "(" + mine + ") " : "") +
      (data.admin
        ? (engineering ? "Tasks" : "Operations") + " · " + workHeading()
        : "My tasks") +
      " — Building Schmidt";
    const query = search.value.trim().toLocaleLowerCase();
    const groups = { ready: [], upcoming: [], completed: [] };
    for (const task of tasks) {
      if (matches(task, query)) groups[taskBucket(task)].push(task);
    }
    clear.hidden = !(
      person.active ||
      department.active ||
      project.value ||
      partId ||
      itemId ||
      search.value
    );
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
    prototypes({
      decisions: true,
      person: data.admin ? personId() : data.personId,
      closed: bucket === "completed",
      query,
      hide:
        bucket === "upcoming" ||
        partId ||
        itemId ||
        project.value ||
        department.active,
      count: (n) => {
        if (n && !groups[bucket].length) results.replaceChildren();
        const tab = tabs.querySelector('[data-bucket="' + bucket + '"]');
        if (tab) tab.lastChild.textContent = String(groups[bucket].length + n);
        if (tab && n)
          tab.setAttribute(
            "aria-description",
            groups[bucket].length +
              n +
              " tasks including " +
              n +
              " development tasks",
          );
      },
    });
    const visible = groups[bucket];
    if (visible.length) {
      results.replaceChildren(
        taskList(data, visible, buckets[bucket], update, expanded, engineering),
      );
    } else {
      const empty = node("div", "", "tasks-empty");
      empty.append(
        node("strong", "No " + buckets[bucket].toLowerCase() + " tasks"),
      );
      if (!clear.hidden)
        empty.append(node("span", "Try changing your filters."));
      else if (bucket === "ready" && groups.upcoming.length) {
        empty.append(node("span", "See Waiting for blocked or upcoming work."));
      } else if (!tasks.length) {
        empty.append(node("span", emptyHint(data.admin, engineering)));
      }
      results.replaceChildren(empty);
    }
    setButtons();
  }

  function setButtons() {
    refresh.disabled = refreshing || saving;
    for (const control of results.querySelectorAll(
      "button:not(.setup-instructions button)",
    ))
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
    if (
      refreshing ||
      (!manual && (saving || results.querySelector(".tasks-assign")))
    )
      return;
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
        latest.personId !== data.personId ||
        latest.visibility?.team !== data.visibility?.team ||
        latest.visibility?.production !== data.visibility?.production
      )
        return resetSession();
      links.refresh?.(personId);
      stale = false;
      error.textContent = "";
      if (manual || JSON.stringify(data) !== JSON.stringify(latest)) {
        if (!latest.admin && data.displayName !== latest.displayName)
          teamHeader(latest.displayName || "Team member");
        data = latest;
        tasks = visibleTasks(data).filter(inPath);
        setFilters(project.value);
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
    const completing =
      task.workOrderId &&
      task.action === "complete" &&
      task.position === task.stepCount;
    const issuing = task.assembly && task.action === "issue";
    if (completing || issuing || (isOrder(task) && task.action === "receive")) {
      let previous, operationId;
      const dialog = completing
        ? completeProduction
        : issuing
          ? issueComponents
          : (await import("./purchase-receipt.js")).receiveOrder;
      const saved = await dialog(
        completing || issuing
          ? task
          : { number: task.partNumber, vendor: task.vendor, lines: task.lines },
        async (receipt) => {
          const current = tasks.find(
            (row) =>
              row.opId === task.opId && row.workOrderId === task.workOrderId,
          );
          if (
            saving ||
            stale ||
            !current ||
            current.revision !== task.revision ||
            current.action !== task.action
          ) {
            throw Error(
              completing || issuing
                ? "Cancel and refresh tasks to check the latest work order."
                : "Cancel and refresh tasks to check the latest order before receiving.",
            );
          }
          // A retry of the same quantities must never add stock twice.
          const signature = JSON.stringify(receipt);
          if (previous !== signature) {
            operationId = crypto.randomUUID();
            previous = signature;
          }
          const failure = await save(task, false, receipt, operationId);
          if (failure) throw Error(failure);
        },
      );
      if (saved) focusTask(task);
      return;
    }
    if (undo || isOrder(task)) {
      const ok = await window.BSConfirmation.open(
        undo
          ? {
              title: task.undoLabel + "?",
              message: confirmation(task),
              confirmLabel: task.undoLabel,
            }
          : {
              title: "Mark purchase order as ordered?",
              message:
                (task.unverified
                  ? "Some specifications have not been verified against the drawing. Check the print before placing the order. "
                  : "") +
                "Confirm you placed " +
                task.partNumber +
                " with " +
                task.vendor +
                (task.routeOrder
                  ? ". This updates linked manufacturing work without contacting the vendor."
                  : ". This records the order without contacting the vendor."),
              confirmLabel: task.actionLabel,
            },
      );
      if (
        !ok ||
        saving ||
        stale ||
        (isOrder(task) && !featureVisibility().purchasing)
      )
        return;
    }
    await save(task, undo);
  }

  async function save(task, undo, receipt, operationId) {
    clearTimeout(feedbackTimer);
    feedback.textContent = "";
    error.textContent = "";
    saving = true;
    generation++;
    refreshing = false;
    setButtons();
    const finish = receipt
      ? null
      : beginActivity(main, undo ? "Reopening step…" : "Updating task…");
    let failure = "";
    try {
      const result = await advanceTask(
        task,
        undo ? "undo" : task.action,
        receipt,
        operationId,
      );
      if (!undo) markTasksRead(data, [task]);
      announce(outcome(task, undo, result.next, receipt));
    } catch (cause) {
      if (denied(cause)) return resetSession();
      failure =
        cause.status && cause.status < 500
          ? cause.message
          : isOrder(task)
            ? "Update unconfirmed. Check the order before trying again."
            : "Update unconfirmed. Check the current step before trying again.";
    } finally {
      finish?.();
    }
    await reload(true);
    if (!failure && !stale && task.action === "draftBatches") {
      // A new draft belongs to Purchase orders, outside the originating project.
      search.value = "";
      location.assign(
        "/tasks.html?view=admin&project=purchasing" +
          (personId() ? "&person=" + encodeURIComponent(personId()) : ""),
      );
    }
    if (failure)
      error.textContent = [failure, error.textContent]
        .filter(Boolean)
        .join(" ");
    if (!receipt) focusTask(task);
    // A rapid double tap should never mark an order received or finish another task.
    await new Promise((resolve) => setTimeout(resolve, 450));
    saving = false;
    setButtons();
    return failure;
  }

  // Keep keyboard navigation at this list after the initiating button disappears.
  function focusTask(task) {
    if (document.activeElement !== document.body) return;
    const sameTask = Array.from(
      results.querySelectorAll("[data-task-id]"),
    ).find((row) => row.dataset.taskId === task.opId);
    const target = sameTask || tabs.querySelector('[aria-pressed="true"]');
    if (sameTask) sameTask.tabIndex = -1;
    target.focus({ preventScroll: true });
  }

  const projectId = partId ? "" : url.searchParams.get("project") || "";
  setFilters(
    projectId,
    url.searchParams.get("person") ||
      (orderId ||
      projectId ||
      partId ||
      itemId ||
      (view !== "tasks" && tasks.some((task) => task.department))
        ? ""
        : data.personId || ""),
  );
  if (orderId) {
    const candidates = tasks.filter(
      (t) => t.workOrderId === orderId && (!operation || t.opId === operation),
    );
    const target =
      candidates.find((t) => t.bucket === "ready") || candidates.at(-1);
    if (target && matches(target, "")) {
      expanded.add(target.opId);
      bucket = taskBucket(target);
    } else
      error.textContent =
        "This operation is unavailable for the selected person.";
  }
  search.oninput = render;
  project.onchange = () => changeScope(project.value);
  clear.onclick = () => {
    search.value = "";
    department.clear();
    person.clear();
    url.searchParams.delete("person");
    changeScope("");
    search.focus();
  };
  refresh.onclick = () => reload(true);
  render();
  if (orderId)
    results
      .querySelector(".tasks-summary[aria-expanded=true]")
      ?.scrollIntoView({ block: "center" });
  const poll = () => {
    if (!document.hidden) reload();
  };
  window.addEventListener("focus", poll);
  window.addEventListener("storage", (event) => {
    if (event.key === "buildingschmidt:website-settings-changed") poll();
  });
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
  applyFeatureVisibility(data.visibility);
  if (data.paused) {
    if (data.admin) initSiteHeader();
    else teamHeader("My Work");
    main.replaceChildren(
      node("h1", workHeading()),
      node("p", "My Work is turned off for this workspace."),
    );
    if (data.admin) {
      const settings = node("a", "Open Website settings");
      settings.href = "/website-settings.html#features";
      main.append(settings);
    }
    return;
  }
  const view = featureVisibility().team
    ? new URLSearchParams(location.search).get("view")
    : null;
  if (["inbox", "questions", "changes", "reviews"].includes(view)) {
    initSiteHeader();
    return showChangeTasks(main, view);
  }
  if (view === "responsibilities") {
    initSiteHeader();
    try {
      const { showResponsibilities } = await import("./responsibilities.js");
      await showResponsibilities(main);
    } catch (error) {
      if (denied(error)) return location.replace("/tasks.html");
      main.replaceChildren(
        node("h1", workHeading()),
        node("p", "Could not load responsibilities."),
        button("Try again", () => location.reload()),
      );
    }
  } else showBoard(data);
}

// Opening another invitation in this same tab may change only the fragment.
window.addEventListener("hashchange", () => {
  if (new URLSearchParams(location.hash.slice(1)).has("invite"))
    location.reload();
});

start();
