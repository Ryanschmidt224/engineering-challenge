// Pass one assigned operation's released instructions to My Work. A work
// order never grants team accounts general access to the part or its files.
export function taskSetup(op, templates = []) {
  if (!op || op.reviewHold || op.awaitingApproval) return;
  const used = new Set();
  function copy({ id, title, details = [] }) {
    const visible = [];
    for (const d of details) {
      if (d.kind === "instructions") used.add(d.value);
      else if (!["procedure", "tool", "fixture"].includes(d.kind)) continue;
      const entry = { id: d.id, kind: d.kind, value: d.value };
      if (d.kind === "procedure") {
        if (d.title) entry.title = d.title;
        if (d.checklistNote) entry.checklistNote = d.checklistNote;
      }
      visible.push(entry);
    }
    return { id, title, details: visible };
  }
  const operation = copy(op);
  operation.setups = (op.setups || []).map(copy);
  if (!operation.details.length && !operation.setups.length) return;
  return {
    operations: [operation],
    templates: templates
      .filter((t) => used.has(t.id))
      .map(({ id, name, text }) => ({ id, name, text })),
  };
}
