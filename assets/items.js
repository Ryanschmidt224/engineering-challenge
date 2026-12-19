import { beginActivity } from "./activity-feedback.js";
import { createProjectClient } from "./project-client.js";
import { itemNameKey, projectLabel } from "./project-identity.js";
import { genericPartNameLimit } from "./project-item-model.js";
import {
  libraryPlacement,
  placementSummary,
  projectLibraryChoice,
} from "./project-library-choice.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { initProjectSignin } from "./project-signin.js";
import { partSourceChoices } from "./project-sourcing.js";
import { requestResult } from "./request-result.js";
import { initSiteHeader } from "./site-header.js";
import { itemTypeLabel } from "./system-labels.js";
import { node, field, checkbox } from "./workshop-ui.js";

initSiteHeader();
const { button } = window.BSUI,
  client = createProjectClient(),
  endpoint = "/api/project-engine/library",
  list = document.querySelector("#items-list"),
  search = document.querySelector("#items-search"),
  usage = document.querySelector("#items-usage"),
  count = document.querySelector("#items-count"),
  empty = document.querySelector("#items-empty"),
  error = document.querySelector("#items-error"),
  create = document.querySelector("#new-item"),
  dialog = document.querySelector("#item-editor"),
  form = dialog.querySelector("form"),
  fields = form.querySelector("fieldset"),
  feedback = form.querySelector("[role=alert]"),
  submit = form.querySelector("[type=submit]"),
  cancel = form.querySelector("[type=button]"),
  signIn = initProjectSignin({
    onSignIn: () => {
      feedback.textContent = "";
      void load();
    },
  });

let items = [],
  projects = new Map();

function workspace({ projectId, itemId, occurrenceId }) {
  const params = new URLSearchParams({ project: projectId, item: itemId });
  if (occurrenceId) params.set("occurrence", occurrenceId);
  return "/project.html?" + params;
}
function revision(item) {
  const letter = revisionLetter(item.revision_level);
  return letter ? "Rev " + letter : "";
}
function projectName(use) {
  return projectLabel(projects.get(use.projectId)) || use.projectName;
}
function whereUsed(item, open) {
  if (!item.uses.length) return node("span", "No project", "muted item-unused");
  const details = node("details"),
    uses = node("ul"),
    total = item.uses.length;
  details.open = open;
  details.append(node("summary", "Where used (" + total + ")"), uses);
  for (const use of item.uses) {
    const row = node("li"),
      link = node("a", projectName(use));
    link.href = workspace(use);
    const info = [use.quantity + " " + use.unit, revision(use)].filter(Boolean);
    row.append(link, node("div", info.join(" · "), "muted"));
    uses.append(row);
  }
  return details;
}
function itemRow(item, open) {
  const row = node("li"),
    info = node("div"),
    link = node("a", partLabel(item, item.name), "item-title"),
    metadata = [itemTypeLabel(item), revision(item)];
  if (item.short_name && item.short_name !== item.name)
    metadata.push(item.short_name);
  if (item.archived) metadata.push("Archived original");
  if ((item.numberConflict || item.archived) && item.sourceProjectName)
    metadata.push(
      projectLabel(projects.get(item.projectId)) || item.sourceProjectName,
    );
  link.href = workspace(item);
  info.append(link, node("div", metadata.filter(Boolean).join(" · "), "muted"));
  if (item.numberConflict)
    info.append(
      node("div", "Another item has this part number.", "item-number-warning"),
    );
  row.append(info, whereUsed(item, open));
  if (projects.size)
    row.append(
      button("Add to project", () => addToProject(item), { small: true }),
    );
  return row;
}

function render() {
  const params = new URLSearchParams(location.search),
    selected = params.get("item"),
    match = (item) =>
      item.itemId === selected && item.projectId === params.get("project"),
    terms = itemNameKey(search.value).split(" "),
    visible = items.filter((item) => {
      if (selected) return match(item) || item.uses.some(match);
      if (usage.value === "unused" && item.uses.length) return false;
      if (
        usage.value &&
        usage.value !== "unused" &&
        !item.uses.some((use) => use.projectId === usage.value)
      )
        return false;
      if (!terms[0]) return true;
      const text = itemNameKey(
        [
          item.part_number,
          item.name,
          item.short_name,
          itemTypeLabel(item),
          item.sourceProjectName,
          ...item.uses.map(projectName),
        ].join(" "),
      );
      return terms.every((term) => text.includes(term));
    });
  count.textContent =
    visible.length + (visible.length === 1 ? " item" : " items");
  if (selected)
    count.prepend(
      button(
        "All items",
        () => {
          search.value = usage.value = "";
          filter();
        },
        { small: true },
      ),
      " ",
    );
  list.replaceChildren();
  function more(start) {
    const slice = visible.slice(start, start + 100);
    list.append(...slice.map((item) => itemRow(item, !!selected)));
    const next = start + slice.length;
    if (next >= visible.length) return;
    const row = node("li");
    row.append(
      button(
        "Show more items",
        () => {
          row.remove();
          more(next);
          list.children[next].querySelector("a").focus();
        },
        { small: true },
      ),
    );
    list.append(row);
  }
  more(0);
  empty.hidden = visible.length > 0;
  empty.textContent = selected
    ? "This item is no longer available."
    : items.length
      ? "No items match this search."
      : "No items yet. Create an item here or add a part in Projects.";
  if (visible.length && !projects.size) {
    const link = node("a", "Create a project");
    link.href = "/project.html";
    empty.hidden = false;
    empty.replaceChildren(link, " to use these items in a build.");
  }
}
function filter() {
  const params = new URLSearchParams();
  if (search.value) params.set("q", search.value);
  if (usage.value) params.set("usage", usage.value);
  history.replaceState(
    null,
    "",
    location.pathname + (params.size ? "?" + params : ""),
  );
  render();
}
function showError(region, problem) {
  region.textContent = problem.message + " ";
  if (problem.status === 401)
    region.append(button("Log in again", () => signIn()));
}
async function load() {
  const finish = beginActivity(list, "Loading items…");
  error.replaceChildren();
  search.disabled = usage.disabled = create.disabled = true;
  try {
    const result = await requestResult(
      endpoint,
      { cache: "no-store" },
      {
        valid: (value) =>
          Array.isArray(value?.items) && Array.isArray(value.projects),
      },
    );
    items = result.items;
    projects = new Map(
      result.projects.filter((p) => !p.deletion_state).map((p) => [p.id, p]),
    );
    usage.options.length = 2;
    for (const project of projects.values())
      usage.add(new Option(projectLabel(project), project.id));
    const params = new URLSearchParams(location.search);
    usage.value = params.get("usage") || "";
    if (usage.selectedIndex < 0) usage.value = "";
    search.value = params.get("q") || "";
    render();
    search.disabled = usage.disabled = create.disabled = false;
  } catch (problem) {
    showError(error, problem);
    error.append(button("Retry", load));
  } finally {
    finish();
  }
}

cancel.onclick = () => dialog.close();
dialog.oncancel = (event) => {
  if (submit.disabled) event.preventDefault();
};
function edit(title, label, controls, save) {
  dialog.querySelector("h2").textContent = title;
  submit.textContent = label;
  fields.replaceChildren(...controls);
  feedback.replaceChildren();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    fields.disabled = cancel.disabled = submit.disabled = true;
    feedback.replaceChildren();
    const finish = beginActivity(dialog, "Saving…");
    try {
      const result = await save();
      if (result) {
        dialog.close();
        location.assign(workspace(result));
      }
    } catch (problem) {
      showError(feedback, problem);
      // Keep the form open. A newer project token or duplicate-name warning
      // must be reviewed on a deliberate subsequent submission.
      if (problem.status === 409) await load();
    } finally {
      finish();
      fields.disabled = cancel.disabled = submit.disabled = false;
    }
  };
  dialog.showModal();
}

function newItem() {
  let name = "",
    generic = "",
    number = "",
    source = "made",
    assignNumber = true;
  const specific = field(
      "Part Name (Specific)",
      name,
      (value) => (name = value),
      { required: true },
    ),
    category = field(
      "Part Name (Generic)",
      generic,
      (value) => (generic = value),
    ),
    supply = field("Part source", source, (value) => (source = value), {
      options: partSourceChoices(source),
    }),
    manual = field("Part number", number, (value) => (number = value)),
    automatic = checkbox("Auto assign part number", true, (value) => {
      assignNumber = value;
      manual.hidden = value;
      manual.querySelector("input").required = !value;
    });
  specific.querySelector("input").maxLength = 180;
  category.querySelector("input").maxLength = genericPartNameLimit;
  manual.querySelector("input").maxLength = 80;
  manual.hidden = true;
  // A lost response must replay the same operation even if the first save
  // has already allocated a number.
  const pending = new Map();
  edit(
    "New item",
    "Create item",
    [specific, category, supply, automatic, manual],
    async () => {
      const details = {
        name: name.trim(),
        short_name: generic.trim(),
        ...(assignNumber ? {} : { part_number: number.trim() }),
        kind: "part",
        source: "custom",
        fields:
          source === "made"
            ? { supply: "made" }
            : { supply: "purchased", purchase_type: source },
      };
      if (!details.name) throw Error("Part Name (Specific) is required.");
      const key = JSON.stringify(details);
      let body = pending.get(key);
      if (!body) {
        const choice = await projectLibraryChoice(items, details.name);
        if (!choice || typeof choice === "object") return choice;
        body = {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          details,
          assignNumber,
          ...(choice === "create" ? { confirmDuplicateName: true } : {}),
        };
        pending.set(key, body);
      }
      try {
        return await requestResult(
          endpoint,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              !!(value?.itemId && value.projectId && value.occurrenceId),
          },
        );
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        throw problem;
      }
    },
  );
}

function addToProject(item) {
  const destinations = [...projects.values()];
  let projectId = projects.has(usage.value)
      ? usage.value
      : destinations.length === 1
        ? destinations[0].id
        : "",
    quantity = 1,
    unit = "",
    keepUnit = false;
  const note = node("p", "", "muted"),
    project = field("Project", projectId, select, {
      required: true,
      options: [
        { value: "", label: "Choose a project" },
        ...destinations.map((p) => ({ label: projectLabel(p), value: p.id })),
      ],
    });
  const amount = field("Quantity", quantity, (value) => (quantity = value), {
      type: "number",
      required: true,
    }),
    unitField = field("Unit", unit, (value) => {
      unit = value;
      keepUnit = true;
    });
  function select(value) {
    projectId = value;
    note.textContent = value ? placementSummary(item, value) : "";
    if (!keepUnit) {
      unit =
        item.uses.find((use) => use.projectId === value)?.unit ||
        item.uses.find((use) => use.occurrenceId === item.occurrenceId)?.unit ||
        "pcs";
      unitField.querySelector("input").value = unit;
    }
  }
  note.setAttribute("aria-live", "polite");
  select(projectId);
  amount.querySelector("input").min = "0";
  unitField.querySelector("input").maxLength = 32;
  edit(
    "Add to project",
    "Add to project",
    [
      node("legend", partLabel(item, item.name)),
      project,
      note,
      amount,
      unitField,
    ],
    async () => {
      const destination = projects.get(projectId);
      if (!destination) throw Error("Choose an available project.");
      const result = await client.write(
        projectId,
        "/library-items",
        "POST",
        libraryPlacement(item, {
          parentId: null,
          build: { quantity, unit },
        }),
        destination.revision,
      );
      return { ...result, projectId };
    },
  );
}

create.onclick = newItem;
search.oninput = usage.onchange = filter;
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void load();
});
void load();
