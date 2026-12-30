import { workHeading, headingPerson } from "./work-tabs.js";
import { beginActivity } from "./activity-feedback.js";
import { attachChanges } from "./change-queue.js";
import { changeShortcuts } from "./tasks-changes.js";
import { dataTable } from "./data-table.js";
import { requestResult } from "./request-result.js";
import { node, actions } from "./workshop-ui.js";
import {
  attention,
  changeLink,
  control,
  identity,
  levels,
  nextStep,
  owner,
  priority,
  recordDetails,
  state,
  timing,
  transferPreview,
  usedIn,
} from "./responsibilities-detail.js";

const { button } = window.BSUI;
const kinds = { part: "Parts", project: "Workspaces", operation: "Operations" };
const endpoint = "/api/project-engine/responsibilities";
const compare = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
}).compare;
const options = { credentials: "same-origin", cache: "no-store" };

function checkBox(name, checked, action) {
  const box = node("input");
  box.type = "checkbox";
  box.setAttribute("aria-label", name);
  box.checked = checked;
  box.onchange = () => action(box.checked);
  return box;
}

function route(person, kind) {
  return (
    "/tasks.html?" +
    new URLSearchParams({ view: "responsibilities", person, kind })
  );
}

export async function showResponsibilities(main) {
  const finish = beginActivity(main, "Loading responsibilities…");
  const shortcuts = changeShortcuts("responsibilities");
  let data, queue;
  try {
    [data, queue] = await Promise.all([
      requestResult(endpoint, options),
      shortcuts.refresh(() => null),
    ]);
    attachChanges(data.records, queue?.scopes || []);
  } finally {
    finish();
  }
  // A restored tab must recheck the signed-in account before showing private records.
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) main.hidden = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });

  const url = new URLSearchParams(location.search);
  const selected = new Set(),
    drafts = new Map();
  let expanded = null,
    kind = url.get("kind"),
    sort = "",
    direction = 1;
  const heading = node("div", "", "tasks-heading"),
    notice = node("div", "", "tasks-notices"),
    error = node("p", "", "tasks-error"),
    message = node("p", "", "tasks-feedback"),
    body = node("div", "", "responsibilities"),
    board = node("div", "", "responsibility-board"),
    refresh = button("Refresh", () => location.reload());
  heading.append(node("h1", workHeading()), refresh);
  error.setAttribute("role", "alert");
  message.setAttribute("role", "status");
  const unavailable = node("p", "", "muted");
  notice.append(error, message, unavailable);
  const mine = data.people.find((p) => p.id === data.personId);
  const signedIn = node(
    "p",
    [
      data.accountName ? "Signed in as " + data.accountName : "Administrator",
      mine && "Team member · " + mine.name,
    ]
      .filter(Boolean)
      .join(" · "),
    "muted",
  );
  main.replaceChildren(heading, shortcuts.nav, signedIn, notice, body);
  body.append(board);

  const filters = node("div", "", "responsibility-filters"),
    person = node("select", "", "ui-control"),
    project = node("select"),
    flags = node("select"),
    search = node("input");
  search.type = "search";
  search.placeholder = "Name or number";
  const clear = button(
    "Reset",
    () => {
      project.value = "";
      search.value = "";
      flags.value = "";
      render();
    },
    { variant: "quiet" },
  );
  flags.add(new Option("All records", ""));
  flags.add(new Option("Open flags", "open"));
  flags.add(new Option("Open changes", "changes"));
  flags.add(new Option("Open inquiries", "inquiries"));
  flags.add(new Option("Review needed", "review"));
  for (const level of levels) flags.add(new Option(timing[level], level));
  flags.add(new Option("No open flags", "none"));
  function populate(ownerId, projectId) {
    person.replaceChildren(
      new Option("All people", "all"),
      new Option("Unassigned", "unassigned"),
    );
    for (const p of data.people)
      person.add(new Option(p.name + (p.archived ? " (archived)" : ""), p.id));
    person.value = ownerId;
    if (!person.value) person.value = "all";
    project.replaceChildren(new Option("All workspaces", ""));
    for (const p of data.records
      .filter((r) => r.kind === "project")
      .sort((a, b) => compare(a.number, b.number)))
      project.add(new Option(p.number + " · " + p.name, p.projectId));
    project.value = projectId;
    if (project.selectedIndex === -1) project.selectedIndex = 0;
  }
  populate(url.get("person") || mine?.id || "all", "");
  if (data.partsOnly && kind === "project") kind = "part";
  if (!Object.hasOwn(kinds, kind)) {
    const owned = data.records.filter(matchesPerson);
    const first = owned.sort(
      (a, b) =>
        attention(a) - attention(b) ||
        Object.keys(kinds).indexOf(a.kind) - Object.keys(kinds).indexOf(b.kind),
    )[0];
    kind = first?.kind || "part";
  }
  headingPerson(heading, person);
  filters.append(
    ...(data.partsOnly ? [] : [control("Workspace", project)]),
    control("Flags", flags),
    control("Search responsibilities", search),
    clear,
  );
  const toolbar = node("div", "", "tasks-toolbar"),
    tabs = actions(),
    selection = actions(),
    results = node("div"),
    jump = button(
      "Unassigned",
      () => {
        person.value = "unassigned";
        changePerson();
      },
      { variant: "quiet" },
    ),
    summary = node("p", "", "muted");
  tabs.id = "buckets";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Responsibility type");
  for (const [key, name] of Object.entries(kinds)) {
    if (data.partsOnly && key === "project") continue;
    const tab = button(name, () => {
      kind = key;
      sort = "";
      direction = 1;
      expanded = null;
      render();
    });
    tab.dataset.kind = key;
    const count = node("span");
    count.setAttribute("aria-hidden", "true");
    tab.append(count);
    tabs.append(tab);
  }
  toolbar.append(tabs, jump, selection);
  board.append(filters, toolbar, summary, results);
  const changePerson = () => {
    selected.clear();
    expanded = null;
    render();
  };
  person.onchange = changePerson;
  project.onchange = flags.onchange = search.oninput = render;
  let saving = false,
    pending;
  async function save(action, feedback) {
    if (saving) return;
    saving = true;
    error.replaceChildren();
    message.replaceChildren();
    body.inert = true;
    refresh.disabled = true;
    const signature = JSON.stringify(action);
    if (pending?.signature !== signature)
      pending = { signature, operationId: crypto.randomUUID() };
    const finish = beginActivity(main, "Saving…");
    try {
      const latest = await requestResult(
        endpoint,
        {
          ...options,
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...action,
            operationId: pending.operationId,
            revision: data.revision,
          }),
        },
        {
          valid: (value) =>
            value?.workspaceId === data.workspaceId &&
            Array.isArray(value.records) &&
            Array.isArray(value.people) &&
            !!value.revision,
        },
      );
      data = latest;
      pending = null;
      queue = await shortcuts.refresh(() => null);
      attachChanges(data.records, queue?.scopes || []);
      populate(person.value, project.value);
      if (action.action === "transfer") {
        selected.clear();
        expanded = null;
        const successor = data.people.find((p) => p.id === action.ownerId);
        const link = node(
          "a",
          "View " + successor.name + "’s responsibilities",
        );
        link.href = route(successor.id, kind);
        const count = action.ids.length;
        const remaining = data.records.filter(
          (row) => (row.ownerId || "unassigned") === person.value,
        ).length;
        const scope = person.selectedOptions[0].text;
        const remainder =
          person.value === "all"
            ? ""
            : person.value === "unassigned"
              ? remaining + " still unassigned. "
              : remaining + " remaining for " + scope + ". ";
        message.append(
          count +
            (count === 1 ? " responsibility" : " responsibilities") +
            " transferred. " +
            remainder,
          link,
        );
        body.replaceChildren(board);
        render();
      } else {
        if (action.action === "flag") drafts.delete(action.id);
        message.textContent = feedback;
        render();
      }
    } catch (cause) {
      if (cause.status === 401 || cause.status === 403)
        return location.replace("/tasks.html");
      error.textContent = cause.message;
      if (cause.uncertain) {
        error.append(
          " ",
          button("Retry save", () => save(action, feedback), { small: true }),
        );
        return;
      }
      pending = null;
      if (cause.status === 409) {
        error.append(
          " ",
          button("Reload responsibilities", () => location.reload(), {
            small: true,
          }),
        );
      }
    } finally {
      finish();
      saving = false;
      body.inert = !!pending;
      refresh.disabled = false;
    }
  }

  function transfer(rows) {
    message.replaceChildren();
    const preview = transferPreview(data, rows, save, () => {
      body.replaceChildren(board);
      error.replaceChildren();
      render();
    });
    body.replaceChildren(preview);
    preview.querySelector("h2").focus();
  }

  function matches(row, term) {
    return (
      (!project.value ||
        (row.kind === "project"
          ? row.projectId === project.value
          : row.uses.some((use) => use.projectId === project.value))) &&
      (!flags.value ||
        (["changes", "inquiries"].includes(flags.value)
          ? row[flags.value].length
          : flags.value === "review"
            ? row.needsReview
            : flags.value === "open"
              ? row.flags.length
              : flags.value === "none"
                ? !row.flags.length
                : row.flags.some((flag) => flag.level === flags.value))) &&
      (!term ||
        [
          identity(row),
          row.partName,
          row.department,
          row.assignedTo,
          owner(row),
          usedIn(row),
          ...row.flags.map((f) => f.note),
          ...row.changes.map((entry) => entry.what),
          ...row.inquiries.map((entry) => entry.what),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(term))
    );
  }

  function matchesPerson(row) {
    return (
      person.value === "all" || (row.ownerId || "unassigned") === person.value
    );
  }
  function render() {
    shortcuts.render(person.value);
    unavailable.textContent = queue
      ? ""
      : "Change counts unavailable. Refresh to try again.";
    const path = route(person.value, kind);
    if (location.pathname + location.search !== path)
      history.replaceState(null, "", path);
    const term = search.value.trim().toLocaleLowerCase();
    clear.hidden = !term && !flags.value && !project.value;
    const filtered = data.records.filter((row) => matches(row, term));
    const mine = filtered.filter(matchesPerson);
    for (const tab of tabs.children) {
      tab.setAttribute("aria-pressed", String(tab.dataset.kind === kind));
      tab.lastChild.textContent = String(
        mine.filter((r) => r.kind === tab.dataset.kind).length,
      );
    }
    const unassigned = filtered.filter(
      (r) => r.kind === kind && !r.ownerId,
    ).length;
    jump.hidden = person.value === "unassigned" || !unassigned;
    jump.textContent = unassigned + " unassigned";
    const rows = mine.filter((r) => r.kind === kind);
    const columns = [
      ["Number", (r) => r.number],
      ["Name", (r) => r.name],
      ...(kind === "project"
        ? []
        : [
            ["Rev", (r) => r.revision],
            ["Where used", usedIn],
          ]),
      ["Owner", owner],
      ...(kind === "operation"
        ? [["Assigned to", (r) => r.assignedTo || r.department || "Unassigned"]]
        : []),
      ["Status", state],
      ["Next step", nextStep],
    ];
    const value = columns.find(([name]) => name === sort)?.[1];
    rows.sort(
      (a, b) =>
        (value
          ? direction * compare(value(a), value(b))
          : attention(a) - attention(b)) ||
        compare(a.number, b.number) ||
        compare(a.name, b.name),
    );
    const personInfo = data.people.find((p) => p.id === person.value);
    const urgent = rows.filter((r) => priority(r) === 0).length;
    summary.textContent = [
      personInfo?.position,
      ...(personInfo?.departments || []),
      urgent && "Action needed now · " + urgent,
    ]
      .filter(Boolean)
      .join(" · ");
    summary.hidden = !summary.textContent;
    const table = dataTable(
      kinds[kind],
      ["Select", ...columns.map(([name]) => name)],
      { striped: true },
    );
    table.root.classList.add("responsibility-table");
    const headers = table.body.previousElementSibling.rows[0].cells;
    const all = checkBox(
      "Select all visible " + kinds[kind].toLowerCase(),
      false,
      (checked) => {
        for (const r of rows)
          checked ? selected.add(r.id) : selected.delete(r.id);
        render();
      },
    );
    headers[0].replaceChildren(all);
    if (data.fixedPersonId) headers[0].hidden = true;
    function showSelection() {
      const visible = rows.filter((r) => selected.has(r.id)).length;
      all.checked = visible === rows.length;
      all.indeterminate = visible > 0 && !all.checked;
      selection.replaceChildren();
      if (selected.size)
        selection.append(
          node("span", selected.size + " selected"),
          button(
            "Clear selection",
            () => {
              selected.clear();
              render();
            },
            { variant: "quiet" },
          ),
          button("Transfer selected", () =>
            transfer(data.records.filter((r) => selected.has(r.id))),
          ),
        );
    }
    showSelection();
    if (!rows.length) {
      const empty = node("div", "", "tasks-empty");
      empty.append(node("strong", "No matching " + kinds[kind].toLowerCase()));
      if (!data.fixedPersonId && unassigned && person.value !== "unassigned")
        empty.append(
          node("span", "Select Unassigned to give these records an owner."),
        );
      else empty.append(node("span", "Try another person or filter."));
      results.replaceChildren(empty);
      return;
    }
    const mobileSort = node("select");
    mobileSort.add(new Option("Attention first", ""));
    const reorder = (name) => {
      direction = name === sort ? -direction : 1;
      sort = name;
      render();
    };
    columns.forEach(([name], index) => {
      const header = headers[index + 1];
      const order =
        sort === name ? (direction === 1 ? "ascending" : "descending") : "none";
      header.setAttribute("aria-sort", order);
      header.replaceChildren(
        button(name, () => reorder(name), { variant: "quiet", small: true }),
      );
      mobileSort.add(new Option(name, name));
    });
    mobileSort.value = sort;
    mobileSort.onchange = () => reorder(mobileSort.value);
    const sorting = actions(
      control("Sort by", mobileSort),
      button(
        direction === 1 ? "Ascending" : "Descending",
        () => reorder(sort),
        { small: true },
      ),
    );
    sorting.classList.add("responsibility-sort");
    sorting.lastChild.disabled = !sort;
    results.replaceChildren(sorting, table.root);
    for (const row of rows) {
      const open = expanded === row.id;
      const select = checkBox(
        "Select " + identity(row),
        selected.has(row.id),
        (checked) => {
          checked ? selected.add(row.id) : selected.delete(row.id);
          showSelection();
        },
      );
      const toggle = button(
        row.name,
        () => {
          expanded = open ? null : row.id;
          render();
          const active = Array.from(
            results.querySelectorAll("[data-responsibility-id]"),
          ).find((el) => el.dataset.responsibilityId === row.id);
          active?.querySelector("button")?.focus({ preventScroll: true });
        },
        { variant: "quiet", className: "responsibility-toggle" },
      );
      toggle.setAttribute("aria-expanded", String(open));
      const cells = columns.map(([label, read]) => {
        if (label === "Name") {
          const name = node("div");
          name.append(toggle);
          if (row.partName) name.append(node("div", row.partName, "muted"));
          return name;
        }
        if (label === "Next step") {
          const next = node("div", "", "responsibility-next");
          const record = row.changes[0] || row.inquiries[0];
          if (record && priority(row) !== 0)
            next.append(changeLink(row, record));
          else next.textContent = read(row);
          return next;
        }
        return read(row) || "—";
      });
      const tr = table.append([select, ...cells]);
      if (data.fixedPersonId) tr.cells[0].hidden = true;
      tr.dataset.responsibilityId = row.id;
      tr.dataset.priority = levels[priority(row)] || "";
      columns.forEach(
        ([label], index) => (tr.cells[index + 1].dataset.label = label),
      );
      if (open) {
        const line = table.append([
          recordDetails(row, {
            transfer,
            save,
            drafts,
            readOnly: !!data.fixedPersonId,
          }),
        ]);
        line.cells[0].colSpan = cells.length + 1;
      }
    }
  }
  render();
}
