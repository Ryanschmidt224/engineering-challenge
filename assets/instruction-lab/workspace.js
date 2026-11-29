import { renderChecklist, checklistProgress } from "./checklist.js";
import { contextMenu } from "../context-menu.js";
import { node } from "../workshop-ui.js";
import {
  entryTypes,
  samplePart,
  moveStep,
  moveEntry,
  setEntryParent,
  instructionDraft,
  loadPart,
  savePart,
} from "./model.js";
import { editor, photoGallery } from "./editor.js";
import { dragHandle } from "./drag.js";
const button = (label, fn, variant = "quiet") =>
  window.BSUI.button(label, fn, { variant, small: true });
const transient = new Map();
export function workInstructions(ctx, item) {
  if (!["localhost", "127.0.0.1"].includes(location.hostname))
    throw Error("The disconnected instruction lab is localhost-only.");
  const key = "bs-instruction-lab-v1:" + ctx.projectId + ":" + item.part_number,
    host = node("div", "", "lab-workspace");
  let data,
    storageError = "";
  try {
    const initial = samplePart();
    const existing = ctx.client.state.steps.filter(
      (s) => s.item_id === item.id && !s.retired_at,
    );
    if (existing.length) {
      initial.steps = existing
        .filter((s) => !s.is_group)
        .map((s) => ({
          id: s.id,
          title: s.title,
          text: s.body || "",
          entries: [],
          photos: [],
        }));
      initial.logs = [];
    }
    data = loadPart(localStorage, key, initial);
    if (!localStorage.getItem(key))
      savePart(localStorage, key, data, "Sample workspace initialized");
  } catch (e) {
    storageError = e.message;
    data = { steps: [], logs: [], history: [] };
  }
  const state = transient.get(key) || {
    closed: new Set(),
    scroll: 0,
    selected: null,
    prototype: "",
    logOpen: true,
  };
  if (!state.view) {
    state.view = "checklist";
    try {
      const preferred = localStorage.getItem("bs-lab-instruction-view");
      if (["details", "checklist"].includes(preferred)) state.view = preferred;
    } catch {}
  }
  if (!state.checked) {
    try {
      state.checked = new Set(
        JSON.parse(localStorage.getItem(key + ":checks") || "[]"),
      );
    } catch {
      state.checked = new Set();
    }
  }
  transient.set(key, state);
  let pane,
    list,
    cleanup = [],
    notice = node("p", "", "lab-save-status");
  notice.setAttribute("role", "status");
  function change(reason, fn) {
    if (storageError) throw Error(storageError);
    const next = structuredClone(data);
    fn(next);
    savePart(localStorage, key, next, reason);
    data = next;
    render();
    notice.textContent = "Saved in this browser · " + reason;
  }
  function attempt(reason, fn) {
    try {
      change(reason, fn);
    } catch (e) {
      notice.textContent = e.message;
    }
  }
  const isEditing = () =>
    !host.closest(".project-part-page") ||
    host.closest(".project-part-page").classList.contains("is-editing");
  function editButton(label, fn, variant = "quiet") {
    const b = button(label, fn, variant);
    b.dataset.pageEdit = "";
    return b;
  }
  function readButton(label, fn) {
    const b = button(label, fn);
    b.dataset.pageRead = "";
    return b;
  }
  function createButton(label, action) {
    return readButton(label, () => {
      if (!isEditing()) host.closest(".project-part-page")?.bsEditPage?.();
      action();
    });
  }
  function setView(view) {
    state.view = view;
    try {
      localStorage.setItem("bs-lab-instruction-view", view);
    } catch {}
    if (pane) pane.scrollTop = 0;
    state.scroll = 0;
    render();
    if (view === "details" && state.selected) select(state.selected);
  }
  function checkTasks(ids, value, stepId, focusId) {
    const next = new Set(state.checked);
    for (const id of ids) value ? next.add(id) : next.delete(id);
    try {
      localStorage.setItem(key + ":checks", JSON.stringify([...next]));
      state.checked = next;
      state.selected = stepId;
      render();
      pane
        .querySelector('[data-check-id="' + focusId + '"]')
        ?.focus({ preventScroll: true });
    } catch {
      notice.textContent =
        "The browser could not save your checklist progress. Your previous checks are kept.";
      render();
    }
  }
  function section(title, role, open = true) {
    return window.BSUI.section({ title, role, open });
  }
  function compactTools(tools, title) {
    const controls = [...tools.children];
    const more = editButton("⋯", () =>
      contextMenu(
        more,
        null,
        controls.slice(1).map((control) => ({
          label: control.textContent,
          run: () => control.click(),
        })),
        { label: title + " actions" },
      ),
    );
    more.setAttribute("aria-label", "Actions for " + title);
    more.setAttribute("aria-haspopup", "menu");
    tools.replaceChildren(controls[0], more);
  }
  function disclosure(title, id, classes) {
    const root = node("details", "", classes),
      summary = node("summary"),
      heading = node("h3", title);
    root.open = !state.closed.has(id);
    summary.append(heading);
    root.append(summary);
    root.ontoggle = () =>
      root.open ? state.closed.delete(id) : state.closed.add(id);
    return { root, summary };
  }
  function select(id) {
    state.selected = id;
    const target = pane.querySelector('[data-lab-step="' + id + '"]');
    if (!target) return;
    target.open = true;
    state.closed.delete(id);
    pane.scrollTo({
      top:
        pane.scrollTop +
        target.getBoundingClientRect().top -
        pane.getBoundingClientRect().top,
      behavior: "instant",
    });
    for (const b of list.querySelectorAll("button"))
      b.setAttribute("aria-current", String(b.dataset.id === id));
  }
  function showStep(step = null, draft = null) {
    editor(
      draft ? "Review instruction draft" : step ? "Edit step" : "Add step",
      [
        {
          key: "title",
          label: "Step title",
          value: draft?.title || step?.title,
          required: true,
        },
        {
          key: "text",
          label: "Instructions",
          value: draft?.text || step?.text,
          multiline: true,
          rows: 5,
        },
      ],
      (values, photos) => {
        const id = step?.id || crypto.randomUUID();
        state.closed.delete(id);
        state.selected = id;
        change(
          draft
            ? "Instruction updated from reviewed development draft"
            : step
              ? "Step updated"
              : "Step added",
          (next) => {
            const updated = {
              ...step,
              ...values,
              id,
              photos,
              entries: step?.entries || [],
              ...(draft ? { sourceLogId: draft.sourceLogId } : {}),
            };
            const at = next.steps.findIndex((s) => s.id === id);
            at < 0
              ? next.steps.push(updated)
              : next.steps.splice(at, 1, updated);
          },
        );
        select(id);
        pane
          .querySelector('[data-lab-step="' + id + '"] .lab-add-entry')
          ?.focus({ preventScroll: true });
      },
      {
        photos: step?.photos || [],
        saveLabel: draft ? "Save reviewed instruction" : "Save step",
        help: draft
          ? "Review and edit this draft before saving. The development entry is kept unchanged."
          : "",
      },
    );
  }
  function showEntry(step, entry = null, parent = null) {
    const parentId = entry?.parentId ?? parent ?? null;
    editor(
      entry ? "Edit entry" : "Add entry",
      [
        {
          key: "type",
          label: "Entry type",
          value: entry?.type || "Action",
          options: entryTypes.map((value) => ({ value, label: value })),
        },
        { key: "title", label: "Title", value: entry?.title, required: true },
        {
          key: "text",
          label: "Details / acceptance check",
          value: entry?.text,
          multiline: true,
          rows: 4,
          required: true,
        },
      ],
      (values, photos) => {
        const id = entry?.id || crypto.randomUUID();
        state.closed.delete(step.id);
        state.closed.delete(id);
        if (parentId) state.closed.delete(parentId);
        change(entry ? "Entry updated" : "Entry added", (next) => {
          const owner = next.steps.find((s) => s.id === step.id),
            updated = {
              ...values,
              id,
              photos,
              parentId,
            };
          const at = owner.entries.findIndex((e) => e.id === id);
          if (at < 0) owner.entries.push(updated);
          else owner.entries[at] = updated;
          if (!setEntryParent(owner, id, updated.parentId))
            throw Error(
              "Choose a top-level parent. Only one nested level is supported.",
            );
        });
        select(step.id);
      },
      { photos: entry?.photos || [], saveLabel: "Save entry" },
    );
  }
  function showLog(log = null) {
    editor(
      log ? "Edit development entry" : "Add development entry",
      [
        {
          key: "title",
          label: "Entry title",
          value: log?.title,
          required: true,
        },
        {
          key: "prototype",
          label: "Prototype / attempt (optional)",
          value: log?.prototype,
        },
        {
          key: "trying",
          label: "What are we trying, and why?",
          value: log?.trying,
          multiline: true,
          rows: 3,
          required: true,
        },
        {
          key: "happened",
          label: "What happened?",
          value: log?.happened,
          multiline: true,
          rows: 3,
        },
        {
          key: "learned",
          label: "What did we learn?",
          value: log?.learned,
          multiline: true,
          rows: 3,
        },
        {
          key: "next",
          label: "What next?",
          value: log?.next,
          multiline: true,
          rows: 3,
        },
      ],
      (values, photos) => {
        state.logOpen = true;
        state.prototype = "";
        change(
          log ? "Development entry updated" : "Development entry added",
          (next) => {
            const updated = {
              ...log,
              ...values,
              id: log?.id || crypto.randomUUID(),
              createdAt: log?.createdAt || new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              photos,
            };
            const at = next.logs.findIndex((l) => l.id === updated.id);
            at < 0
              ? next.logs.unshift(updated)
              : next.logs.splice(at, 1, updated);
          },
        );
      },
      { photos: log?.photos || [], saveLabel: "Save development entry" },
    );
  }
  function promote(log) {
    const options = [
      { value: "new", label: "Create a new step" },
      ...data.steps.map((s) => ({ value: s.id, label: "Update: " + s.title })),
    ];
    const draft = instructionDraft(log);
    editor(
      "Update work instructions",
      [
        {
          key: "target",
          label: "Instruction destination",
          value: "new",
          options,
        },
        {
          key: "title",
          label: "Step title",
          value: draft.title,
          required: true,
        },
        {
          key: "text",
          label: "Instruction draft — review before saving",
          value: draft.text,
          multiline: true,
          rows: 6,
          required: true,
        },
      ],
      (values, photos) => {
        const id =
          values.target === "new" ? crypto.randomUUID() : values.target;
        state.closed.delete(id);
        state.selected = id;
        change("Reviewed development outcome saved to instructions", (next) => {
          const old = next.steps.find((s) => s.id === id),
            updated = {
              ...old,
              id,
              title: values.title,
              text: values.text,
              photos: [
                ...new Map(
                  [...(old?.photos || []), ...photos].map((photo) => [
                    photo.src,
                    photo,
                  ]),
                ).values(),
              ],
              entries: old?.entries || [],
              sourceLogId: log.id,
            };
          if (old) next.steps.splice(next.steps.indexOf(old), 1, updated);
          else next.steps.push(updated);
        });
        select(id);
      },
      {
        photos: log.photos || [],
        saveLabel: "Save reviewed instruction",
        help: "This is a draft. Choose the destination, then edit the wording into a repeatable method or acceptance check. Saving keeps the development entry unchanged.",
      },
    );
  }
  function renderEntries(step, parent, holder) {
    for (const entry of step.entries.filter(
      (e) => (e.parentId || null) === parent,
    )) {
      const tile = disclosure(entry.title, entry.id, "lab-entry");
      tile.root.dataset.labEntry = entry.id;
      const grip = editButton("⠿", () => {});
      grip.classList.add("lab-grip");
      grip.title =
        "Drag this entry; the instruction pane scrolls near its edges.";
      tile.summary.prepend(grip);
      const tools = node("span", "", "lab-tools");
      tools.append(editButton("Edit", () => showEntry(step, entry)));
      if (!entry.parentId)
        tools.append(
          editButton("Add nested entry", () => showEntry(step, null, entry.id)),
        );
      tools.append(
        editButton("Move up", () =>
          attempt("Entry moved up", (next) => {
            const owner = next.steps.find((s) => s.id === step.id),
              siblings = owner.entries.filter(
                (e) => (e.parentId || null) === (entry.parentId || null),
              ),
              at = siblings.findIndex((e) => e.id === entry.id);
            if (at > 0) moveEntry(next, entry.id, step.id, siblings[at - 1].id);
          }),
        ),
        editButton("Move down", () =>
          attempt("Entry moved down", (next) => {
            const owner = next.steps.find((s) => s.id === step.id),
              siblings = owner.entries.filter(
                (e) => (e.parentId || null) === (entry.parentId || null),
              ),
              at = siblings.findIndex((e) => e.id === entry.id);
            if (at < siblings.length - 1)
              moveEntry(next, entry.id, step.id, siblings[at + 1].id, true);
          }),
        ),
      );
      compactTools(tools, entry.title);
      tile.summary.append(tools);
      const body = node("div", "", "lab-entry-body");
      body.append(node("p", entry.text));
      photoGallery(body, entry.photos);
      if (
        !entry.parentId &&
        step.entries.some((child) => child.parentId === entry.id)
      ) {
        const children = node("div", "", "lab-nested");
        renderEntries(step, entry.id, children);
        body.append(children);
      }
      tile.root.append(body);
      holder.append(tile.root);
      cleanup.push(
        dragHandle(grip, {
          pane,
          kind: "entry",
          id: entry.id,
          drop: (target) => {
            state.closed.delete(target.stepId);
            attempt("Entry moved", (next) => {
              if (
                !moveEntry(
                  next,
                  entry.id,
                  target.stepId,
                  target.entryId,
                  target.after,
                )
              )
                throw Error(
                  "Choose another entry at an allowed nesting level.",
                );
            });
          },
          notify: ctx.notify,
        }),
      );
    }
  }
  function render() {
    for (const dispose of cleanup) dispose();
    cleanup = [];
    const top = pane?.scrollTop ?? state.scroll;
    host.replaceChildren();
    const banner = node("div", "", "lab-banner");
    banner.append(
      node("strong", "Disconnected design lab"),
      node("span", "Sample projects · changes save only in this browser"),
    );
    banner.append(
      button("Export lab data", () => {
        const blob = new Blob(
            [JSON.stringify({ version: 1, part: data }, null, 2)],
            { type: "application/json" },
          ),
          url = URL.createObjectURL(blob),
          a = node("a");
        a.href = url;
        a.download = "BuildingSchmidt-development-lab.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }),
    );
    host.append(banner);
    const instructions = section(
        "Work instructions",
        "work-instructions",
        true,
      ),
      toolbar = node("div", "", "lab-toolbar");
    const checklist = state.view === "checklist";
    host.classList.toggle("lab-checklist-view", checklist);
    const choices = node("div", "", "lab-view-choices");
    choices.setAttribute("role", "group");
    choices.setAttribute("aria-label", "Instruction view");
    for (const [view, label] of [
      ["checklist", "Checklist"],
      ["details", "Detailed"],
    ]) {
      const control = readButton(label, () => setView(view));
      control.setAttribute("aria-pressed", String(state.view === view));
      choices.append(control);
    }
    toolbar.append(choices);
    if (checklist) {
      const progress = checklistProgress(data.steps, state.checked),
        count = node(
          "span",
          progress.done + " / " + progress.total + " complete",
          "lab-checklist-progress",
        );
      count.setAttribute("role", "status");
      toolbar.append(
        count,
        readButton("Clear checks", () =>
          checkTasks([...state.checked], false, state.selected, null),
        ),
      );
    } else
      toolbar.append(
        createButton("Add step", () => showStep()),
        readButton("Expand all", () => {
          state.closed.clear();
          render();
        }),
        readButton("Collapse all", () => {
          for (const step of data.steps) {
            state.closed.add(step.id);
            for (const entry of step.entries) state.closed.add(entry.id);
          }
          render();
        }),
      );
    instructions.body.append(toolbar);
    const grid = node("div", "", "lab-grid");
    list = node("nav", "", "lab-list");
    list.setAttribute("aria-label", "Instruction list");
    pane = node("div", "", "lab-instruction-pane");
    pane.setAttribute("role", "region");
    pane.setAttribute("aria-label", "Instruction steps (scrollable)");
    pane.tabIndex = 0;
    pane.onscroll = () => (state.scroll = pane.scrollTop);
    grid.append(list, pane);
    instructions.body.append(grid);
    host.append(instructions.root);
    if (checklist) renderChecklist(pane, data.steps, state.checked, checkTasks);
    else {
      for (const [index, step] of data.steps.entries()) {
        const nav = readButton(
          String(index + 1).padStart(2, "0") + " " + step.title,
          () => select(step.id),
        );
        nav.dataset.id = step.id;
        nav.setAttribute("aria-current", String(state.selected === step.id));
        list.append(nav);
        const tile = disclosure(step.title, step.id, "lab-step");
        tile.root.dataset.labStep = step.id;
        const number = node(
            "span",
            String(index + 1).padStart(2, "0"),
            "lab-step-number",
          ),
          grip = editButton("⠿", () => {});
        grip.classList.add("lab-grip");
        grip.title =
          "Drag this step; the instruction pane scrolls near its edges.";
        tile.summary.prepend(number, grip);
        const tools = node("span", "", "lab-tools");
        tools.append(
          editButton("Edit step", () => showStep(step)),
          editButton("Move up", () =>
            attempt("Step moved up", (next) => {
              const at = next.steps.findIndex((s) => s.id === step.id);
              if (at > 0) moveStep(next, step.id, next.steps[at - 1].id);
            }),
          ),
          editButton("Move down", () =>
            attempt("Step moved down", (next) => {
              const at = next.steps.findIndex((s) => s.id === step.id);
              if (at < next.steps.length - 1)
                moveStep(next, step.id, next.steps[at + 1].id, true);
            }),
          ),
        );
        compactTools(tools, step.title);
        tile.summary.append(tools);
        const body = node("div", "", "lab-step-body");
        body.append(node("p", step.text));
        photoGallery(body, step.photos);
        if (step.sourceLogId) {
          const source = data.logs.find((l) => l.id === step.sourceLogId);
          if (source)
            body.append(
              button("Development source: " + source.title, () => {
                state.logOpen = true;
                const log = host.querySelector(
                  '[data-lab-log="' + source.id + '"]',
                );
                if (log) {
                  log.closest('[data-section="development-log"]').open = true;
                  log.open = true;
                  log.scrollIntoView({ block: "center" });
                }
              }),
            );
        }
        const entries = node("div", "", "lab-entry-list");
        entries.dataset.labList = step.id;
        renderEntries(step, null, entries);
        if (!step.entries.length)
          entries.append(node("p", "No entries yet.", "muted"));
        const add = createButton("Add entry", () => showEntry(step));
        add.classList.add("lab-add-entry");
        body.append(entries, add);
        tile.root.append(body);
        pane.append(tile.root);
        cleanup.push(
          dragHandle(grip, {
            pane,
            kind: "step",
            id: step.id,
            drop: (target) =>
              attempt("Step moved", (next) =>
                moveStep(next, step.id, target.stepId, target.after),
              ),
            notify: ctx.notify,
          }),
        );
      }
    }
    if (!data.steps.length)
      pane.append(
        node(
          "p",
          "Add the current method here. Experiments and prototype results belong in Development log.",
          "muted",
        ),
      );
    const log = section("Development log", "development-log", state.logOpen);
    log.root.ontoggle = () => (state.logOpen = log.root.open);
    const logTools = node("div", "", "lab-toolbar");
    logTools.append(editButton("Add development entry", () => showLog(), ""));
    const label = node("label", "Prototype / attempt "),
      filter = node("select");
    filter.setAttribute("aria-label", "Filter development by prototype");
    for (const value of [
      "",
      ...new Set(data.logs.map((l) => l.prototype).filter(Boolean)),
    ]) {
      const option = node("option", value || "All attempts");
      option.value = value;
      filter.append(option);
    }
    filter.value = state.prototype;
    filter.onchange = () => {
      state.prototype = filter.value;
      render();
    };
    label.append(filter);
    logTools.append(label);
    log.body.append(
      node(
        "p",
        "Experiments, measurements, failures and decisions that explain how the method developed.",
        "muted",
      ),
      logTools,
    );
    for (const entry of data.logs.filter(
      (l) => !state.prototype || l.prototype === state.prototype,
    )) {
      const tile = disclosure(entry.title, entry.id, "lab-log");
      tile.root.dataset.labLog = entry.id;
      const meta = node(
        "span",
        [entry.prototype, new Date(entry.createdAt).toLocaleDateString()]
          .filter(Boolean)
          .join(" · "),
        "muted",
      );
      tile.summary.append(meta);
      const body = node("div", "", "lab-log-body");
      for (const [name, key] of [
        ["What are we trying, and why?", "trying"],
        ["What happened?", "happened"],
        ["What did we learn?", "learned"],
        ["What next?", "next"],
      ])
        if (entry[key])
          body.append(window.BSUI.fieldRow(name, entry[key]).root);
      photoGallery(body, entry.photos);
      const actions = node("div", "", "actions");
      actions.append(
        editButton("Edit development entry", () => showLog(entry)),
        editButton("Update work instructions", () => promote(entry)),
      );
      body.append(actions);
      tile.root.append(body);
      log.body.append(tile.root);
    }
    host.append(log.root);
    const old = ctx.client.state.records.filter((r) => r.item_id === item.id);
    if (old.length) {
      const legacy = section(
        "Existing records — review before moving",
        "lab-existing-records",
        false,
      );
      legacy.body.append(
        node(
          "p",
          "These original records are unchanged. Decide individually whether each describes the current method or a development result.",
          "muted",
        ),
      );
      for (const record of old) {
        const block = node("article");
        block.append(
          node("h3", record.title),
          node(
            "p",
            Object.entries(record.fields || {})
              .filter(([k, v]) => typeof v === "string")
              .map(([k, v]) => k + ": " + v)
              .join("\n"),
          ),
        );
        legacy.body.append(block);
      }
      host.append(legacy.root);
    }
    const history = section("Lab change history", "lab-change-history", false);
    history.body.append(
      node(
        "p",
        "Local design-lab changes only. The website’s existing Revisions / History remains separate.",
        "muted",
      ),
    );
    for (const change of [...data.history].reverse())
      history.body.append(
        node("p", new Date(change.at).toLocaleString() + " · " + change.reason),
      );
    host.append(history.root, notice);
    if (storageError) notice.textContent = storageError;
    if (host.isConnected) pane.scrollTop = top;
    else
      requestAnimationFrame(() => {
        if (pane.isConnected) pane.scrollTop = top;
      });
  }
  render();
  return host;
}
