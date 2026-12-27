import { featureVisibility } from "../feature-visibility.js";
import { node } from "../workshop-ui.js";
import { icon } from "./icons.js";
import { getTeam, addTeamName, findTeamName } from "../team-client.js";
import { departmentNames, departmentName, routedTo } from "./departments.js";
import { resolveEntry } from "./workflow.js";
import { action, cell, edit, field } from "./controls.js";

const normalize = (name) =>
  name.trim().replace(/\s+/g, " ").normalize("NFKC").toLowerCase();
const keyFor = (kind) => (kind === "vendors" ? "vendor" : "assignee");

function refreshOpenSection() {
  if (document.hidden) return;
  document
    .querySelector('[data-section="manufacturing"][open]')
    ?.dispatchEvent(new Event("refresh-directory"));
}
if (typeof window !== "undefined") {
  window.addEventListener("bs-team-changed", refreshOpenSection);
  window.addEventListener("focus", refreshOpenSection);
  document.addEventListener("visibilitychange", refreshOpenSection);
}

// Keep legacy project names discoverable without registering people on read.
function previousNames(ctx, draft, key) {
  const names = new Map();
  function remember(name) {
    if (
      typeof name === "string" &&
      name.trim() &&
      name !== "__new_assignment__"
    )
      names.set(normalize(name), name.trim());
  }
  try {
    const saved = localStorage.getItem(
      "bs-manufacturing-assignments:" + ctx.projectId + ":" + key,
    );
    const values = JSON.parse(saved || "[]");
    if (Array.isArray(values)) values.forEach(remember);
  } catch {}
  for (const item of ctx.client.state?.items || [])
    for (const op of item.fields?.manufacturing?.operations || [])
      remember(op[key]);
  for (const op of draft.plan.operations) remember(op[key]);
  return [...names.values()];
}

export function assignmentDirectory(section, ctx, draft, onRefresh) {
  let team,
    generation = 0;
  const directory = {
    saving: false,
    async add(kind, name) {
      directory.saving = true;
      draft.update();
      try {
        return await addTeamName(kind, name);
      } finally {
        directory.saving = false;
        draft.update();
      }
    },
    async refresh() {
      const { team: people, purchasing } = featureVisibility();
      if (!people && !purchasing) return;
      const request = ++generation;
      try {
        const latest = await getTeam();
        if (request !== generation) return;
        team = latest;
      } catch {
        if (request !== generation) return;
        ctx.notify(
          "Could not load the team. Reopen Manufacturing to try again.",
        );
      }
      for (const input of section.querySelectorAll(".mfg-name"))
        input.dispatchEvent(new Event("directory-loaded"));
      onRefresh();
    },
    current(kind, op) {
      const key = keyFor(kind);
      const entries = team?.[kind] || [];
      let person = resolveEntry(entries, op[key + "Id"], op[key]);
      // A setup may still be open in another tab when a person is archived.
      // Follow their handoff for active work only. Never rewrite the draft here.
      if (kind === "people" && op.progress?.stage !== "completed") {
        const seen = new Set();
        while (
          person?.archived &&
          person.transferredTo &&
          !seen.has(person.id)
        ) {
          seen.add(person.id);
          person = entries.find((p) => p.id === person.transferredTo);
        }
      }
      return person;
    },
    blocker(op) {
      const person = directory.current("people", op);
      if (!op.assignee || (team && (!person || person.archived)))
        return "Needs assignee";
      if (op.source !== "outside") return "";
      const vendor = directory.current("vendors", op);
      if (
        !op.vendor ||
        (op.vendorId && team && !vendor) ||
        (vendor?.archived && !op.progress)
      )
        return "Needs vendor";
      return "";
    },
    choices(kind) {
      const entries = (team?.[kind] || []).filter((entry) => !entry.archived);
      // One-off vendors belong to their operation, never to the OSV list.
      if (kind === "people")
        for (const name of previousNames(ctx, draft, keyFor(kind)))
          if (!findTeamName(team, kind, name)) entries.push({ name });
      return entries.sort((a, b) => a.name.localeCompare(b.name));
    },
  };
  section.addEventListener("toggle", () => {
    if (section.open) directory.refresh();
  });
  section.addEventListener("refresh-directory", directory.refresh);
  return directory;
}

function enterName({ directory, panel, kind, initial, max, commit, restore }) {
  const vendor = kind === "vendors";
  const department = kind === "departments";
  const group = edit(node("div", "", "mfg-grid mfg-name-row"));
  group.setAttribute("role", "group");
  group.setAttribute(
    "aria-label",
    department ? "Enter department" : "Enter new name",
  );
  const label = department
    ? "Department name"
    : vendor
      ? "Vendor name"
      : "Person name";
  const input = field(label, initial, null, { max, required: true });
  input.autocomplete = "off";
  input.placeholder = label;
  const message = node("span", "", "mfg-name-error");
  message.setAttribute("role", "alert");
  const saveText = department
    ? "Assign department"
    : vendor
      ? "Save vendor"
      : "Save and assign";
  const save = action(saveText, submit);
  const cancel = action("Cancel", dismiss);
  const fields = node("div", "", "mfg-name-fields");
  fields.append(input, save, cancel, message);
  group.append(node("span", label), fields);
  if (vendor) group.classList.add("mfg-vendor-row");

  function removeEditor() {
    // Removing the focused input can synchronously fire focusout.
    group.removeEventListener("focusout", leaveEditor);
    group.remove();
  }
  function leaveEditor(event) {
    if (!directory.saving && !group.contains(event.relatedTarget))
      removeEditor();
  }
  function dismiss() {
    if (directory.saving) return;
    removeEditor();
    restore();
  }
  async function submit() {
    if (directory.saving) return;
    if (!input.value.trim()) {
      message.textContent = "Enter a name.";
      input.focus();
      return;
    }
    group.setAttribute("aria-busy", "true");
    save.textContent = "Saving…";
    try {
      // Departments are queue names attached to an operation. They do not
      // create people, credentials or directory memberships.
      const entry = department
        ? { name: departmentName(input.value), department: true }
        : await directory.add(kind, input.value.trim());
      if (!group.isConnected) return;
      removeEditor();
      commit(entry);
      if (!department) directory.refresh();
      restore();
    } catch (error) {
      group.removeAttribute("aria-busy");
      save.textContent = saveText;
      message.textContent = error.message;
      input.focus();
    }
  }
  group.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      submit();
    }
  });
  // Keep focus in the group when the browser doesn't focus a clicked button.
  fields.addEventListener("mousedown", (event) => {
    if (event.target.closest("button")) event.preventDefault();
  });
  group.addEventListener("focusout", leaveEditor);
  panel.replaceChildren(group);
  input.focus();
}

// A setup workbook and a shop queue can each have their own scroll area.
// Use the browser's top layer so neither can clip the list or be pushed down
// by it. On a phone the keyboard can leave more space above the field.
function anchorMenu(input, menu, close) {
  const viewport = window.visualViewport;
  const listeners = new AbortController();
  const { signal } = listeners;
  function place(event) {
    if (event?.target === menu) return;
    const box = input.getBoundingClientRect();
    if (!box.width || input.disabled) return close();
    const left = viewport?.offsetLeft || 0;
    const top = viewport?.offsetTop || 0;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    const below = top + height - box.bottom - 12;
    const above = box.top - top - 12;
    const flip = below < 170 && above > below;
    const size = Math.min(width - 16, Math.max(box.width, 248));
    menu.style.width = size + "px";
    menu.style.left =
      Math.max(left + 8, Math.min(box.left, left + width - size - 8)) + "px";
    menu.style.maxHeight =
      Math.max(80, Math.min(286, flip ? above : below)) + "px";
    menu.style.top = (flip ? box.top - 4 : box.bottom + 4) + "px";
    menu.style.transform = flip ? "translateY(-100%)" : "";
  }
  input.parentNode.append(menu);
  menu.showPopover?.();
  const observer = new ResizeObserver(place);
  observer.observe(input);
  window.addEventListener("scroll", place, { capture: true, signal });
  window.addEventListener("resize", place, { signal });
  viewport?.addEventListener("scroll", place, { signal });
  viewport?.addEventListener("resize", place, { signal });
  place();
  return () => {
    observer.disconnect();
    listeners.abort();
    menu.remove();
  };
}

function personPicker(input, list, { close, open, clear }) {
  const field = edit(node("div", "", "mfg-assignee-input"));
  const menu = node("div", "", "mfg-assignee-menu");
  const empty = node("div", "No matching people or departments.", "mfg-empty");
  empty.setAttribute("role", "status");
  menu.popover = "manual";
  menu.append(empty, list);
  const reset = action("", () => {
    clear();
    input.focus({ preventScroll: true });
    input.select();
  });
  reset.append(icon("close"));
  const toggle = action("", () => {
    const show = !detach || searching;
    close();
    input.focus({ preventScroll: true });
    input.select();
    if (show) open();
  });
  toggle.append(icon("down"));
  toggle.setAttribute("aria-haspopup", "listbox");
  for (const button of [reset, toggle]) {
    button.tabIndex = -1;
    button.addEventListener("mousedown", (event) => event.preventDefault());
  }
  input.replaceWith(field);
  field.append(input, reset, toggle);
  let detach,
    searching = false;
  return {
    update(typed) {
      searching = typed;
      reset.hidden = !input.value && !typed;
      reset.setAttribute(
        "aria-label",
        typed ? "Cancel search" : "Clear assignment",
      );
      toggle.setAttribute("aria-expanded", String(!!detach));
      toggle.setAttribute(
        "aria-label",
        detach && !typed ? "Close choices" : "Show all choices",
      );
    },
    show(noMatches) {
      empty.hidden = !noMatches;
      menu.scrollTop = 0;
      detach ??= anchorMenu(input, menu, close);
    },
    hide() {
      detach?.();
      detach = null;
    },
    visible: () => !!detach,
  };
}

export function assignmentCell(
  directory,
  op,
  kind,
  changed,
  { panel, steps, preview },
) {
  const key = keyFor(kind),
    id = key + "Id";
  const vendor = kind === "vendors";
  const label = vendor ? "Vendor name" : "Assigned to";
  const max = vendor ? 180 : 80;
  const input = field(label, "", null, { max, disabled: !!op.progress });
  const root = cell(label, input),
    reading = root.lastElementChild;
  root.classList.add("mfg-assignment");
  reading.removeAttribute("title");
  input.className = "mfg-name";
  input.autocomplete = "off";
  input.placeholder = vendor ? "Type a vendor name" : "Person or department";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");

  const list = node("div", "", "mfg-options");
  list.id = "mfg-names-" + crypto.randomUUID();
  list.setAttribute("role", "listbox");
  list.setAttribute(
    "aria-label",
    vendor ? "Outside vendors" : "People and departments",
  );
  let choices = [],
    query = "",
    active = -1,
    typed = false;
  const strip =
    vendor && edit(node("div", "", "mfg-grid mfg-name-row mfg-vendor-row"));
  const visible = () =>
    vendor ? strip.parentNode === panel : picker.visible();
  const picker = vendor
    ? null
    : personPicker(input, list, {
        open,
        close,
        clear: () => (typed ? close() : commit(null)),
      });
  if (vendor) {
    const dismiss = action("", close);
    dismiss.setAttribute("aria-label", "Cancel change");
    dismiss.tabIndex = -1;
    dismiss.append(icon("close"));
    strip.append(node("span", "Vendor"), list, dismiss);
  }
  function loadChoices() {
    choices = directory.choices(kind);
    if (!vendor)
      choices = choices.concat(
        departmentNames(choices, steps).map((name) => ({
          name,
          department: true,
        })),
      );
  }
  function display() {
    const entry = directory.current(kind, op);
    const name = vendor
      ? entry?.name || op.vendor || ""
      : op.department
        ? routedTo(op, entry)
        : entry?.name || op.assignee || "";
    if (!typed && input.value !== name) input.value = name;
    picker?.update(typed);
    reading.textContent = name || (vendor ? "No vendor" : "Unassigned");
    root.classList.toggle("mfg-archived", !!entry?.archived);
  }
  function close() {
    if (picker) picker.hide();
    else strip.remove();
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-controls");
    input.setAttribute("aria-expanded", "false");
    active = -1;
    typed = false;
    display();
    preview?.();
  }
  function commit(entry) {
    if (input.disabled || op.progress || directory.saving || !root.isConnected)
      return;
    const dept = entry?.department ? entry.name : "";
    const name = dept ? "" : entry?.name || "";
    const dirty =
      op[id] !== entry?.id ||
      (op[key] || "") !== name ||
      (!vendor && (op.department || "") !== dept);
    if (dirty) {
      op[key] = name;
      if (entry?.id) op[id] = entry.id;
      else delete op[id];
      if (!vendor) {
        if (dept) op.department = dept;
        else delete op.department;
      }
    }
    close();
    if (dirty) changed();
  }
  // Former names and second words must not send a job to someone
  // the operator cannot see in the filtered list. Vendor aliases remain valid.
  function names(entry) {
    return vendor ? [entry.name, ...(entry.aliases || [])] : [entry.name];
  }
  function exact() {
    return choices.filter((entry) =>
      names(entry).some((value) => normalize(value) === query),
    );
  }
  function typedVendor() {
    const match = exact()[0];
    commit(match || (query ? { name: input.value.trim() } : null));
  }
  function create(initial, type = kind) {
    close();
    enterName({
      directory,
      panel,
      kind: type,
      initial,
      max,
      commit,
      restore: () => input.focus({ preventScroll: true }),
    });
  }
  function activate(index, scroll = false) {
    active = index;
    Array.from(list.children).forEach((item, i) =>
      item.setAttribute("aria-selected", String(i === index)),
    );
    const option = list.children[index];
    if (!option) input.removeAttribute("aria-activedescendant");
    else {
      input.setAttribute("aria-activedescendant", option.id);
      if (scroll) option.scrollIntoView({ block: "nearest" });
    }
  }
  function suggest() {
    query = typed ? normalize(input.value) : "";
    const matches = choices.filter((entry) =>
      names(entry).some((value) =>
        vendor
          ? normalize(value).includes(query)
          : normalize(value).startsWith(query),
      ),
    );
    const rank = (entry) => {
      const name = normalize(entry.name);
      if (name === query || (!query && name === normalize(input.value)))
        return 0;
      return name.startsWith(query) ? 1 : 2;
    };
    matches.sort((a, b) => rank(a) - rank(b));
    list.replaceChildren();
    function option(text, choose, entry) {
      const item = node("div", text);
      item.setAttribute("role", "option");
      item.id = list.id + "-" + list.childElementCount;
      if (picker) {
        if (entry) {
          const name = node("span");
          name.append(
            node("strong", entry.name.slice(0, query.length)),
            entry.name.slice(query.length),
          );
          const detail = entry.department
            ? "Department"
            : entry.departments?.join(", ");
          item.setAttribute("aria-label", text);
          item.replaceChildren(
            icon(entry.department ? "layers" : "person"),
            name,
          );
          if (detail) item.append(node("small", detail));
        } else item.classList.add("mfg-assignee-action");
        const index = list.childElementCount;
        item.addEventListener("pointermove", (event) => {
          if (event.pointerType === "mouse" && index !== active)
            activate(index);
        });
      }
      item.addEventListener("click", choose);
      list.append(item);
    }
    for (const entry of matches)
      option(
        entry.name + (entry.department ? " (department)" : ""),
        () =>
          entry.id || entry.department ? commit(entry) : create(entry.name),
        entry,
      );
    if (vendor) {
      if (query && !exact().length) {
        option("Use “" + input.value.trim() + "” once", typedVendor);
        if (directory.add)
          option("Save as vendor…", () => create(input.value.trim()));
      } else if (!query && op.vendor)
        option("Clear vendor", () => commit(null));
    } else {
      if (!query && (op.assignee || op.department))
        option("Unassign", () => commit(null));
      if (directory.add && (!query || !matches.length))
        option("Enter new name…", () =>
          create(typed ? input.value.trim() : ""),
        );
      // Keep ordinary searches to prefix matches. The full list still
      // allows a new queue whose name is a prefix of an existing one.
      if (!query) option("Enter department…", () => create("", "departments"));
      else if (!matches.length) {
        try {
          const name = departmentName(input.value);
          option("Assign to department “" + name + "”", () =>
            commit({ name, department: true }),
          );
        } catch {
          // Invalid department names can still be searched as person names.
        }
      }
    }
    if (picker) {
      picker.show(!matches.length);
      picker.update(typed);
    } else if (!visible()) panel.replaceChildren(strip);
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "true");
    // Erasing an assignment shows all choices. Keep the cursor off the
    // first person until the operator deliberately moves to a choice.
    activate(picker && matches.length && (!typed || query) ? 0 : -1);
    list.scrollTop = 0;
  }
  function open() {
    if (visible()) return;
    loadChoices();
    suggest();
  }
  input.addEventListener("directory-loaded", () => {
    display();
    if (visible()) {
      loadChoices();
      suggest();
    }
  });
  input.addEventListener("focus", () => input.select());
  input.addEventListener("click", () => {
    if (!visible()) input.select();
  });
  input.addEventListener("input", () => {
    typed = true;
    preview?.(input.value);
    if (visible()) suggest();
    else open();
  });
  (strip || list).addEventListener("mousedown", (event) =>
    event.preventDefault(),
  );
  // Partial person searches never reassign work. Vendor text can stand alone.
  input.addEventListener("blur", () => {
    if (!typed) return close();
    if (vendor) return typedVendor();
    const matches = exact();
    if (!query) commit(null);
    else if (matches.length === 1 && (matches[0].id || matches[0].department))
      commit(matches[0]);
    else close();
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const { key } = event;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const opened = !visible();
      open();
      if (picker && opened && key === "ArrowDown") return;
      const n = list.children.length;
      if (!n) return;
      activate(
        key === "ArrowDown" ? (active + 1) % n : (active > 0 ? active : n) - 1,
        true,
      );
    } else if (key === "Escape" && visible()) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (key === "Enter" && visible()) {
      event.preventDefault();
      if (active >= 0) list.children[active].click();
      else if (vendor && typed) typedVendor();
      else if (typed && !query) commit(null);
      // A failed lookup must not create a department just by pressing Enter.
      else if (!query) close();
    }
  });
  display();
  return root;
}
