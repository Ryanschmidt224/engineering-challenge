import { node, checkbox, actions } from "./workshop-ui.js";
import { destination } from "./tasks-changes.js";
import { changeHref } from "./change-client.js";

const { button } = window.BSUI;
export const timing = {
  now: "Action needed now",
  before_manufacture: "Review before manufacture",
  info: "Information only",
};
export const identity = (row) =>
  [row.number, row.name].filter(Boolean).join(" ");
export const owner = (row) => row.ownerName || "Unassigned";
export const usedIn = (row) =>
  row.uses
    .map((use) => [use.number, use.name].filter(Boolean).join(" · "))
    .join(", ") ||
  (row.kind === "project" ? "—" : row.workshopOnly ? "Catalog" : "Standalone");
export const levels = Object.keys(timing);
export function priority(row) {
  const index = levels.findIndex((level) =>
    row.flags.some((flag) => flag.level === level),
  );
  if (index !== -1) return index;
  return row.needsReview ? levels.length : levels.length + 1;
}
export function attention(row) {
  return Math.min(
    priority(row),
    row.changes.length ? 0.5 : row.inquiries.length ? 1.5 : Infinity,
  );
}
function changeSummary(row) {
  const count = row.changes.length,
    inquiries = row.inquiries.length;
  return [
    count && count + (count === 1 ? " open change" : " open changes"),
    inquiries &&
      inquiries + (inquiries === 1 ? " open inquiry" : " open inquiries"),
  ]
    .filter(Boolean)
    .join(" · ");
}
export function state(row) {
  return (
    [
      timing[levels[priority(row)]] || (row.needsReview && "Review needed"),
      changeSummary(row),
    ]
      .filter(Boolean)
      .join(" · ") || "No open flags"
  );
}
export function changeLink(row, record) {
  const link = node("a", record.what);
  link.href = changeHref(row.partId, {
    change: record.id,
    person: row.ownerId,
    opId: row.operationId,
  });
  return link;
}
export function nextStep(row) {
  const record = row.changes[0] || row.inquiries[0];
  if (record && priority(row) !== 0) return record.what;
  const flag = row.flags.find((entry) => entry.level === levels[priority(row)]);
  return (
    flag?.note || row.reviewReason || (row.ownerId ? "—" : "Choose an owner")
  );
}

export function control(title, input) {
  const label = node("label", title);
  input.classList.add("ui-control");
  label.append(input);
  return label;
}
function noteField() {
  const input = node("textarea");
  input.maxLength = 1500;
  input.rows = 2;
  return input;
}
function attribution(at, author) {
  const date = new Date(at);
  return node(
    "span",
    [author, Number.isFinite(+date) && date.toLocaleString()]
      .filter(Boolean)
      .join(" · "),
    "muted",
  );
}

export function recordDetails(
  row,
  { transfer, save, drafts, readOnly = false },
) {
  const area = node("div", "", "responsibility-detail");
  const links = readOnly
    ? actions()
    : actions(button("Transfer ownership", () => transfer([row])));
  if (row.href) {
    const link = node(
      "a",
      row.workshopOnly ? "Find in Parts" : "Open " + row.kind,
      "ui-button",
    );
    link.href = row.href;
    links.prepend(link);
  }
  if (row.partId && !row.workshopOnly) {
    const start = node("a", "Request a change", "ui-button");
    start.href = changeHref(row.partId, {
      newChange: "request",
      opId: row.operationId,
    });
    links.append(start);
  }
  area.append(links);
  if (row.questions.length)
    area.append(node("strong", "Questions for " + owner(row)));
  for (const entry of row.questions) {
    const question = node("a", entry.prompt);
    question.href = destination(entry, row.ownerId);
    area.append(question);
  }
  for (const [title, records] of [
    ["Open changes", row.changes],
    ["Open inquiries", row.inquiries],
  ]) {
    if (records.length) area.append(node("strong", title));
    for (const record of records) area.append(changeLink(row, record));
  }
  if (row.needsReview) area.append(node("strong", row.reviewReason));
  if (row.parentId) {
    const relation =
      row.kind === "operation" ? "Part owner" : "Parent workspace owner";
    area.append(
      node("p", relation + " · " + (row.parentOwnerName || "Unassigned")),
    );
  }
  if (row.kind === "operation") {
    area.append(
      node(
        "p",
        [
          row.partName,
          row.department,
          "Assigned to " + (row.assignedTo || "no one"),
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  }
  area.append(node("strong", "Open flags"));
  if (!row.flags.length) area.append(node("span", "No open flags", "muted"));
  for (const flag of row.flags) {
    const entry = node("div", "", "responsibility-entry");
    const resolve = button(
      "Resolve",
      () =>
        save(
          { action: "resolve", id: row.id, flagId: flag.id },
          "Flag resolved for " + identity(row) + ".",
        ),
      { small: true },
    );
    entry.append(
      actions(
        node("strong", timing[flag.level]),
        attribution(flag.createdAt, flag.author),
        resolve,
      ),
      node("p", flag.note),
    );
    resolve.hidden = readOnly;
    area.append(entry);
  }
  const form = node("form", "", "responsibility-flag");
  const level = node("select"),
    note = noteField();
  for (const [key, name] of Object.entries(timing))
    level.add(new Option(name, key));
  level.value = drafts.get(row.id)?.level || "now";
  note.value = drafts.get(row.id)?.note || "";
  note.required = true;
  const store = () =>
    drafts.set(row.id, { level: level.value, note: note.value });
  level.onchange = store;
  note.oninput = () => {
    note.setCustomValidity("");
    store();
  };
  const add = button("Add flag");
  add.type = "submit";
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!note.value.trim()) {
      note.setCustomValidity("Enter a note.");
      return note.reportValidity();
    }
    save(
      {
        action: "flag",
        id: row.id,
        level: level.value,
        note: note.value.trim(),
      },
      "Flag added to " + identity(row) + ".",
    );
  };
  form.append(control("Flag timing", level), control("Flag note", note), add);
  if (!readOnly) area.append(form);
  area.append(node("strong", "Activity"));
  if (!row.activity.length)
    area.append(node("span", "No activity yet", "muted"));
  for (const event of row.activity) {
    const entry = node("div", "", "responsibility-entry");
    entry.append(
      actions(node("span", event.summary), attribution(event.at, event.author)),
    );
    if (event.note) entry.append(node("p", event.note));
    area.append(entry);
  }
  return area;
}

function transferLine(row, select) {
  const item = node("li", "", "responsibility-entry");
  item.append(
    select ||
      node("strong", [identity(row), row.partName].filter(Boolean).join(" · ")),
    node("span", "Current owner · " + owner(row)),
  );
  if (row.kind !== "project")
    item.append(node("span", "Where used · " + usedIn(row)));
  if (changeSummary(row)) item.append(node("span", changeSummary(row)));
  if (row.flags.length)
    item.append(
      node(
        "span",
        row.flags.length +
          (row.flags.length === 1 ? " open flag" : " open flags"),
      ),
    );
  return item;
}

export function transferPreview(data, rows, save, cancel) {
  const panel = node("section", "", "responsibility-preview");
  const heading = node("h2", "Transfer ownership");
  heading.tabIndex = -1;
  const current = node("ul");
  const selected = new Set(rows.map((row) => row.id));
  for (const row of rows) current.append(transferLine(row));
  panel.append(
    heading,
    node(
      "p",
      "Open flags follow the new owner. Pending part decisions move with the part. Assigned operators and active jobs stay the same.",
    ),
    current,
  );

  // Transferring a project alone is the default. A shared part is offered
  // once, even when several selected projects use it.
  const projects = new Map(
    rows
      .filter((row) => row.kind === "project" && row.ownerId)
      .map((row) => [row.projectId, row.ownerId]),
  );
  const optional = data.records.filter(
    (row) =>
      row.kind === "part" &&
      row.ownerId &&
      !selected.has(row.id) &&
      row.uses.some((use) => projects.get(use.projectId) === row.ownerId),
  );
  const target = node("select");
  target.add(new Option("Choose a person", ""));
  for (const person of data.people) {
    if (!person.archived && !rows.some((row) => row.ownerId === person.id))
      target.add(new Option(person.name, person.id));
  }
  const note = noteField();
  note.placeholder = "Optional";
  const summary = node("p");
  summary.setAttribute("role", "status");
  const confirm = button(
    "Confirm transfer",
    () => {
      save({
        action: "transfer",
        ids: [...selected],
        ownerId: target.value,
        note: note.value.trim(),
      });
    },
    { variant: "primary" },
  );
  const update = () => {
    confirm.disabled = !target.value;
    summary.textContent =
      selected.size +
      (selected.size === 1 ? " responsibility" : " responsibilities") +
      (target.value
        ? " will move to " + target.selectedOptions[0].text + "."
        : " selected.");
  };
  target.onchange = update;
  if (optional.length) {
    const more = node("details");
    more.append(
      node(
        "summary",
        "Include parts held by the outgoing owner (" + optional.length + ")",
      ),
    );
    const list = node("ul");
    for (const row of optional) {
      const include = checkbox("Include " + identity(row), false, (checked) => {
        if (checked) selected.add(row.id);
        else selected.delete(row.id);
        update();
      });
      list.append(transferLine(row, include));
    }
    more.append(list);
    more.open = true;
    panel.append(more);
  }
  panel.append(control("New owner", target));
  if (target.options.length === 1)
    panel.append(
      node(
        "p",
        "Choose a smaller selection or add another active person in Website settings.",
      ),
    );
  panel.append(
    control("Handoff note", note),
    summary,
    actions(button("Cancel", cancel), confirm),
  );
  update();
  return panel;
}
