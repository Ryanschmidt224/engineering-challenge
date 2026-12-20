import { changeHref, personName } from "./change-client.js";
import { dataTable } from "./data-table.js";
import { node } from "./workshop-ui.js";

const actions = { yes: "Yes", no: "No", progress: "In process" };
const impacts = { unaffected: "Unaffected", affected: "Affected" };
const guidance =
  "Yes means updated. No means reviewed with no update needed. Blank or In process holds release.";
const button = (...args) => window.BSUI.button(...args);

function choices(options, row, values, changed) {
  return Object.entries(options).map(([value, text]) => {
    const label = node("label", "", "change-checklist-choice");
    const radio = node("input");
    radio.type = "radio";
    radio.name = "release-" + row.id;
    radio.value = value;
    radio.checked = values[row.id] === value;
    radio.setAttribute("aria-label", row.label + " · " + text);
    radio.onchange = () => {
      values[row.id] = value;
      changed();
    };
    label.append(radio);
    return label;
  });
}

const partLabel = (part) =>
  [part.part_number, part.name].filter(Boolean).join(" · ");
function changeLink(label, partId, params) {
  const link = node("a", label);
  link.href = changeHref(partId, params);
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}

function impactReview(scope, draft, changed, saveProgress) {
  const { related, changeIds } = scope.checklist;
  const dialog = node("dialog", "", "dialog change-checklist-impact");
  dialog.setAttribute("aria-label", "Related items");
  const table = dataTable(
    "Related items",
    ["Item", ...Object.values(impacts)],
    { striped: true },
  );
  const info = node("p");
  info.setAttribute("role", "status");
  function update() {
    info.textContent = "Unsaved checklist changes.";
    changed();
  }
  const links = new Map();
  function updateLinks() {
    for (const part of related) {
      const area = links.get(part.id);
      area.replaceChildren();
      if (draft.impacts[part.id] !== "affected") continue;
      if (!part.partId) {
        area.append(
          "Text reference only. Include this impact in What changed.",
        );
        continue;
      }
      const request = scope.linkedRequests?.find(
        (row) =>
          row.partId === part.partId &&
          changeIds.includes(row.fromChangeId) &&
          ["requested", "details", "accepted", "released"].includes(row.state),
      );
      area.append(
        request
          ? changeLink("View linked request", part.partId, {
              change: request.changeId,
            })
          : changeLink("Request change", part.partId, {
              newChange: "request",
              fromPartId: scope.partId,
              fromChangeId: changeIds[0],
            }),
      );
    }
  }
  function draw() {
    table.body.replaceChildren();
    for (const part of related) {
      const item = node("div");
      const area = node("div");
      const label = partLabel(part);
      links.set(part.id, area);
      item.append(node("strong", label), node("div", part.role, "muted"), area);
      table.append([
        item,
        ...choices(impacts, { id: part.id, label }, draft.impacts, () => {
          update();
          updateLinks();
        }),
      ]);
    }
    updateLinks();
  }
  draw();
  const accept = button("Accept all as unaffected", () => {
    for (const part of related) draft.impacts[part.id] = "unaffected";
    update();
    draw();
  });
  const footer = node("div", "", "change-checklist-bar");
  footer.append(
    button("Save checklist", () => saveProgress(info, dialog)),
    button("Done", () => dialog.close(), { variant: "primary" }),
  );
  dialog.append(
    node("h2", "Related items"),
    node(
      "p",
      "Review each item. For affected parts, save your checklist and open a linked request in a new tab. Reopen this part after sending requests.",
      "muted",
    ),
    accept,
    table.root,
    info,
    footer,
  );
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

export function checklistEditor(scope, save, edited) {
  const { rows, related, version, changeIds } = scope.checklist;
  const previous = scope.records.filter(
    (row) => changeIds.includes(row.id) && row.checklist,
  );
  const prior = previous.find(
    (row) => row.checklist.version === version,
  )?.checklist;
  const draft = {
    version,
    answers: { ...prior?.answers },
    impacts: { ...prior?.impacts },
  };
  const root = node("section", "", "change-checklist");
  const table = dataTable(
    "Release checklist",
    ["Action", ...Object.values(actions)],
    { striped: true },
  );
  const info = node("p", "", "muted");
  info.setAttribute("role", "status");
  const count = node("span", "", "muted");
  const summary = node("div", "", "change-checklist-bar");
  const review = button("Review related items", () =>
    impactReview(scope, draft, changed, saveProgress),
  );
  const owner = personName(scope, scope.ownerId);
  const refresh = () => {
    count.textContent =
      Object.values(draft.answers).filter((v) => v === "yes" || v === "no")
        .length +
      " of " +
      rows.length +
      " reviewed";
    review.textContent =
      "Review related items (" +
      Object.keys(draft.impacts).length +
      "/" +
      related.length +
      ")";
  };
  function changed() {
    refresh();
    info.textContent = "Unsaved checklist changes.";
    edited();
  }
  function draw() {
    table.body.replaceChildren();
    for (const row of rows)
      table.append([
        row.label,
        ...choices(actions, row, draft.answers, changed),
      ]);
    refresh();
  }
  async function saveProgress(status, container) {
    if (
      root.inert ||
      root.closest("form")?.getAttribute("aria-busy") === "true"
    )
      return;
    root.inert = container.inert = true;
    status.textContent = "Saving…";
    try {
      await save(draft);
      status.textContent = info.textContent =
        "Checklist saved. The release description and uploads stay in this window.";
    } catch (error) {
      status.textContent = info.textContent = error.message;
    } finally {
      root.inert = container.inert = false;
    }
  }
  summary.append(node("h3", "Release checklist"), count);
  draw();
  const toolbar = node("div", "", "change-checklist-bar");
  toolbar.append(
    button("Save checklist", () => saveProgress(info, root)),
    button(
      "Reset checklist",
      () => {
        draft.answers = {};
        draft.impacts = {};
        draw();
        changed();
      },
      { variant: "quiet" },
    ),
  );
  if (prior) info.textContent = "Saved checklist restored.";
  else if (previous.length)
    info.textContent =
      "The draft, owner or review changed. Check these items again.";
  root.append(
    summary,
    node("p", "Part owner · " + owner),
    node("p", guidance, "muted"),
    table.root,
  );
  if (related.length) root.append(review);
  root.append(toolbar, info);
  return {
    root,
    collect() {
      const pending = rows.find(
        (row) => !["yes", "no"].includes(draft.answers[row.id]),
      );
      if (pending)
        throw Error(
          "Choose Yes or No for " + pending.label + " before releasing.",
        );
      if (related.some((part) => !draft.impacts[part.id]))
        throw Error("Review all related items before releasing.");
      return structuredClone(draft);
    },
  };
}

export function savedChecklist(release, source) {
  const {
    rows,
    answers,
    related,
    impacts: results,
    owner,
    requests,
    changeIds,
  } = release.checklist;
  const section = window.BSUI.section({
    title: "Release checklist",
    role: "release-checklist",
    open: true,
  });
  const table = dataTable(
    "Approved release checklist",
    ["Action", "Reviewed"],
    { striped: true },
  );
  for (const row of rows)
    table.append([
      row.label,
      answers[row.id] === "yes" ? "Yes · Updated" : "No · No update needed",
    ]);
  section.body.append(node("p", "Approved by " + owner), table.root);
  if (related.length) {
    const items = dataTable("Related items", ["Item", "Role", "Review"], {
      striped: true,
    });
    for (const part of related) {
      const impact = node("div", impacts[results[part.id]]);
      const request = requests.find((r) => r.partId === part.partId);
      if (!release.imported && request)
        impact.append(
          " · ",
          changeLink("Linked request", request.partId, {
            change: request.changeId,
          }),
        );
      items.append([partLabel(part), part.role, impact]);
    }
    section.body.append(items.root);
  }
  for (const [title, entries] of [
    ["Manufacturing flags", release.flags],
    [
      "Pending manufacturing actions",
      release.imported ? [] : release.pendingActions,
    ],
  ]) {
    if (!entries?.length) continue;
    section.body.append(node("h3", title));
    for (const row of entries) {
      const operation =
        row.operation ||
        release.operations.find((op) => op.id === row.opId)?.title ||
        "Part";
      const entry = window.BSUI.fieldRow(operation, row.note || row.text);
      if (!release.imported && source?.partId && row.changeId)
        entry.body.append(
          " · ",
          changeLink(
            row.note ? "View change" : "Review action",
            source.partId,
            { change: row.changeId, person: row.personId },
          ),
        );
      section.body.append(entry.root);
    }
  }
  if (!release.imported && source?.partId) {
    const links = node("div", "", "change-checklist-bar");
    for (const [index, change] of changeIds.entries())
      links.append(
        changeLink(
          changeIds.length > 1
            ? "Change request " + (index + 1)
            : "Change request",
          source.partId,
          { change },
        ),
      );
    section.body.append(links);
  }
  return section.root;
}
