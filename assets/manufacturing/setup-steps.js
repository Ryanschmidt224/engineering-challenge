import { featureVisibility } from "../feature-visibility.js";

// Shape saved operation details for the same checklist renderer used by
// assembly instructions. IDs are scoped because copied and legacy setups can
// contain details with the same local ID in different groups.
export function setupSteps(operations, templates = []) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  return operations.map((op) => {
    const entries = [];
    function group(source, parentId = null) {
      for (const d of source.details || []) {
        const row = {
          id: (parentId || op.id) + "/" + d.id,
          parentId,
          source,
          detail: d,
        };
        if (d.kind === "procedure") {
          row.title = d.title || "Instructions";
          row.checklistNote =
            d.checklistNote ||
            (!d.title && d.value.length <= 50 ? d.value : "");
          row.detailedNote = d.value;
        } else if (d.kind === "instructions") {
          const t = byId.get(d.value);
          row.title = t?.name || "Instructions";
          row.detailedNote = t?.text || "Template unavailable";
          row.photos = d.photoIds;
        } else if (d.kind === "fixture" || d.kind === "tool") {
          row.title = d.kind === "tool" ? "Tool" : "Fixture";
          row.checklistNote = d.value;
        } else {
          row.type = "Note";
          if (d.kind === "note") {
            row.title = "Note";
            if (d.value.length <= 50) row.checklistNote = d.value;
            else row.detailedNote = d.value;
          } else if (d.kind === "document") {
            row.title = d.name || "Document";
            row.url = d.value;
          } else if (d.kind === "photo") {
            row.title = "Setup photo";
            row.photos = [d.value];
          } else continue;
        }
        entries.push(row);
      }
    }
    group(op);
    for (const [i, s] of (op.setups || []).entries()) {
      const id = op.id + "/" + s.id + "/setup";
      const name = "Setup " + (i + 1) + (s.title ? " · " + s.title : "");
      const setup = { id, title: name, source: s, setup: true };
      entries.push(setup);
      group(s, id);
      // Child tasks already count toward the operation total.
      if (entries.some((e) => e.parentId === id && e.type !== "Note"))
        setup.type = "Note";
    }
    return {
      id: op.id,
      title: op.title || "Operation",
      checklistNote: featureVisibility().team
        ? op.assignee || op.department || ""
        : "",
      source: op,
      entries,
    };
  });
}
