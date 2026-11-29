import { node } from "../workshop-ui.js";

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
  return step.entries
    .filter((entry) => !entry.parentId)
    .flatMap((entry) => [
      entry,
      ...step.entries.filter((child) => child.parentId === entry.id),
    ]);
}
export function renderChecklist(pane, steps, checked, toggle) {
  pane.classList.add("lab-checklist-pane");
  for (const [index, step] of steps.entries()) {
    const group = node("section", "", "lab-checklist-step"),
      tasks = checklistTasks(step),
      done = tasks.filter((task) => checked.has(task.id)).length;
    const row = node("label", "", "lab-checklist-row lab-checklist-heading"),
      input = node("input"),
      copy = node("span", "", "lab-checklist-copy");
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
    copy.append(node("strong", String(index + 1) + ". " + step.title));
    if (step.text) copy.append(node("span", step.text, "lab-checklist-detail"));
    row.append(input, copy);
    if (input.checked) row.classList.add("lab-checklist-done");
    group.append(row);
    for (const entry of checklistEntries(step)) {
      const line = node("label", "", "lab-checklist-row lab-checklist-entry"),
        body = node("span", "", "lab-checklist-copy");
      if (entry.parentId) line.classList.add("lab-checklist-nested");
      if (entry.type !== "Note") {
        const box = node("input");
        box.type = "checkbox";
        box.checked = checked.has(entry.id);
        box.dataset.pageRead = "";
        box.dataset.checkId = entry.id;
        box.setAttribute("aria-label", "Complete entry: " + entry.title);
        box.onchange = () => toggle([entry.id], box.checked, step.id, entry.id);
        line.append(box);
        if (box.checked) line.classList.add("lab-checklist-done");
      } else line.classList.add("lab-checklist-note");
      body.append(node("span", entry.title, "lab-checklist-title"));
      if (entry.text)
        body.append(node("span", entry.text, "lab-checklist-detail"));
      line.append(body);
      group.append(line);
    }
    pane.append(group);
  }
}
