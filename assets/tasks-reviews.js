import {
  workHeading,
  headingPerson,
  inboxType,
  workPath,
} from "./work-tabs.js";
import { beginActivity } from "./activity-feedback.js";
import { departmentKey, departmentNames } from "./manufacturing/departments.js";
import { designLabel } from "./manufacturing/job-design.js";
import {
  operationReview,
  reviewStatus,
  reviewVersions,
} from "./operation-review.js";
import { manufacturingHref } from "./part-links.js";
import { releaseHref } from "./part-release-status.js";
import { revisionLetter } from "./project-presentation.js";
import { requestResult } from "./request-result.js";
import { changeShortcuts } from "./tasks-changes.js";
import { partName } from "./tasks-list.js";
import { node } from "./workshop-ui.js";

const { button, section } = window.BSUI;
const groups = {
  open: "Open",
  deferred: "Deferred",
  approved: "Approved",
  history: "Earlier revisions",
};
const dispositions = {
  pending: "Decision required",
  stop: "Stopped",
  rework: "Rework",
};
const join = (...values) => values.filter(Boolean).join(" · ");
const rev = (level) => "Rev " + revisionLetter(level);
const orderLabel = (job) =>
  join(job.number || "Batch " + job.lot, job.quantity + " " + job.unit);
const get = (path) =>
  requestResult("/api/project-engine/" + path, {
    credentials: "same-origin",
    cache: "no-store",
  });

// A project may still manufacture an earlier revision. Its review must stay
// actionable even after the original has moved on to another release.
function bucket(row) {
  if (!row.latest && !row.pinned && !row.orders.length) return "history";
  if (row.approvedAt) return "approved";
  if (row.status === "deferred" && !row.orders.length) return "deferred";
  return "open";
}

function dispositionList(jobs) {
  const list = node("section", "", "change-task-section review-holds");
  list.append(node("h2", "Work in production · " + jobs.length));
  for (const job of jobs) {
    const hold = job.revisionHold;
    const link = node("a", "", "change-task-row");
    link.href = manufacturingHref({
      ...job,
      ...(job.batch ? { batchId: job.id } : { workOrderId: job.id }),
    });
    link.append(
      node("strong", join(orderLabel(job), partName(job), designLabel(job))),
      node(
        "span",
        join("Released " + revisionLetter(hold.level), hold.whatChanged),
      ),
      node(
        "span",
        join(
          job.owner || "Unassigned",
          dispositions[hold.decision] || "Decision required",
          hold.note,
        ),
        "review-alert",
      ),
    );
    list.append(link);
  }
  return list;
}

function changesSinceApproval(row) {
  const changes = node("div", "", "review-changes");
  const last = row.lastApproval;
  changes.append(
    node(
      "strong",
      last
        ? "Changes since approval for " +
            rev(last.level) +
            " · " +
            reviewVersions(last)
        : "Changes since first release",
    ),
  );
  for (const change of row.history) {
    if (change.level > row.level) break;
    if (change.level <= (last?.level || 0)) continue;
    const line = node("div");
    line.append(
      node("strong", rev(change.level)),
      node("span", change.whatChanged),
      node("span", change.whyChanged, "muted"),
    );
    // Flags on this release are displayed beside the decision form.
    if (change.level !== row.level)
      for (const flag of change.flags)
        if (!flag.opId || flag.opId === row.opId)
          line.append(
            node("span", join("Engineering flag", flag.note), "review-alert"),
          );
    changes.append(line);
  }
  return changes;
}

// Load drawings, files and setup only for the operation being reviewed. An
// older queue entry cannot approve a later edit it has never displayed.
async function showDetail(body, row, onSaved) {
  const link = node("a", "Open released " + rev(row.level));
  link.href =
    releaseHref(row, row.releaseId) +
    "&opId=" +
    encodeURIComponent(row.opId) +
    "#operation-reviews";
  const pending = node("span", "Loading instructions…", "muted");
  body.replaceChildren(link);
  if (row.orders.length > 1)
    body.append(node("span", row.orders.map(orderLabel).join(", ")));
  body.append(changesSinceApproval(row), pending);
  try {
    const release = await get(
      "projects/" +
        row.projectId +
        "/items/" +
        row.itemId +
        "/releases/" +
        row.releaseId,
    );
    const op = release.operations.find((entry) => entry.id === row.opId);
    if (
      !op ||
      release.releaseId !== row.releaseId ||
      release.partId !== row.partId ||
      (release.revision && release.revision !== row.revision) ||
      op.status !== row.status ||
      op.reviewerId !== row.ownerId ||
      op.instructionLevel !== row.instructionLevel
    ) {
      pending.textContent =
        "This review has changed. Refresh the list to continue.";
      return;
    }
    pending.replaceWith(
      operationReview(
        { ...release, revision: row.revision },
        { ...op, orders: row.orders },
        onSaved,
      ),
    );
  } catch (error) {
    pending.replaceWith(
      node("span", "Could not load this review.", "tasks-error"),
      button("Try again", () => showDetail(body, row, onSaved)),
    );
  }
}

function reviewRow(row, onSaved) {
  const card = section({ title: join(row.title, rev(row.level)) });
  card.root.classList.add("review-row");
  card.root.dataset.reviewOp = row.opId;
  const due = row.orders.length && !row.approvedAt;
  const flagged = !row.approvedAt && row.flagged;
  const state =
    due && row.status === "deferred" ? "Review required" : reviewStatus(row);
  card.title.append(node("span", partName(row), "muted"));
  card.header.append(
    node("span", join(row.owner || "Unassigned", row.department)),
    node(
      "span",
      join(
        row.lastApproval && "Last approved " + rev(row.lastApproval.level),
        reviewVersions(row),
      ),
      "muted",
    ),
  );
  card.aside.append(
    node(
      "strong",
      join(flagged && "Flagged", state),
      due || flagged || row.status === "attention" ? "review-alert" : "",
    ),
  );
  if (row.orders.length)
    card.aside.append(
      node(
        "span",
        row.orders.length > 1
          ? row.orders.length + " work orders"
          : orderLabel(row.orders[0]),
      ),
    );
  else if (row.pinned && !row.latest)
    card.aside.append(node("span", "Pinned in project", "muted"));
  card.header.append(card.aside);
  card.root.addEventListener("toggle", () => {
    if (card.root.open && !card.body.hasChildNodes())
      showDetail(card.body, row, onSaved);
  });
  return card.root;
}

function field(filters, name, input = node("select")) {
  const label = node("label", name);
  input.className = "ui-control";
  label.append(input);
  filters.append(label);
  return input;
}

export const loadInboxReviews = async () => inboxReviews(await get("reviews"));

function inboxReviews(data) {
  function select(id, term = "") {
    const matches = (row) =>
      row.ownerId === id &&
      (!term ||
        join(
          partName(row),
          row.title,
          row.department,
          row.whatChanged,
          row.revisionHold?.whatChanged,
        )
          .toLocaleLowerCase()
          .includes(term));
    const rows = data.reviews.filter(
      (row) => matches(row) && bucket(row) === "open",
    );
    const holds = data.dispositions.filter(
      (row) => row.revisionHold?.blocked && matches(row),
    );
    return { rows, holds };
  }
  function count(id) {
    const { rows, holds } = select(id);
    return rows.length + holds.length;
  }
  function render(results, id, term) {
    const { rows, holds } = select(id, term);
    if (holds.length) results.append(dispositionList(holds));
    if (!rows.length) return;
    const section = node("section", "", "change-task-section");
    section.append(node("h2", "Revision Reviews · Open · " + rows.length));
    for (const row of rows) {
      const link = node("a", "", "change-task-row");
      link.href = workPath("reviews", id, {
        partId: row.partId,
        opId: row.opId,
        releaseId: row.releaseId,
      });
      link.append(
        node("strong", join(partName(row), rev(row.level), row.title)),
        node(
          "span",
          row.whatChanged ||
            data.histories[row.partId]?.[row.historyIndex]?.whatChanged,
        ),
      );
      section.append(link);
    }
    results.append(section);
  }
  return { count, render };
}

export async function showReviews(main) {
  main.classList.add("tasks-changes");
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) main.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  const heading = node("div", "", "tasks-heading");
  heading.append(
    node("h1", workHeading()),
    button("Refresh", () => location.reload()),
  );
  const shortcuts = changeShortcuts("reviews");
  const filters = node("div", "", "change-task-filters review-filters");
  const person = node("select", "", "ui-control");
  headingPerson(heading, person);
  filters.append(inboxType("reviews", person));
  const dept = field(filters, "Department");
  const search = field(filters, "Search reviews", node("input"));
  search.type = "search";
  search.placeholder = "Part, operation or order";
  const scope = node("div", "", "tasks-scope");
  const feedback = node("p", "", "tasks-feedback");
  feedback.setAttribute("role", "status");
  feedback.tabIndex = -1;
  const tabs = node("div", "", "work-direction review-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Review status");
  const results = node("div", "", "review-results");
  const jobs = node("div");
  const url = new URL(location.href);
  const params = url.searchParams;
  const limits = ["partId", "releaseId", "opId"];
  const scoped = () => limits.some((key) => params.has(key));
  const cards = new WeakMap();
  let data,
    selected = params.get("status") || "open";

  function filter(row) {
    if (
      person.value !== "all" &&
      (row.ownerId || "unassigned") !== person.value
    )
      return false;
    const term = search.value.trim().toLocaleLowerCase();
    return (
      !term ||
      [
        partName(row),
        row.owner,
        row.title,
        row.department,
        row.note,
        row.number,
        row.lot,
        row.whatChanged,
        row.revisionHold?.whatChanged,
        ...(row.orders || []).map(orderLabel),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(term)
    );
  }

  function render() {
    shortcuts.render(person.value, inboxReviews(data));
    const visible = data.reviews.filter(
      (row) =>
        limits.every(
          (key) => !params.has(key) || row[key] === params.get(key),
        ) &&
        (!dept.value ||
          (row.department ? departmentKey(row.department) : "-") ===
            dept.value) &&
        filter(row),
    );
    const holds = data.dispositions.filter(
      (job) =>
        job.revisionHold?.blocked &&
        !params.has("opId") &&
        (!params.has("partId") || params.get("partId") === job.partId) &&
        (!params.has("releaseId") ||
          params.get("releaseId") === job.revisionHold.releaseId) &&
        filter(job),
    );
    jobs.hidden = !holds.length;
    jobs.replaceChildren(...(holds.length ? [dispositionList(holds)] : []));
    const lists = { open: [], deferred: [], approved: [], history: [] };
    for (const row of visible) lists[bucket(row)].push(row);
    if (
      !Object.hasOwn(groups, selected) ||
      (scoped() && !lists[selected].length)
    )
      selected = Object.keys(groups).find((key) => lists[key].length) || "open";
    const priority = (row) =>
      row.orders.length
        ? 0
        : row.status === "attention"
          ? 1
          : row.flagged
            ? 2
            : 3;
    lists.open.sort((a, b) => priority(a) - priority(b));
    for (const tab of tabs.children) {
      const key = tab.dataset.status;
      tab.setAttribute("aria-pressed", String(selected === key));
      tab.lastChild.textContent = " · " + lists[key].length;
    }
    scope.replaceChildren();
    if (scoped()) {
      scope.append(
        node("span", visible.length ? partName(visible[0]) : "Selected review"),
        button(
          "Show all reviews",
          () => {
            for (const key of limits) params.delete(key);
            selected = "open";
            render();
          },
          { variant: "quiet" },
        ),
      );
    }
    params.set("person", person.value);
    params.set("status", selected);
    history.replaceState(null, "", url);
    results.replaceChildren();
    for (const row of lists[selected]) {
      if (!cards.has(row)) {
        const card = reviewRow(row, () => reload(row));
        if (params.has("opId") && visible.length === 1) card.open = true;
        cards.set(row, card);
      }
      results.append(cards.get(row));
    }
    if (!results.childElementCount)
      results.append(
        node(
          "p",
          search.value || scoped()
            ? "No matching reviews."
            : "No reviews in this list.",
          "tasks-empty",
        ),
      );
  }

  async function reload(saved) {
    const finish = beginActivity(main, "Loading revision reviews…");
    if (saved) {
      feedback.textContent = join(
        "Review saved",
        partName(saved),
        saved.title,
        rev(saved.level),
      );
      results.replaceChildren();
    }
    try {
      data = await get("reviews");
      for (const row of data.reviews) {
        row.history = data.histories[row.partId];
        row.whatChanged = row.history[row.historyIndex].whatChanged;
      }
      const id = params.get("person") || (scoped() ? "all" : data.personId);
      person.replaceChildren(
        new Option("All people", "all"),
        new Option("Unassigned", "unassigned"),
      );
      for (const entry of data.people)
        if (!entry.archived) person.add(new Option(entry.name, entry.id));
      person.value = id || "all";
      if (!person.value) person.value = "all";
      const current = dept.value;
      dept.replaceChildren(
        new Option("All departments", ""),
        new Option("No department", "-"),
      );
      for (const name of departmentNames(data.people, data.reviews))
        dept.add(new Option(name, departmentKey(name)));
      dept.value = current;
      main.replaceChildren(
        heading,
        shortcuts.nav,
        filters,
        scope,
        feedback,
        jobs,
        tabs,
        results,
      );
      render();
      if (saved) feedback.focus();
    } catch (error) {
      if (!saved) throw error;
      main.replaceChildren(
        heading,
        shortcuts.nav,
        feedback,
        node("p", "Refresh to load your remaining reviews.", "tasks-error"),
      );
    } finally {
      finish();
    }
  }

  for (const [key, label] of Object.entries(groups)) {
    const tab = button(label, () => {
      selected = key;
      render();
    });
    tab.dataset.status = key;
    const count = node("span");
    count.setAttribute("aria-hidden", "true");
    tab.append(count);
    tabs.append(tab);
  }
  person.onchange =
    dept.onchange =
    search.oninput =
      () => {
        feedback.textContent = "";
        render();
      };
  await reload();
  shortcuts.refresh(() => person.value);
}
