import { node } from "../workshop-ui.js";
import { instructionNotes } from "./model.js";

export function checklistTasks(step) {
  const entries = step.entries.filter((entry) => entry.type !== "Note");
  return entries.length ? entries : [{ id: step.id, title: step.title }];
}
export function checklistProgress(steps, checked) {
  const tasks = steps.flatMap(checklistTasks);
  return {
    done: tasks.filter((task) => checked.has(task.id)).length,
    total: tasks.length,
  };
}
export function checklistEntries(step) {
  const ordered = [];
  const visit = (parent) => {
    for (const entry of step.entries.filter(
      (e) => (e.parentId || null) === parent,
    )) {
      ordered.push(entry);
      visit(entry.id);
    }
  };
  visit(null);
  return ordered;
}
export function checklistExtras(item) {
  const labels = [];
  if (instructionNotes(item).detailedNote.trim()) labels.push("Details");
  const photos = item.photos?.length || 0;
  if (photos) labels.push(photos + (photos === 1 ? " photo" : " photos"));
  return labels.join(" · ");
}
function itemCopy(host, item, title, open) {
  const link = node("button", title, "wi-checklist-title"),
    note = instructionNotes(item).checklistNote,
    extras = checklistExtras(item);
  link.type = "button";
  link.dataset.pageRead = "";
  link.dataset.detailId = item.id;
  link.setAttribute("aria-label", "Open detailed instructions: " + item.title);
  link.onclick = open;
  host.append(link);
  if (note) host.append(node("span", note, "wi-checklist-detail"));
  if (extras) {
    const indicator = node("span", extras, "wi-checklist-extras");
    indicator.title = "Available in Detailed";
    host.append(indicator);
    link.setAttribute("aria-description", "Available in Detailed: " + extras);
  }
}
export function renderChecklist(pane, steps, checked, toggle, openDetails) {
  pane.classList.add("wi-checklist-pane");
  for (const [index, step] of steps.entries()) {
    const group = node("section", "", "wi-checklist-step"),
      tasks = checklistTasks(step),
      done = tasks.filter((task) => checked.has(task.id)).length;
    const row = node("div", "", "wi-checklist-row wi-checklist-heading"),
      input = node("input"),
      copy = node("span", "", "wi-checklist-copy");
    input.type = "checkbox";
    input.checked = done === tasks.length;
    input.indeterminate = done > 0 && done < tasks.length;
    input.dataset.pageRead = "";
    input.dataset.checkId = step.id;
    input.setAttribute("aria-label", "Complete step: " + step.title);
    input.onchange = () =>
      toggle(
        tasks.map((task) => task.id),
        input.checked,
        step.id,
        step.id,
      );
    itemCopy(copy, step, String(index + 1) + ". " + step.title, () =>
      openDetails(step.id),
    );
    row.append(input, copy);
    if (input.checked) row.classList.add("wi-checklist-done");
    group.append(row);
    for (const entry of checklistEntries(step)) {
      const line = node("div", "", "wi-checklist-row wi-checklist-entry"),
        body = node("span", "", "wi-checklist-copy");
      if (entry.parentId) line.classList.add("wi-checklist-nested");
      if (entry.type !== "Note") {
        const box = node("input");
        box.type = "checkbox";
        box.checked = checked.has(entry.id);
        box.dataset.pageRead = "";
        box.dataset.checkId = entry.id;
        box.setAttribute("aria-label", "Complete entry: " + entry.title);
        box.onchange = () => toggle([entry.id], box.checked, step.id, entry.id);
        line.append(box);
        if (box.checked) line.classList.add("wi-checklist-done");
      } else line.classList.add("wi-checklist-note");
      itemCopy(body, entry, entry.title, () => openDetails(step.id, entry.id));
      line.append(body);
      group.append(line);
    }
    pane.append(group);
  }
}
