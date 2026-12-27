import { smallButton } from "../ui.js";
import { node } from "../workshop-ui.js";
import {
  renderChecklist,
  checklistProgress,
} from "../instructions/checklist.js";
import { projectPhotoUrl } from "../project-photo-urls.js";
import { setupSteps } from "./setup-steps.js";
import { stepEditor } from "./step-editor.js";
import { MAX_DETAILS } from "./model.js";

function button(label, fn, edit = false) {
  const b = smallButton(label, fn);
  if (edit) b.dataset.pageEdit = "";
  else b.dataset.pageRead = "";
  return b;
}

function showEntry(parent, entry, projectId) {
  if (entry.checklistNote) parent.append(node("p", entry.checklistNote));
  if (entry.detailedNote && entry.detailedNote !== entry.checklistNote)
    parent.append(node("p", entry.detailedNote));
  if (entry.url && /^https?:\/\//i.test(entry.url)) {
    const link = node(
      "a",
      entry.title === "Document" ? entry.url : entry.title,
    );
    link.href = entry.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    parent.append(link);
  }
  if (projectId && entry.photos?.length) {
    const photos = node("div", "", "wi-photos");
    for (const id of entry.photos) {
      const link = node("a"),
        image = node("img");
      image.src = projectPhotoUrl(projectId, id, "thumb");
      image.loading = "lazy";
      image.alt = entry.title;
      link.href = projectPhotoUrl(projectId, id);
      link.target = "_blank";
      link.rel = "noopener";
      link.append(image);
      photos.append(link);
    }
    parent.append(photos);
  }
}

// The same component is used for draft operations and read-only work order
// snapshots. Browser checkmarks never post a stock change or complete a job.
export function setupInstructions({
  operations,
  templates = [],
  scope,
  projectId,
  onSave,
  inline = false,
  historical = false,
}) {
  const box = node("div", "", "setup-instructions wi-workspace");
  if (!operations.length) {
    box.append(node("p", "Add a manufacturing operation first.", "muted"));
    return box;
  }
  const key = "bs-setup:" + scope + ":";
  const checked = new Set(),
    closed = new Set();
  for (const op of historical ? [] : operations) {
    try {
      const ids = JSON.parse(localStorage.getItem(key + op.id) || "[]");
      if (Array.isArray(ids))
        for (const id of ids)
          if (
            typeof id === "string" &&
            (id === op.id || id.startsWith(op.id + "/"))
          )
            checked.add(id);
    } catch {}
  }
  // Checkmarks live on the operator’s device and are not evidence of what
  // happened on an earlier order. Present frozen steps without tick boxes.
  let mode = historical ? "details" : "checklist",
    focusStep = operations[0].id,
    focusId,
    scroll = { checklist: 0, details: 0 };
  const message = node("p", "", "muted");
  message.setAttribute("role", "status");
  message.textContent =
    "Checks stay in this browser. Complete the operation in Work Orders → Operations.";
  const views = node("div", "", "wi-view-choices"),
    tools = node("div", "", "wi-tools");
  const toolbar = node("div", "", "wi-toolbar");
  const grid = node("div", "", "wi-grid"),
    list = node("div", "", "wi-list"),
    pane = node("div", "", "wi-instruction-pane");
  const checklist = button("Checklist", () => switchMode("checklist"));
  const detailed = button("Detailed", () => switchMode("details"));
  views.append(checklist, detailed);
  toolbar.append(views, tools);
  box.append(toolbar, grid, message);
  const editor = onSave && stepEditor(saved, render);
  if (onSave)
    message.textContent =
      "Use Detailed in page edit mode to change steps for future work orders. Checks stay in this browser.";
  if (inline) {
    toolbar.prepend(node("strong", "Instructions"));
    message.textContent = "Step checks stay in this browser.";
    box.refresh = () => {
      if (!editor?.busy()) render();
    };
  }
  if (historical) {
    views.remove();
    message.remove();
  }
  function saved(entry, after) {
    // A revised step must be checked again. Reordering keeps its check.
    const before = entry?.detail;
    if (
      before &&
      (!after ||
        before.title !== after.title ||
        before.value !== after.value ||
        (before.checklistNote || "") !== after.checklistNote)
    ) {
      checked.delete(entry.id);
      remember(entry.id.split("/")[0]);
    }
    onSave();
  }
  function remember(stepId) {
    try {
      const ids = [...checked].filter(
        (id) => id === stepId || id.startsWith(stepId + "/"),
      );
      if (ids.length) localStorage.setItem(key + stepId, JSON.stringify(ids));
      else localStorage.removeItem(key + stepId);
    } catch {
      message.textContent = "Checkmarks are available for this session only.";
    }
  }
  function switchMode(next) {
    if (editor?.busy() || mode === next) return;
    scroll[mode] = pane.scrollTop;
    mode = next;
    render(scroll[next]);
    if (next === "checklist" && focusId)
      reveal(pane.querySelector('[data-detail-id="' + focusId + '"]'));
    if (next === "details" && focusId) jump(focusStep, focusId);
  }
  function reveal(target) {
    if (!target) return;
    const bounds = pane.getBoundingClientRect(),
      rect = target.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      pane.scrollTop += rect.top - bounds.top;
    target.focus({ preventScroll: true });
  }
  function select(id) {
    focusStep = id;
    for (const step of pane.querySelectorAll(".wi-step"))
      step.dataset.selected = String(step.dataset.step === id);
    for (const b of list.children)
      b.setAttribute("aria-current", String(b.dataset.step === id));
  }
  function jump(id, entryId) {
    const target = pane.querySelector(
      '[data-section-id="' + (entryId || id) + '"]',
    );
    if (!target) return;
    select(id);
    focusId = entryId || id;
    for (
      let parent = target;
      parent && parent !== pane;
      parent = parent.parentElement
    ) {
      if (parent.tagName === "DETAILS") {
        parent.open = true;
        closed.delete(parent.dataset.sectionId);
      }
    }
    const heading = target.firstElementChild;
    pane.scrollTop +=
      heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    reveal(heading);
  }
  function openDetails(id, entryId) {
    focusStep = id;
    focusId = entryId || id;
    switchMode("details");
  }
  function check(ids, done, stepId, target) {
    for (const id of ids)
      if (done) checked.add(id);
      else checked.delete(id);
    remember(stepId);
    render(pane.scrollTop);
    reveal(pane.querySelector('[data-check-id="' + target + '"]'));
  }
  function checklistView(steps) {
    const { done, total } = checklistProgress(steps, checked);
    const clear = button("Clear checks", () => {
      checked.clear();
      for (const step of steps) remember(step.id);
      render(pane.scrollTop);
    });
    clear.disabled = !done;
    tools.append(
      node("span", done + " / " + total + " complete", "wi-checklist-progress"),
      clear,
    );
    grid.append(pane);
    renderChecklist(pane, steps, checked, check, openDetails);
    if (inline) {
      // The operation header already has a server-backed Complete control.
      // Only instruction steps get local checkmarks inside it.
      pane.querySelector(".wi-checklist-heading")?.remove();
      const hasSteps = steps[0].entries.some((entry) => entry.type !== "Note");
      if (!hasSteps) tools.replaceChildren();
      message.hidden = !hasSteps;
      if (editor && steps[0].source.details.length < MAX_DETAILS)
        tools.append(
          button(
            "Add step",
            () => {
              closed.delete(steps[0].id);
              switchMode("details");
              editor.open(pane.querySelector(".wi-step-body"), steps[0].source);
            },
            true,
          ),
        );
    }
  }
  function disclosure(container, step, entry, index) {
    const section = node("details", "", entry ? "wi-entry" : "wi-step"),
      summary = node("summary");
    const item = entry || step;
    section.dataset.sectionId = item.id;
    if (!entry) {
      section.dataset.step = step.id;
      summary.append(
        node("span", String(index + 1).padStart(2, "0"), "wi-step-number"),
      );
    }
    summary.append(node("h3", item.title));
    if (!entry && step.checklistNote)
      summary.append(node("span", step.checklistNote, "muted"));
    section.append(summary);
    section.open = !closed.has(item.id);
    section.ontoggle = () => {
      if (!section.isConnected) return;
      if (section.open) closed.delete(item.id);
      else closed.add(item.id);
    };
    summary.onclick = () => {
      select(step.id);
      focusId = item.id;
    };
    const content = node("div", "", entry ? "wi-entry-body" : "wi-step-body");
    if (entry) showEntry(content, entry, projectId);
    section.append(content);
    container.append(section);
    return content;
  }
  function add(content, source) {
    if (!editor || source.details.length >= MAX_DETAILS) return;
    content.append(
      button("Add step", () => editor.open(content, source), true),
    );
  }
  function detailsView(steps) {
    const expand = (open) => {
      if (editor?.busy()) return;
      for (const section of pane.querySelectorAll("details")) {
        section.open = open;
        if (open) closed.delete(section.dataset.sectionId);
        else closed.add(section.dataset.sectionId);
      }
    };
    tools.append(
      button("Expand all", () => expand(true)),
      button("Collapse all", () => expand(false)),
    );
    grid.append(list, pane);
    for (const [index, step] of steps.entries()) {
      const b = button(index + 1 + ". " + step.title, () => jump(step.id));
      b.dataset.step = step.id;
      list.append(b);
      const body = disclosure(pane, step, null, index);
      const children = new Map();
      for (const entry of step.entries) {
        const container = children.get(entry.parentId) || body;
        const sub = disclosure(container, step, entry);
        if (entry.setup) children.set(entry.id, sub);
        if (editor && entry.detail?.kind === "procedure")
          sub.append(
            button(
              "Edit step",
              () => editor.open(sub, entry.source, entry),
              true,
            ),
          );
      }
      for (const entry of step.entries)
        if (entry.setup) add(children.get(entry.id), entry.source);
      add(body, step.source);
      if (!step.entries.length && !onSave)
        body.append(node("p", "No additional setup instructions.", "muted"));
    }
    select(focusStep);
  }
  function render(y = pane.scrollTop) {
    const steps = setupSteps(operations, templates),
      checking = mode === "checklist";
    if (inline) {
      box.hidden = !steps[0].entries.length && !editor;
      // The part editor already lists loose notes, tools and attachments in
      // Details. Keep the full viewer on orders where it is their only home.
      const { source, entries } = steps[0];
      const hasInstructions = entries.some(
        ({ setup, detail }) =>
          setup ||
          detail?.kind === "procedure" ||
          detail?.kind === "instructions",
      );
      if (editor && !hasInstructions) {
        // Save the first step through the normal editor. Cancelling it (or
        // deleting the last step) leaves no empty instruction record behind.
        const create = smallButton(
          "Create instructions",
          () => {
            box.replaceChildren();
            editor.open(box, source);
          },
          "primary",
        );
        create.dataset.pageEdit = "";
        box.hidden = source.details.length >= MAX_DETAILS;
        box.replaceChildren(create);
        return;
      }
      box.replaceChildren(toolbar, grid, message);
      message.hidden = !checking;
    }
    box.classList.toggle("wi-checklist-view", checking);
    checklist.setAttribute("aria-pressed", String(checking));
    detailed.setAttribute("aria-pressed", String(!checking));
    list.replaceChildren();
    pane.replaceChildren();
    grid.replaceChildren();
    tools.replaceChildren();
    pane.classList.remove("wi-checklist-pane");
    if (checking) checklistView(steps);
    else detailsView(steps);
    pane.scrollTop = y;
  }
  render(0);
  return box;
}
