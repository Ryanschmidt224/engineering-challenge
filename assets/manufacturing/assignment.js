import { node } from "../workshop-ui.js";
import { dialogForm } from "../dialog-form.js";
import { getTeam, addTeamName, findTeamName } from "../team-client.js";
import { resolveEntry } from "./workflow.js";
import { cell, field } from "./controls.js";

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
    async refresh() {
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
      return resolveEntry(team?.[kind] || [], op[key + "Id"], op[key]);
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

function enterName(kind, initial, max, commit, onClose) {
  const label = kind === "vendors" ? "Vendor name" : "Person name";
  const input = field(label, initial, null, { max, required: true });
  input.className = "field ui-control";
  const form = dialogForm({
    ui: window.BSUI,
    onClose,
    title: "Enter new name",
    description:
      kind === "vendors"
        ? "Save this vendor in Website settings for future orders."
        : "Save this person in Website settings and assign the operation to them.",
    submitLabel: kind === "vendors" ? "Save vendor" : "Save and assign",
    async onSubmit() {
      if (!input.value.trim()) throw Error("Enter a name.");
      commit(await addTeamName(kind, input.value.trim()));
    },
  });
  const caption = node("label", label, "bs-dialog-field");
  caption.append(input);
  form.body.append(caption);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      form.submit.click();
    }
  });
  form.open();
}

export function assignmentCell(directory, op, kind, changed) {
  const key = keyFor(kind),
    id = key + "Id";
  const vendor = kind === "vendors";
  const label = vendor ? "Vendor name" : "Assigned to";
  const max = vendor ? 180 : 120;
  const input = field(label, "", null, { max, disabled: !!op.progress });
  const root = cell(label, input),
    reading = root.lastElementChild;
  const list = node("div", "", "mfg-options");
  root.classList.add("mfg-assignment");
  reading.removeAttribute("title");
  input.className = "mfg-name";
  input.autocomplete = "off";
  input.placeholder = vendor ? "Vendor name" : "Person name";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  list.id = "mfg-names-" + crypto.randomUUID();
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", vendor ? "Vendors" : "People");
  list.hidden = true;
  input.setAttribute("aria-controls", list.id);
  root.append(list);
  let choices = [],
    query = "",
    active = -1,
    typed = false;
  function display() {
    const entry = directory.current(kind, op);
    const name = entry?.name || op[key] || "";
    if (!typed && input.value !== name) input.value = name;
    reading.textContent = name || (vendor ? "No vendor" : "Unassigned");
    root.classList.toggle("mfg-archived", !!entry?.archived);
  }
  function close() {
    list.hidden = true;
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
    active = -1;
    typed = false;
    display();
  }
  function commit(entry) {
    if (op[id] !== entry?.id || (op[key] || "") !== (entry?.name || "")) {
      op[key] = entry?.name || "";
      if (entry) op[id] = entry.id;
      else delete op[id];
      changed();
    }
    close();
  }
  function create(initial) {
    close();
    enterName(
      kind,
      initial,
      max,
      (entry) => {
        commit(entry);
        directory.refresh();
      },
      // The dialog's close event is queued. If focus has already returned
      // and the user started another search, leave that search intact.
      () => {
        if (!typed) close();
      },
    );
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
      option(entry.name, () => (entry.id ? commit(entry) : create(entry.name)));
    if (op[key] && !query)
      option(vendor ? "Clear vendor" : "Unassign", () => commit(null));
    option("Enter new name…", () => create(typed ? input.value.trim() : ""));
    list.hidden = false;
    list.classList.toggle(
      "mfg-align-end",
      input.getBoundingClientRect().left > innerWidth / 2,
    );
    input.setAttribute("aria-expanded", "true");
    activate(-1);
    list.scrollTop = 0;
  }
  function open() {
    if (!list.hidden) return;
    choices = directory.choices(kind);
    suggest();
  }
  // A partial query never changes the plan. Only a selection, an exact
  // directory match or deliberately clearing an existing value commits.
  input.addEventListener("directory-loaded", () => {
    display();
    if (!list.hidden) {
      choices = directory.choices(kind);
      suggest();
    }
  });
  input.addEventListener("focus", () => {
    input.select();
    open();
  });
  input.addEventListener("click", open);
  input.addEventListener("input", () => {
    typed = true;
    if (list.hidden) open();
    else suggest();
  });
  list.addEventListener("mousedown", (event) => event.preventDefault());
  input.addEventListener("blur", () => {
    const match = choices.find(
      (entry) => entry.id && normalize(entry.name) === query,
    );
    if (typed && (!query || match)) commit(match);
    else close();
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const { key } = event;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      open();
      const n = list.children.length;
      activate(
        key === "ArrowDown" ? (active + 1) % n : (active > 0 ? active : n) - 1,
        true,
      );
    } else if (key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (key === "Enter" && !list.hidden) {
      event.preventDefault();
      if (active >= 0) list.children[active].click();
      else if (typed && query) list.firstElementChild.click();
      else if (typed) commit(null);
      else close();
    }
  });
  display();
  return root;
}
