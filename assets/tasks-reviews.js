import { canEdit } from "./department-access.js";
import { workPath } from "./work-tabs.js";
import { departmentKey, departmentNames } from "./manufacturing/departments.js";
import { designLabel } from "./manufacturing/job-design.js";
import {
  operationReview,
  reviewEvidence,
  reviewStatus,
  reviewVersions,
} from "./operation-review.js";
import { manufacturingHref } from "./part-links.js";
import { releaseHref } from "./part-release-status.js";
import { revisionLetter } from "./project-presentation.js";
import { requestResult } from "./request-result.js";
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
      (row.readOnly ? reviewEvidence : operationReview)(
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

function priority(row, status) {
  if (status !== "open") return 4;
  if (row.orders.length) return 0;
  if (row.status === "attention") return 1;
  return row.flagged ? 2 : 3;
}

function decisionLabel(row) {
  const due = row.orders.length && !row.approvedAt;
  return join(
    !row.approvedAt && row.flagged && "Flagged",
    due && row.status === "deferred" ? "Review required" : reviewStatus(row),
  );
}

function reviewRow(row, onSaved) {
  const card = section({ title: join(row.title, rev(row.level)) });
  card.root.classList.add("review-row");
  card.root.dataset.reviewOp = row.opId;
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
      decisionLabel(row),
      !row.approvedAt &&
        (row.orders.length || row.flagged || row.status === "attention")
        ? "review-alert"
        : "",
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

// Use the same release, owner, priority and search terms for the badge,
// combined Inbox and review decisions. Only the decision view needs cards.
export async function loadInboxReviews() {
  const {
    people,
    personId,
    fixedPersonId,
    reviews,
    histories,
    dispositions: jobs,
  } = await get("reviews");
  const rows = [];
  const viewer = people.find((person) => person.id === fixedPersonId);
  const canReview = canEdit(
    { teamMember: true, departments: viewer?.departments },
    "Manufacturing",
  );
  for (const row of reviews) {
    row.readOnly =
      !!fixedPersonId && (!canReview || row.ownerId !== fixedPersonId);
    row.history = histories[row.partId];
    const status = bucket(row);
    rows.push({
      status,
      row,
      heading: join(partName(row), rev(row.level), row.title),
      prompt: row.history[row.historyIndex].whatChanged,
      detail: join(decisionLabel(row), ...row.orders.map(orderLabel)),
      search: join(row.owner, row.department, row.note),
      priority: priority(row, status),
      href:
        status === "open" &&
        workPath("reviews", row.ownerId, {
          partId: row.partId,
          opId: row.opId,
          releaseId: row.releaseId,
        }),
    });
  }
  rows.sort((a, b) => a.priority - b.priority);
  for (const job of jobs) {
    const hold = job.revisionHold;
    if (!hold?.blocked) continue;
    rows.push({
      status: "hold",
      row: { ...job, releaseId: hold.releaseId },
      heading: join(orderLabel(job), partName(job), designLabel(job)),
      prompt: join("Released " + revisionLetter(hold.level), hold.whatChanged),
      detail: join(
        job.owner || "Unassigned",
        dispositions[hold.decision] || "Decision required",
        hold.note,
      ),
      href: manufacturingHref({
        ...job,
        ...(job.batch ? { batchId: job.id } : { workOrderId: job.id }),
      }),
    });
  }
  const forPerson = (id) =>
    rows.filter(
      ({ row }) => id === "all" || (row.ownerId || "unassigned") === id,
    );
  return {
    people,
    personId,
    fixedPersonId,
    forPerson,
    controls: (...args) =>
      reviewControls(departmentNames(people, reviews), ...args),
  };
}

function reviewControls(departments, params, render, saved, department) {
  const scope = node("div", "", "tasks-scope");
  const tabs = node("div", "", "work-direction review-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Review status");
  const dept = node("select", "", "ui-control");
  dept.add(new Option("All departments", ""));
  dept.add(new Option("No department", "-"));
  for (const name of departments)
    dept.add(new Option(name, departmentKey(name)));
  dept.value = department || "";
  dept.onchange = render;
  const field = node("label", "Department");
  field.append(dept);
  const cards = new WeakMap();
  let selected = params.get("status") || "open";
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
  const limits = ["partId", "releaseId", "opId"];
  const clear = () => {
    for (const key of limits) params.delete(key);
    selected = "open";
  };

  function show(results, rows, term, section) {
    const scoped = limits.some((key) => params.has(key));
    const holds = [],
      lists = { open: [], deferred: [], approved: [], history: [] };
    let first;
    for (const entry of rows) {
      const { row, status } = entry;
      if (
        !limits.every((key) => !params.has(key) || params.get(key) === row[key])
      )
        continue;
      if (status === "hold") {
        holds.push(entry);
        continue;
      }
      if (
        dept.value &&
        (row.department ? departmentKey(row.department) : "-") !== dept.value
      )
        continue;
      first ||= row;
      lists[status].push(row);
    }
    if (holds.length)
      results.append(section("Work in production", holds, "hold"));
    if (!Object.hasOwn(groups, selected) || (scoped && !lists[selected].length))
      selected = Object.keys(groups).find((key) => lists[key].length) || "open";
    for (const tab of tabs.children) {
      const key = tab.dataset.status;
      tab.setAttribute("aria-pressed", String(selected === key));
      tab.lastChild.textContent = " · " + lists[key].length;
    }
    scope.replaceChildren();
    if (scoped)
      scope.append(
        node("span", first ? partName(first) : "Selected review"),
        button(
          "Show all reviews",
          () => {
            clear();
            render();
          },
          { variant: "quiet" },
        ),
      );
    params.set("status", selected);
    for (const row of lists[selected]) {
      if (!cards.has(row)) {
        const card = reviewRow(row, () =>
          saved(
            join("Review saved", partName(row), row.title, rev(row.level)),
            dept.value,
          ),
        );
        if (params.has("opId") && lists[selected].length === 1)
          card.open = true;
        cards.set(row, card);
      }
      results.append(cards.get(row));
    }
    if (!results.childElementCount)
      results.append(
        node(
          "p",
          term || scoped ? "No matching reviews." : "No reviews in this list.",
          "tasks-empty",
        ),
      );
  }
  return { field, scope, tabs, clear, show };
}
