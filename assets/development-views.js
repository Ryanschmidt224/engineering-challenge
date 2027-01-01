import { node } from "./workshop-ui.js";
import { action, draftLabel, prototypeRow } from "./prototype-queue.js";
import { line, select, table, filename } from "./development-wizard.js";

export function header(w, data, past, draw) {
  const current = w.dev || 1;
  const active = past || w;
  const choices = data.spaces.map((s) => [
    s.id,
    s.name +
      (s.collection
        ? ""
        : " · " +
          draftLabel(
            s.items[0],
            s.releases.some((r) => r.version === s.items[0].version),
          )),
  ]);
  const menu = select("Design", choices, w.id, (id) => draw(data, id));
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
  const group = line(menu, revision);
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
export function cadPreview(parts) {
  const dialog = node("dialog", "", "dev-dialog dw-dialog");
  const grid = table(["Source", "SolidWorks part", "Plan"]);
  for (const p of parts) {
    if (!p.root)
      grid.add(
        draftLabel(p),
        filename(p),
        p.ref
          ? "Reference existing file"
          : p.reserved
            ? "Wait for name"
            : p.copiedFrom
              ? "Copy from " + p.copiedFrom
              : p.devRevision > 1
                ? "Copy previous geometry"
                : "From template",
      );
  }
  dialog.append(
    line(
      node("h2", "SolidWorks preview"),
      action("Close", () => dialog.close()),
    ),
    node("p", "File names only. No files are created or changed."),
    grid.area,
  );
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
