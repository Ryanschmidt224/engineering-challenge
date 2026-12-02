import { activity } from "../activity-feedback.js";
import { initSplitPanes } from "../split-panes.js";
import { renderChecklist, checklistProgress } from "./checklist.js";
import { contextMenu } from "../context-menu.js";
import { node } from "../workshop-ui.js";
import {
  instructionNotes,
  moveStep,
  moveEntry,
  setEntryParent,
  instructionDraft,
} from "./model.js";
import { editor as openEditor, photoGallery } from "./editor.js";
import { dragHandle } from "./drag.js";
const button = (label, fn, variant = "quiet") =>
  window.BSUI.button(label, fn, { variant, small: true });
const transient = new Map();
const contextAction = (control) => ({
  label: control.textContent,
  disabled: control.disabled,
  title: control.title,
  run: () => control.click(),
});
function instructionFields(item = {}) {
  const notes = instructionNotes(item);
  return [
    { key: "title", label: "Title", value: item.title, required: true },
    {
      key: "checklistNote",
      label: "Checklist Note",
      maxLength: 50,
      value: notes.checklistNote,
      multiline: true,
      rows: 3,
    },
    {
      key: "detailedNote",
      label: "Detailed Note",
      value: notes.detailedNote,
      multiline: true,
      rows: 5,
    },
  ];
}
function instructionCopy(host, item) {
  const { checklistNote, detailedNote } = instructionNotes(item);
  if (checklistNote) host.append(node("p", checklistNote));
  if (detailedNote) host.append(node("p", detailedNote));
  for (const file of item.support || []) {
    const a = node("a", file.name);
    a.href = file.url;
    a.target = "_blank";
    a.rel = "noopener";
    host.append(a);
  }
}
export function workInstructions(ctx, item, repository) {
  const key = "bs-instructions:" + ctx.projectId + ":" + item.id,
    host = node("div", "", "wi-workspace project-stack");
  let data = repository.read(),
    editRevision = null,
    saving = false;
  const editor = (title, fields, save, options) =>
    openEditor(
      ctx,
      title,
      fields,
      async (values, photos, token) => {
        editRevision = token;
        try {
          await save(values, photos);
        } finally {
          editRevision = null;
        }
      },
      options,
    );
  const state = transient.get(key) || {
    closed: new Set(),
    scroll: 0,
    selected: null,
    prototype: "",
    open: false,
    logOpen: false,
  };
  if (!state.view) {
    state.view = "checklist";
    try {
      const preferred = localStorage.getItem("bs-instruction-view");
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
    feedback = activity(),
    notice = feedback.root;
  notice.classList.add("wi-save-status");
  notice.setAttribute("role", "status");
  notice.hidden = true;
  function saveStatus(message = "") {
    feedback.update(message, message === "Saving…");
  }
  async function change(reason, fn) {
    if (saving) throw Error("Wait for the current instruction save to finish.");
    const next = structuredClone(data);
    fn(next);
    saving = true;
    host.inert = true;
    saveStatus("Saving…");
    try {
      const result = await repository.save(
        data,
        next,
        reason,
        editRevision ?? ctx.client.state.project.revision,
      );
      data = result.data;
      state.idMap = result.idMap || {};
      for (const name of ["selected", "detailTarget"])
        state[name] = state.idMap[state[name]] || state[name];
      render();
      saveStatus();
    } catch (error) {
      saveStatus();
      throw error;
    } finally {
      saving = false;
      host.inert = false;
    }
  }
  async function attempt(reason, fn) {
    try {
      await change(reason, fn);
    } catch (e) {
      saveStatus(e.message);
      ctx.notify(e.message);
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
    const pagePosition = {
      top: window.scrollY,
      left: window.scrollX,
      behavior: "instant",
    };
    state.viewScroll ||= {};
    state.viewScroll[state.view] = pane?.scrollTop || 0;
    state.view = view;
    try {
      localStorage.setItem("bs-instruction-view", view);
    } catch {}
    state.scroll = state.viewScroll[view] || 0;
    render(state.scroll);
    if (view === "details" && state.selected) select(state.selected);
    if (view === "checklist" && state.detailTarget) {
      const target = pane.querySelector(
        '[data-detail-id="' + state.detailTarget + '"]',
      );
      if (target) {
        scrollWithinPane(target.closest(".wi-checklist-row"));
        target.focus({ preventScroll: true });
      }
    }
    window.scrollTo(pagePosition);
  }
  function openDetails(stepId, entryId = null) {
    const step = data.steps.find((s) => s.id === stepId),
      entry = step?.entries.find((e) => e.id === entryId);
    state.detailTarget = entryId || stepId;
    state.selected = stepId;
    state.closed.delete(stepId);
    if (entry) {
      state.closed.delete(entry.id);
      if (entry.parentId) state.closed.delete(entry.parentId);
    }
    setView("details");
    state.detailTarget = entryId || stepId;
    const target = entryId
      ? pane.querySelector('[data-wi-entry="' + entryId + '"]')
      : pane.querySelector('[data-wi-step="' + stepId + '"]');
    if (target) {
      scrollWithinPane(target);
      const heading = target.querySelector(":scope > summary h3");
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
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
      saveStatus(
        "The browser could not save your checklist progress. Your previous checks are kept.",
      );
      render();
    }
  }
  function section(title, role, open = true) {
    return window.BSUI.section({ title, role, open });
  }
  function compactTools(tools, title) {
    const controls = [...tools.children];
    const more = editButton("⋯", () =>
      contextMenu(more, null, controls.slice(1).map(contextAction), {
        label: title + " actions",
      }),
    );
    more.setAttribute("aria-label", "Actions for " + title);
    more.setAttribute("aria-haspopup", "menu");
    tools.bsControls = controls;
    tools.replaceChildren(controls[0], more);
  }
  function showContextActions(anchor, event, tools) {
    event.preventDefault();
    event.stopPropagation();
    const page = host.closest(".project-part-page");
    contextMenu(
      anchor,
      event,
      isEditing()
        ? tools.map(contextAction)
        : [{ label: "Edit page", run: () => page?.bsEditPage?.() }],
    );
  }
  function disclosure(title, id, classes) {
    const root = node("details", "", classes),
      summary = node("summary"),
      heading = node("h3", title);
    root.open = !state.closed.has(id);
    summary.append(heading);
    root.append(summary);
    root.addEventListener("contextmenu", (event) => {
      showContextActions(
        summary,
        event,
        summary.querySelector(".wi-tools")?.bsControls || [],
      );
    });
    root.ontoggle = () =>
      root.open ? state.closed.delete(id) : state.closed.add(id);
    return { root, summary };
  }
  function select(id) {
    id = state.idMap?.[id] || id;
    state.selected = id;
    state.detailTarget = id;
    const target = pane.querySelector('[data-wi-step="' + id + '"]');
    if (!target) return;
    target.open = true;
    state.closed.delete(id);
    scrollWithinPane(target);
    for (const b of list.querySelectorAll("button[data-id]"))
      b.setAttribute("aria-current", String(b.dataset.id === id));
    for (const tile of pane.querySelectorAll("[data-wi-step]"))
      tile.dataset.selected = String(tile.dataset.wiStep === id);
  }
  function scrollWithinPane(target) {
    pane.scrollTo({
      top:
        pane.scrollTop +
        target.getBoundingClientRect().top -
        pane.getBoundingClientRect().top,
      behavior: "instant",
    });
  }
  function showStep(step = null, draft = null) {
    editor(
      draft ? "Review instruction draft" : step ? "Edit step" : "Add step",
      instructionFields(draft || step || {}),
      async (values, photos) => {
        let id = step?.id || crypto.randomUUID();
        state.open = true;
        state.closed.delete(id);
        state.selected = id;
        await change(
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
        id = state.idMap?.[id] || id;
        select(id);
        pane
          .querySelector('[data-wi-step="' + id + '"] .wi-add-entry')
          ?.focus({ preventScroll: true });
      },
      {
        photos: step?.photos || [],
        saveLabel: draft ? "Save reviewed instruction" : "Save step",
        onSaved: () => {
          select(state.selected);
          pane
            .querySelector(
              '[data-wi-step="' + state.selected + '"] .wi-add-entry',
            )
            ?.focus({ preventScroll: true });
        },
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
      instructionFields(entry || {}),
      async (values, photos) => {
        const id = entry?.id || crypto.randomUUID();
        state.closed.delete(step.id);
        state.closed.delete(id);
        if (parentId) state.closed.delete(parentId);
        await change(entry ? "Entry updated" : "Entry added", (next) => {
          const owner = next.steps.find((s) => s.id === step.id),
            updated = {
              ...entry,
              ...values,
              type: entry?.type || "Action",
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
      async (values, photos) => {
        state.logOpen = true;
        state.prototype = "";
        await change(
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
      "Update assembly instructions",
      [
        {
          key: "target",
          label: "Instruction destination",
          value: "new",
          options,
        },
        ...instructionFields(draft),
      ],
      async (values, photos) => {
        const id =
          values.target === "new" ? crypto.randomUUID() : values.target;
        state.closed.delete(id);
        state.selected = id;
        await change(
          "Reviewed development outcome saved to instructions",
          (next) => {
            const old = next.steps.find((s) => s.id === id),
              updated = {
                ...old,
                id,
                title: values.title,
                checklistNote: values.checklistNote,
                detailedNote: values.detailedNote,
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
          },
        );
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
      const tile = disclosure(entry.title, entry.id, "wi-entry");
      tile.root.dataset.wiEntry = entry.id;
      tile.root.dataset.section = "instruction-record";
      const grip = editButton("⠿", () => {});
      grip.classList.add("wi-grip");
      grip.title =
        "Drag this entry; the instruction pane scrolls near its edges.";
      tile.summary.prepend(grip);
      const tools = node("span", "", "wi-tools");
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
      tools.append(...(repository.entryActions?.(entry) || []));
      compactTools(tools, entry.title);
      tile.summary.append(tools);
      const body = node("div", "", "wi-entry-body");
      instructionCopy(body, entry);
      photoGallery(body, entry.photos);
      if (
        !entry.parentId &&
        step.entries.some((child) => child.parentId === entry.id)
      ) {
        const children = node("div", "", "wi-nested");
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
  function render(scrollOverride = null) {
    for (const dispose of cleanup) dispose?.();
    cleanup = [];
    const top = scrollOverride ?? pane?.scrollTop ?? state.scroll;
    if (!data.steps.some((step) => step.id === state.selected))
      state.selected = data.steps[0]?.id || null;
    host.replaceChildren();
    const instructions = section(
        "Assembly instructions",
        "work-instructions",
        state.open !== false,
      ),
      toolbar = node("div", "", "wi-toolbar");
    instructions.root.ontoggle = () => (state.open = instructions.root.open);
    const checklist = state.view === "checklist";
    host.classList.toggle("wi-checklist-view", checklist);
    const choices = node("div", "", "wi-view-choices");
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
          "wi-checklist-progress",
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
        readButton("Back to checklist", () => setView("checklist")),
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
    const grid = node("div", "", "wi-grid");
    list = node("nav", "", "wi-list");
    list.setAttribute("aria-label", "Instruction list");
    pane = node("div", "", "wi-instruction-pane");
    pane.setAttribute("role", "region");
    pane.setAttribute("aria-label", "Instruction steps (scrollable)");
    pane.tabIndex = 0;
    pane.onscroll = () => (state.scroll = pane.scrollTop);
    grid.append(list, pane);
    if (!checklist)
      cleanup.push(
        initSplitPanes(grid, {
          key: "instructions-" + key,
          panes: [
            {
              key: "instructions",
              name: "instruction list",
              selector: ".wi-list",
            },
          ],
        }),
      );
    instructions.body.append(grid);
    host.append(instructions.root);
    if (checklist)
      renderChecklist(pane, data.steps, state.checked, checkTasks, openDetails);
    else {
      for (const [index, step] of data.steps.entries()) {
        const nav = readButton(
          String(index + 1).padStart(2, "0") + " " + step.title,
          () => select(step.id),
        );
        nav.dataset.id = step.id;
        nav.setAttribute("aria-label", "Show instruction " + step.title);
        nav.setAttribute("aria-current", String(state.selected === step.id));
        list.append(nav);
        const tile = disclosure(step.title, step.id, "wi-step");
        tile.root.dataset.wiStep = step.id;
        tile.root.dataset.selected = String(state.selected === step.id);
        tile.root.dataset.section = "step";
        const number = node(
            "span",
            String(index + 1).padStart(2, "0"),
            "wi-step-number",
          ),
          grip = editButton("⠿", () => {});
        grip.classList.add("wi-grip");
        grip.title =
          "Drag this step; the instruction pane scrolls near its edges.";
        tile.summary.prepend(number, grip);
        const tools = node("span", "", "wi-tools");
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
        if (repository.stepActions)
          tools.append(...repository.stepActions(step, ctx, item));
        compactTools(tools, step.title);
        tile.summary.append(tools);
        nav.addEventListener("contextmenu", (event) =>
          showContextActions(nav, event, tools.bsControls),
        );
        const body = node("div", "", "wi-step-body");
        instructionCopy(body, step);
        photoGallery(body, step.photos);
        if (step.sourceLogId) {
          const source = data.logs.find((l) => l.id === step.sourceLogId);
          if (source)
            body.append(
              readButton("Development source: " + source.title, () => {
                state.logOpen = true;
                const log = host.querySelector(
                  '[data-wi-log="' + source.id + '"]',
                );
                if (log) {
                  log.closest('[data-section="development-log"]').open = true;
                  log.open = true;
                  log.scrollIntoView({ block: "center" });
                }
              }),
            );
        }
        const entries = node("div", "", "wi-entry-list");
        entries.dataset.wiList = step.id;
        renderEntries(step, null, entries);

        const add = createButton("Add entry", () => showEntry(step));
        add.classList.add("wi-add-entry");
        body.append(entries, add);
        if (repository.revisions)
          body.append(repository.revisions(step, ctx, item));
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
      list.append(createButton("Add step", () => showStep()));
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
    const logTools = node("div", "", "wi-toolbar");
    logTools.append(editButton("Add development entry", () => showLog(), ""));
    const label = node("label", "Prototype / attempt "),
      filter = node("select");
    filter.setAttribute("aria-label", "Filter development by prototype");
    filter.dataset.pageRead = "";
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
      const tile = disclosure(entry.title, entry.id, "wi-log");
      tile.root.dataset.wiLog = entry.id;
      const meta = node(
        "span",
        [entry.prototype, new Date(entry.createdAt).toLocaleDateString()]
          .filter(Boolean)
          .join(" · "),
        "muted",
      );
      tile.summary.append(meta);
      const body = node("div", "", "wi-log-body");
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
        editButton("Update assembly instructions", () => promote(entry)),
        ...(repository.logActions?.(entry) || []),
      );
      body.append(actions);
      tile.root.append(body);
      log.body.append(tile.root);
    }
    host.append(log.root);
    repository.appendRetained?.(host, ctx, item);
    host.append(notice);
    if (host.isConnected) pane.scrollTop = top;
    else
      requestAnimationFrame(() => {
        if (pane.isConnected) pane.scrollTop = top;
      });
  }
  render();
  return host;
}
