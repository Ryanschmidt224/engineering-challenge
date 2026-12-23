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
  const group = edit(node("div", "", "mfg-grid mfg-name-row"));
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Enter new name");
  const label = vendor ? "Vendor name" : "Person name";
  const input = field(label, initial, null, { max, required: true });
  input.autocomplete = "off";
  input.placeholder = label;
  const message = node("span", "", "mfg-name-error");
  message.setAttribute("role", "alert");
  const save = action(vendor ? "Save vendor" : "Save and assign", submit);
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
      const entry = await directory.add(kind, input.value.trim());
      if (!group.isConnected) return;
      removeEditor();
      commit(entry);
      directory.refresh();
      restore();
    } catch (error) {
      group.removeAttribute("aria-busy");
      save.textContent = vendor ? "Save vendor" : "Save and assign";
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

  const strip = edit(node("div", "", "mfg-grid mfg-name-row"));
  if (vendor) strip.classList.add("mfg-vendor-row");
  const list = node("div", "", "mfg-options");
  list.id = "mfg-names-" + crypto.randomUUID();
  list.setAttribute("role", "listbox");
  list.setAttribute(
    "aria-label",
    vendor ? "Outside vendors" : "People and departments",
  );
  const dismiss = action("", close);
  dismiss.setAttribute("aria-label", "Cancel change");
  dismiss.tabIndex = -1;
  dismiss.append(icon("close"));
  const caption = vendor ? "Vendor" : "Assign to";
  strip.append(node("span", caption), list, dismiss);
  const visible = () => strip.parentNode === panel;
  let choices = [],
    query = "",
    active = -1,
    typed = false;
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
    reading.textContent = name || (vendor ? "No vendor" : "Unassigned");
    root.classList.toggle("mfg-archived", !!entry?.archived);
  }
  function close() {
    strip.remove();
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
  function exact() {
    return choices.filter((entry) =>
      [entry.name, ...(entry.aliases || [])].some(
        (value) => normalize(value) === query,
      ),
    );
  }
  function typedVendor() {
    const match = exact()[0];
    commit(match || (query ? { name: input.value.trim() } : null));
  }
  function create(initial) {
    close();
    enterName({
      directory,
      panel,
      kind,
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
      [entry.name, ...(entry.aliases || [])].some((value) =>
        normalize(value).includes(query),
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
    function option(text, choose) {
      const item = node("div", text);
      item.setAttribute("role", "option");
      item.id = list.id + "-" + list.childElementCount;
      item.addEventListener("click", choose);
      list.append(item);
    }
    for (const entry of matches)
      option(entry.name + (entry.department ? " (department)" : ""), () =>
        entry.id || entry.department ? commit(entry) : create(entry.name),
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
      if (directory.add)
        option("Enter new name…", () =>
          create(typed ? input.value.trim() : ""),
        );
      if (
        query &&
        !matches.some(
          (entry) => entry.department && normalize(entry.name) === query,
        )
      ) {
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
    if (!visible()) panel.replaceChildren(strip);
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "true");
    activate(-1);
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
    if (!vendor) open();
  });
  input.addEventListener("input", () => {
    typed = true;
    preview?.(input.value);
    if (visible()) suggest();
    else open();
  });
  strip.addEventListener("mousedown", (event) => event.preventDefault());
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
      open();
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
      else if (typed && query) list.firstElementChild?.click();
      else if (typed) commit(null);
      else close();
    }
  });
  display();
  return root;
}
