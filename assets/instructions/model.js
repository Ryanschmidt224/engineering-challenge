export function instructionNotes(item = {}) {
  return {
    checklistNote: item.checklistNote ?? item.text ?? "",
    detailedNote: item.detailedNote ?? "",
  };
}
export function moveStep(data, source, target, after = false) {
  const from = data.steps.findIndex((s) => s.id === source),
    to = data.steps.findIndex((s) => s.id === target);
  if (from < 0 || to < 0 || source === target) return false;
  const [step] = data.steps.splice(from, 1);
  data.steps.splice(
    data.steps.findIndex((s) => s.id === target) + (after ? 1 : 0),
    0,
    step,
  );
  return true;
}
export function moveEntry(
  data,
  source,
  targetStep,
  targetEntry = null,
  after = false,
) {
  const owner = data.steps.find((s) => s.entries.some((e) => e.id === source)),
    destination = data.steps.find((s) => s.id === targetStep);
  if (!owner || !destination || source === targetEntry) return false;
  const entry = owner.entries.find((e) => e.id === source),
    children = owner.entries.filter((e) => e.parentId === source);
  const target = destination.entries.find((e) => e.id === targetEntry);
  if (
    target &&
    (target.parentId === source ||
      children.some((e) => e.id === target.parentId))
  )
    return false;
  const parentId = target?.parentId || null;
  if (parentId && children.length) return false;
  owner.entries = owner.entries.filter(
    (e) => e.id !== source && !children.some((c) => c.id === e.id),
  );
  entry.parentId = parentId;
  const at = target
    ? destination.entries.findIndex((e) => e.id === target.id) + (after ? 1 : 0)
    : destination.entries.length;
  destination.entries.splice(at, 0, entry, ...children);
  return true;
}
export function setEntryParent(step, id, parentId) {
  const entry = step.entries.find((e) => e.id === id),
    parent = step.entries.find((e) => e.id === parentId);
  if (!entry) return false;
  if (
    parentId &&
    (!parent ||
      parent.parentId ||
      parent.id === id ||
      step.entries.some((e) => e.parentId === id))
  )
    return false;
  entry.parentId = parentId || null;
  return true;
}
export function instructionDraft(log) {
  return {
    title: log.title,
    detailedNote: log.learned || log.next || log.significance || "",
    sourceLogId: log.id,
  };
}
