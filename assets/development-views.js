import { node } from "./workshop-ui.js";
import { action, draftLabel, prototypeRow } from "./prototype-queue.js";
import { line, select, table, filename } from "./development-wizard.js";

export function header(w, data, past, draw) {
  const current = w.dev || 1;
  const active = past || w;
  const options = [
    [current, "Dev " + current + " · Active"],
    ...(w.history || [])
      .slice()
      .reverse()
      .map((h) => [h.dev, "Dev " + h.dev + " · Scrapped"]),
  ];
  const revision = select(
    "Development revision",
    options,
    past?.dev || current,
    (n) => draw(data, w.id, Number(n)),
  );
  const group = line(revision);
  group.classList.add("dw-heading");
  const label = w.collection
    ? "Development collection"
    : draftLabel(
        active.items[0],
        past
          ? past.released.includes(active.items[0].version)
          : w.releases.some((r) => r.version === active.items[0].version),
      );
  group.append(
    node("strong", label),
    node("span", active.concept || "", "muted"),
  );
  return group;
}

export function compare(w) {
  const versions = [...(w.history || []), w];
  const grid = table(["Part", ...versions.map((v) => "Dev " + (v.dev || 1))]);
  const identities = new Map();
  for (const v of versions)
    for (const p of v.items)
      identities.set(p.details?.part_number || p.id, p.name);
  for (const [key, name] of identities)
    grid.add(
      key + " · " + (name || "Reserved"),
      ...versions.map((v) => {
        const p = v.items.find((i) => (i.details?.part_number || i.id) === key);
        return p
          ? (p.ref ? "Reference" : "X" + p.devRevision) + " × " + p.qty
          : "—";
      }),
    );
  const panel = node("section", "", "dev-list");
  panel.append(line(node("h2", "Compare development revisions")), grid.area);
  for (const h of (w.history || []).slice().reverse()) {
    const detail = node("details", "", "dw-record");
    detail.append(
      node(
        "summary",
        "Dev " +
          h.dev +
          " · " +
          (h.concept || w.name) +
          " · " +
          new Date(h.closed).toLocaleDateString(),
      ),
    );
    detail.append(closeNotes(h));
    panel.append(detail);
  }
  return panel;
}
export function closeNotes(h) {
  const facts = node("section", "", "dw-record");
  for (const [key, label] of [
    ["reason", "Why start over"],
    ["worked", "What worked"],
    ["failed", "What failed"],
    ["test", "Test results"],
    ["links", "Photos or reports"],
  ])
    if (h.notes[key])
      facts.append(node("strong", label), node("p", h.notes[key]));
  return facts;
}
export function orders(data, w, past, draw) {
  const section = node("section", "", "dev-list");
  if (past) {
    for (const j of past.jobs)
      section.append(
        line(
          node("strong", j.id),
          node("b", j.number + (j.x ? "-Dev X" + j.x : "") + " × " + j.qty),
          node("span", j.operation),
          node("span", j.disposition || j.status),
          node("span", j.result),
        ),
      );
  } else
    for (const j of w.jobs)
      section.append(
        prototypeRow(data, w, j, (next) =>
          draw(next, w.id, null, "Prototype orders"),
        ),
      );
  if (!section.children.length)
    section.append(line(node("span", "No prototype orders yet.")));
  return section;
}
export function cadPreview(parts, eligible, run) {
  const dialog = node("dialog", "", "dev-dialog dw-dialog");
  dialog.setAttribute("aria-label", "SolidWorks preview");
  const grid = table(["Source", "SOLIDWORKS file", "Plan"]);
  const choices = new Map();
  const error = node("div");
  error.setAttribute("role", "alert");
  const create = action("Create SOLIDWORKS files", async () => {
    const items = Array.from(choices)
      .filter(([, c]) => c.checked)
      .map(([p]) => p);
    if (!items.length) return;
    create.disabled = true;
    try {
      await run(items);
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
      create.disabled = false;
    }
  });
  const refresh = () => {
    create.disabled = ![...choices.values()].some((c) => c.checked);
  };
  for (const p of parts) {
    if (p.root) continue;
    const file = filename(p);
    const source = node("span", p.ref ? p.name : draftLabel(p));
    if (
      eligible.includes(p) &&
      p.details &&
      p.name &&
      file !== "Waiting for a name"
    ) {
      const check = node("input");
      check.type = "checkbox";
      check.setAttribute("aria-label", "Create " + file);
      check.checked = !!p.cad;
      check.onchange = refresh;
      source.prepend(check);
      choices.set(p, check);
    }
    grid.add(
      source,
      file,
      p.ref
        ? "Reference existing file"
        : p.reserved || file === "Waiting for a name"
          ? "Wait for name"
          : !eligible.includes(p)
            ? "Read only"
            : p.assembly
              ? "Assembly template"
              : "Part template",
    );
  }
  refresh();
  dialog.append(
    line(
      node("h2", "SolidWorks preview"),
      action("Close", () => dialog.close()),
    ),
    node(
      "p",
      choices.size
        ? "Choose named drafts to create from SOLIDWORKS templates. No files are created until you run the downloaded job on Windows."
        : "No files are created or changed in this preview.",
    ),
    grid.area,
    error,
  );
  if (choices.size) dialog.append(create);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
