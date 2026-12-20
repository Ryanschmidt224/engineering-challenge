import { node } from "./workshop-ui.js";
import { departmentInput } from "./manufacturing/department-input.js";
import { inDepartment } from "./manufacturing/departments.js";
const { button } = window.BSUI;

// Typing narrows the rows immediately. Selecting an option pins the exact
// identifier so similar names and renamed people stay distinct.
export function taskFilter(input, render) {
  const pop = node("div", "", "tasks-options");
  const all = input.placeholder;
  pop.hidden = true;
  pop.id = input.id + "-options";
  pop.setAttribute("role", "listbox");
  pop.setAttribute("aria-label", input.labels[0].textContent);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", pop.id);
  input.setAttribute("aria-expanded", "false");
  let choices = [],
    selected = "",
    active = -1;
  const lower = (value) => value.toLocaleLowerCase().trim();
  const matches = (label) => lower(label).includes(lower(input.value));
  function close() {
    pop.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }
  function choose(id) {
    selected = id;
    input.value = choices.find((row) => row[0] === id)?.[1] || "";
    close();
    render();
  }
  function open() {
    active = -1;
    pop.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    for (const [id, label] of [["", all], ...choices]) {
      if (!selected && !matches(label)) continue;
      const option = node("div", label);
      option.id = pop.id + "-" + pop.childElementCount;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(selected === id));
      option.onmousedown = (e) => e.preventDefault();
      option.onclick = () => choose(id);
      pop.append(option);
    }
    pop.hidden = !pop.childElementCount;
    input.setAttribute("aria-expanded", String(!pop.hidden));
  }
  input.onfocus = () => {
    input.select();
    open();
  };
  input.onclick = () => {
    if (pop.hidden) open();
  };
  input.onblur = close;
  input.oninput = () => {
    selected = "";
    if (input.value) open();
    else close();
    render();
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape" && !pop.hidden) {
      e.preventDefault();
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    if (pop.hidden) open();
    if (!pop.childElementCount) return;
    e.preventDefault();
    const items = Array.from(pop.children);
    if (e.key === "Enter") {
      items[Math.max(0, active)].click();
      return;
    }
    const dir = e.key === "ArrowDown" ? 1 : -1;
    active =
      active < 0
        ? dir === 1
          ? 0
          : items.length - 1
        : (active + dir + items.length) % items.length;
    for (const [i, item] of items.entries())
      item.setAttribute("aria-selected", String(i === active));
    input.setAttribute("aria-activedescendant", items[active].id);
    items[active].scrollIntoView({ block: "nearest" });
  };
  const toggle = button(
    "",
    () => {
      if (!pop.hidden) close();
      else {
        input.focus();
        open();
      }
    },
    { variant: "quiet" },
  );
  toggle.setAttribute("aria-label", "Choose " + input.id);
  toggle.tabIndex = -1;
  toggle.onmousedown = (e) => e.preventDefault();
  input.after(toggle, pop);
  return {
    set(options, initial) {
      choices = options;
      if (initial !== undefined || selected) {
        const item = choices.find(([id]) => id === (initial ?? selected));
        selected = item?.[0] || "";
        input.value = item?.[1] || "";
      }
      if (!pop.hidden) open();
    },
    clear() {
      selected = input.value = "";
      close();
    },
    get selectedId() {
      return selected === "unassigned" ? "" : selected;
    },
    get active() {
      return !!input.value;
    },
    matches(id) {
      return selected
        ? selected === id
        : !input.value ||
            choices.some(([key, label]) => id === key && matches(label));
    },
  };
}

export function editAssignment(data, task, row, update) {
  const form = node("form", "", "tasks-assign");
  form.setAttribute("aria-label", "Assign " + task.title);
  const department = departmentInput(
    form,
    task.department,
    data.people,
    data.tasks,
  );
  department.className = "ui-control";
  const person = node("select", "", "ui-control");
  person.setAttribute("aria-label", "Assignment person");
  function options(id) {
    const team = data.people.filter((p) => !p.archived);
    const preferred = team.filter((p) => inDepartment(p, department.value));
    const choices = preferred.length
      ? [...preferred, ...team.filter((p) => !preferred.includes(p))]
      : team;
    person.replaceChildren(
      new Option("Unassigned", ""),
      ...choices.map((p) => new Option(p.name, p.id)),
    );
    if (choices.some((p) => p.id === id)) person.value = id;
  }
  options(task.assigneeId);
  department.oninput = () => options(person.value);
  const label = (name, control) => {
    const root = node("label", name);
    root.append(control);
    return root;
  };
  const direct = button("Direct to person", () => {
    department.value = "";
    options(person.value);
    sync();
  });
  const via = button("Through department", () => {
    if (!viaDept) person.value = "";
    sync(true);
    department.focus();
  });
  const route = node("div", "", "tasks-route");
  route.setAttribute("role", "group");
  route.setAttribute("aria-label", "Assignment route");
  route.append(direct, via);
  const deptLabel = label("Department", department);
  const save = button("Save assignment", null, { variant: "primary" });
  save.type = "submit";
  const cancel = button("Cancel", () => form.remove());
  const summary = node("span");
  let viaDept = !!task.department;
  function sync(through = false) {
    viaDept = through || !!department.value;
    direct.setAttribute("aria-pressed", String(!viaDept));
    via.setAttribute("aria-pressed", String(viaDept));
    deptLabel.hidden = !viaDept;
    department.required = viaDept;
    person.disabled = viaDept && !department.value.trim();
    summary.textContent =
      viaDept && !person.value && department.value.trim()
        ? department.value.trim() + " queue"
        : "";
  }
  person.onchange = () => sync(viaDept);
  department.addEventListener("input", () => sync(true));
  form.append(route, deptLabel, label("Person", person), summary, cancel, save);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (viaDept && !department.value.trim()) return department.focus();
    update({
      ...task,
      action: "assign",
      department: department.value.trim(),
      assigneeId: person.value,
    });
  };
  form.onkeydown = (e) => {
    if (e.key === "Escape") form.remove();
  };
  row.closest("ul").querySelector(".tasks-assign")?.remove();
  row.append(form);
  sync();
  (viaDept ? department : person).focus();
}
