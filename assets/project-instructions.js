import { readControl } from "./part-page-mode.js?v=instruction-workspace-20261128";
import { contextMenu } from "./context-menu.js";
import { instructionWorkspaceState } from "./project-instruction-state.js";
import { node } from "./workshop-ui.js?v=workshop-values-20261128";
import {
  instructionTree,
  recordTree,
  recordParentAllowed,
} from "./project-instruction-model.js?v=instruction-workspace-20261128";
import {
  editStep,
  editRecord,
  retireInstruction,
} from "./project-editors.js?v=instruction-workspace-20261128";
import { partHistoryPrompt } from "./project-part-history.js?v=instruction-workspace-20261128";
import {
  recordVersionView,
  savedPartView,
} from "./project-information.js?v=instruction-workspace-20261128";
import { initSplitPanes } from "./split-panes.js";

const button = (...args) => window.BSUI.button(...args);
// Reading instructions are static sections; only historical disclosures collapse.
function instructionSection(title, role) {
  const root = node("section", "", "ui-section project-instruction-card");
  root.dataset.section = role;
  const header = node("header", "", "ui-section__header"),
    heading = node("h3", title, "ui-section__title"),
    aside = node("span", "", "ui-section__aside"),
    body = node("div", "", "ui-section__body");
  header.tabIndex = 0;
  header.append(heading, aside);
  root.append(header, body);
  return { root, header, title: heading, aside, body };
}
function ordering(tile, id, ids, index, save, type) {
  const move = (delta) => {
    const next = [...ids],
      to = index + delta;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to], next[index]];
    return save(next);
  };
  tile.dataset.reorderable = "";
  tile.draggable = true;
  const owns = (event) =>
    event.target.closest(
      type === "application/x-bs-instruction"
        ? "[data-instruction-id]"
        : "[data-record-id]",
    ) === tile;
  tile.addEventListener("dragstart", (event) => {
    console.debug(
      "instruction-drag",
      "dragstart",
      id,
      event.target.tagName,
      owns(event),
      [...event.dataTransfer.types],
    );
    if (!owns(event)) return;
    if (event.target.closest("button,a,input,textarea,select")) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(type, id);
    tile.classList.add("is-instruction-dragging");
    console.debug(
      "instruction-drag",
      "start-finished",
      event.defaultPrevented,
      [...event.dataTransfer.types],
    );
  });
  tile.addEventListener("dragend", () => {
    tile.classList.remove("is-instruction-dragging");
    tile
      .closest('[data-section="work-instructions"]')
      ?.querySelectorAll(".is-instruction-drop-target")
      .forEach((el) => el.classList.remove("is-instruction-drop-target"));
  });
  tile.addEventListener("dragover", (event) => {
    console.debug(
      "instruction-drag",
      "dragover",
      id,
      event.target.tagName,
      owns(event),
      [...event.dataTransfer.types],
    );
    if (!owns(event) || ![...event.dataTransfer.types].includes(type)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    tile.classList.add("is-instruction-drop-target");
  });
  tile.addEventListener("dragleave", (event) => {
    if (!tile.contains(event.relatedTarget))
      tile.classList.remove("is-instruction-drop-target");
  });
  tile.addEventListener("drop", (event) => {
    console.debug(
      "instruction-drag",
      "drop",
      id,
      event.target.tagName,
      owns(event),
      [...event.dataTransfer.types],
    );
    if (!owns(event)) return;
    tile.classList.remove("is-instruction-drop-target");
    const source = event.dataTransfer.getData(type);
    if (!ids.includes(source) || source === id) return;
    event.preventDefault();
    event.stopPropagation();
    const next = ids.filter((value) => value !== source);
    next.splice(index, 0, source);
    void save(next);
  });
  tile.addEventListener("keydown", (event) => {
    if (
      owns(event) &&
      event.altKey &&
      ["ArrowUp", "ArrowDown"].includes(event.key)
    ) {
      event.preventDefault();
      event.stopPropagation();
      move(event.key === "ArrowUp" ? -1 : 1);
    }
  });
  const header = tile.querySelector(":scope > .ui-section__header");
  header.dataset.reorderable = "";
  header.draggable = true;
  header.title =
    "Drag this tile to reorder within its group, or focus the header and press Alt + Up/Down.";
  const grip = node("span", "⠿", "project-instruction-grip");
  grip.dataset.pageEdit = "";
  grip.setAttribute("aria-hidden", "true");
  header.prepend(grip);
  return [
    ...(index ? [button("Move up", () => move(-1), { variant: "quiet" })] : []),
    ...(index < ids.length - 1
      ? [button("Move down", () => move(1), { variant: "quiet" })]
      : []),
  ];
}
function revisions(ctx, item, step) {
  const section = window.BSUI.section({
      title: "Instruction revisions",
      role: "instruction-revisions",
      countLabel: ["saved", "saved"],
    }),
    list = node("div"),
    status = node("p"),
    more = button("Load earlier instruction revisions", () => load());
  status.setAttribute("role", "status");
  readControl(more);
  more.hidden = true;
  const create = button("Create a Revision", () =>
    partHistoryPrompt(ctx, item, create, {
      scope: step,
      path: "/steps/" + step.id + "/revisions",
    }),
  );
  section.body.append(
    node("p", "Working revision " + step.revision_level, "muted"),
    create,
    list,
    status,
    more,
  );
  let cursor = null,
    loaded = false,
    busy = false;
  const seen = new Set();
  async function load() {
    if (busy) return;
    busy = true;
    more.disabled = true;
    try {
      const query = new URLSearchParams({
          instruction: step.id,
          type: "instruction_revisions",
          limit: "20",
          ...(cursor ? { cursor } : {}),
        }),
        page = await ctx.client.request(
          "/" + ctx.projectId + "/history?" + query,
        );
      cursor = page.nextCursor;
      section.setCount(page.total);
      for (const event of page.entries) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        const entry = window.BSUI.section({
            title: "Revision " + event.payload.level,
            role: "instruction-revision",
          }),
          date = node(
            "time",
            event.created_at.slice(0, 10),
            "ui-revision-date",
          );
        date.dateTime = event.created_at;
        entry.count.remove();
        entry.aside.remove();
        entry.header.classList.add("ui-revision-header");
        entry.header.append(
          date,
          node(
            "span",
            event.payload.entryDetails?.whatChanged || "",
            "ui-revision-change",
          ),
        );
        let opened = false,
          reading = false;
        entry.root.addEventListener("toggle", async () => {
          if (!entry.root.open || opened || reading) return;
          reading = true;
          try {
            const detail = await ctx.client.request(
              "/" + ctx.projectId + "/history/" + event.id,
            );
            entry.body.replaceChildren(savedPartView(ctx, detail.event));
            opened = true;
          } catch (error) {
            entry.body.replaceChildren(node("p", error.message));
          } finally {
            reading = false;
          }
        });
        list.append(entry.root);
      }
      more.hidden = !cursor;
      loaded = true;
      status.textContent = page.total ? "" : "No saved instruction revisions.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      more.disabled = false;
    }
  }
  section.root.addEventListener("toggle", () => {
    if (section.root.open && !loaded) load();
  });
  return section.root;
}
export function workInstructions(ctx, item) {
  const state = ctx.client.state,
    tree = instructionTree(
      state.steps.filter((row) => row.item_id === item.id),
    ),
    active = [...tree.byId.values()].filter(tree.active),
    workspace = instructionWorkspaceState(ctx.projectId, item.id),
    section = window.BSUI.section({
      title: "Work instructions",
      role: "work-instructions",
      open: workspace.open,
    });
  section.root.classList.add("project-instruction-workspace");
  section.root.addEventListener("toggle", () => {
    workspace.open = section.root.open;
  });
  const refresh = ctx.refresh;
  ctx = {
    ...ctx,
    refresh: async () => {
      const pageTop = window.scrollY,
        created = !!workspace.pendingStep;
      const result = await refresh();
      if (result !== false && !created)
        requestAnimationFrame(() =>
          window.scrollTo({ top: pageTop, behavior: "instant" }),
        );
      return result;
    },
  };
  const action = async (path, data) => {
    try {
      await ctx.client.write(ctx.projectId, path, "POST", data);
      await ctx.refresh();
      ctx.notify("Saved.");
    } catch (error) {
      ctx.notify(error.message);
    }
  };
  window.BSUI.sectionActions(section.body, {
    primary: button("Add step", () => editStep(ctx)),
  });
  function editMenu(block, controls, label, readActions = []) {
    const trigger = readControl(
      button("⋯", () => open(null), {
        variant: "quiet",
        small: true,
      }),
    );
    trigger.setAttribute("aria-label", label + " actions");
    trigger.setAttribute("aria-haspopup", "menu");
    const open = (event) => {
      const page = section.root.closest(".project-part-page");
      const viewing = page && !page.classList.contains("is-editing");
      contextMenu(
        trigger,
        event,
        viewing
          ? [
              { label: "Edit page", run: () => page.bsEditPage?.() },
              ...readActions,
            ]
          : [
              ...controls.map((control) => ({
                label: control.textContent,
                run: () => control.click(),
              })),
              ...readActions,
            ],
        { label: label + " actions" },
      );
    };
    block.aside.append(trigger);
    trigger.addEventListener("click", (event) => event.stopPropagation());
    block.root.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      open(event);
    });
    block.header.addEventListener("keydown", (event) => {
      if (
        event.key === "ContextMenu" ||
        (event.shiftKey && event.key === "F10")
      ) {
        event.preventDefault();
        event.stopPropagation();
        open(null);
      }
    });
    return open;
  }
  function render(parentId, holder) {
    const siblings = tree.children(parentId).filter(tree.active),
      ids = siblings.map((row) => row.id);
    for (const [index, step] of siblings.entries()) {
      const block = instructionSection(
          step.title,
          step.is_group ? "instruction-group" : "step",
        ),
        save = (ids) =>
          action("/items/" + item.id + "/steps/reorder", { ids, parentId }),
        order = ordering(
          block.root,
          step.id,
          ids,
          index,
          save,
          "application/x-bs-instruction",
        );
      const records = state.records
        .filter((row) => row.step_id === step.id)
        .sort(
          (a, b) =>
            a.sort_order - b.sort_order ||
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
        );
      block.root.dataset.instructionId = step.id;
      block.header.prepend(
        node(
          "span",
          String(
            activeOrder.findIndex((row) => row.id === step.id) + 1,
          ).padStart(2, "0"),
          "project-instruction-number",
        ),
      );
      block.body.append(node("p", step.body, "project-instruction-text"));
      const add = button("Add entry", () =>
        editRecord(ctx, { stepId: step.id }),
      );
      window.BSUI.sectionActions(block.body, { primary: add });
      const openMenu = editMenu(
        block,
        [
          add,
          button("Edit step", () => editStep(ctx, step)),
          ...(step.is_group
            ? [
                button("Add child instruction", () =>
                  editStep(ctx, null, { parentId: step.id }),
                ),
              ]
            : []),
          ...order,
          button("Archive step", () => retireInstruction(ctx, step)),
        ],
        step.title,
      );
      block.root.bsInstructionMenu = openMenu;
      block.root.bsInstructionAdd = add;
      block.header.addEventListener("click", (event) => {
        if (!event.target.closest("button,a,input,textarea,select"))
          choose(step.id, true);
      });
      const entries = recordTree(records);
      function renderRecords(parentRecordId, holder) {
        const siblings = entries.children(parentRecordId);
        for (const [recordIndex, record] of siblings.entries()) {
          const entry = instructionSection(record.title, "instruction-record"),
            fileIds = state.file_links
              .filter((link) => link.record_id === record.id && link.active)
              .map((link) => link.file_id),
            event = state.record_events.find(
              (event) => event.record_id === record.id,
            );
          entry.root.dataset.recordId = record.id;
          entry.body.append(
            recordVersionView(
              ctx,
              { ...record, fileIds },
              "Record",
              state.files,
              { compact: true },
            ),
          );
          const order = ordering(
            entry.root,
            record.id,
            siblings.map((row) => row.id),
            recordIndex,
            (ids) =>
              action("/steps/" + step.id + "/reorder-records", {
                ids,
                parentRecordId,
              }),
            "application/x-bs-record",
          );
          editMenu(
            entry,
            [
              button("Edit entry", () => editRecord(ctx, { record })),
              ...(recordParentAllowed(records, null, record.id)
                ? [
                    button("Add nested entry", () =>
                      editRecord(ctx, {
                        stepId: step.id,
                        parentRecordId: record.id,
                      }),
                    ),
                  ]
                : []),
              ...order,
            ],
            record.title,
            event
              ? [
                  {
                    label: "Entry details",
                    run: () => ctx.openHistory(item.id, event.id),
                  },
                ]
              : [],
          );
          const children = node("div", "", "project-instruction-children");
          renderRecords(record.id, children);
          if (children.childElementCount) entry.body.append(children);
          holder.append(entry.root);
        }
      }
      renderRecords(null, block.body);
      render(step.id, block.body);
      block.body.append(revisions(ctx, item, step));
      const subtree = new Set(tree.subtree(step.id).map((row) => row.id));
      const next = activeOrder
        .slice(activeOrder.findIndex((row) => row.id === step.id) + 1)
        .find((row) => !subtree.has(row.id));
      if (next) {
        const footer = node("footer", "", "project-instruction-next");
        footer.append(
          readControl(
            button("Next: " + next.title, () => choose(next.id, true), {
              variant: "quiet",
              small: true,
            }),
          ),
        );
        block.body.append(footer);
      }
      holder.append(block.root);
    }
  }
  const panes = node("div", "", "project-panes project-instruction-panes"),
    list = node(
      "nav",
      "",
      "project-instruction-list project-stack ui-navigation-list",
    ),
    detail = node(
      "div",
      "",
      "project-main project-stack project-instruction-scroll",
    );
  detail.tabIndex = 0;
  detail.setAttribute("role", "region");
  detail.setAttribute("aria-label", "Instruction steps (scrollable)");
  detail.addEventListener("scroll", () => {
    workspace.scrollTop = detail.scrollTop;
  });
  list.addEventListener("scroll", () => {
    workspace.listScrollTop = list.scrollTop;
  });
  list.setAttribute("aria-label", "Instruction list");
  panes.append(list, detail);
  section.body.append(panes);
  const activeOrder = [];
  const collect = (parent = null) => {
    for (const step of tree.children(parent).filter(tree.active)) {
      activeOrder.push(step);
      collect(step.id);
    }
  };
  collect();
  let selected = workspace.selected;
  const choose = (value, scroll = false) => {
    selected = value;
    workspace.selected = value;
    for (const control of list.querySelectorAll("[data-instruction]"))
      control.setAttribute(
        "aria-current",
        String(control.dataset.instruction === selected),
      );
    if (scroll) {
      section.root.open = true;
      const target = detail.querySelector(
        '[data-instruction-id="' + value + '"]',
      );
      if (target) {
        detail.scrollTo({
          top:
            detail.scrollTop +
            target.getBoundingClientRect().top -
            detail.getBoundingClientRect().top,
          behavior: "instant",
        });
        workspace.scrollTop = detail.scrollTop;
      }
    }
  };
  const addChoices = (parent = null, depth = 0) => {
    for (const step of tree.children(parent).filter(tree.active)) {
      const entry = readControl(
        button(step.title, () => choose(step.id, true), { variant: "quiet" }),
      );
      entry.dataset.instruction = step.id;
      entry.style.paddingInlineStart = 12 + depth * 14 + "px";
      entry.setAttribute("aria-label", "Show instruction " + step.title);
      entry.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        choose(step.id);
        detail
          .querySelector('[data-instruction-id="' + step.id + '"]')
          ?.bsInstructionMenu?.(event);
      });
      list.append(entry);
      addChoices(step.id, depth + 1);
    }
  };
  addChoices();
  if (!active.some((step) => step.id === selected))
    selected = tree.children(null).find(tree.active)?.id;
  render(null, detail);
  if (!active.length)
    detail.append(node("p", "No work instructions yet.", "muted"));
  choose(selected);
  requestAnimationFrame(() => {
    if (!section.root.isConnected) return;
    if (workspace.pendingStep) {
      const id = workspace.pendingStep;
      workspace.pendingStep = null;
      section.root.open = true;
      section.root.closest(".project-part-page")?.bsEditPage?.();
      choose(id, true);
      const paneBox = detail.getBoundingClientRect();
      if (paneBox.bottom > innerHeight || paneBox.top < 0)
        section.root.scrollIntoView({ block: "start", behavior: "instant" });
      detail
        .querySelector('[data-instruction-id="' + id + '"]')
        ?.bsInstructionAdd?.focus({ preventScroll: true });
    } else detail.scrollTop = workspace.scrollTop;
    list.scrollTop = workspace.listScrollTop;
  });
  let returnScroll = null;
  const focus = readControl(
    button(
      "Focus instructions",
      () => {
        if (returnScroll === null) {
          returnScroll = window.scrollY;
          section.root.open = true;
          section.root.scrollIntoView({ block: "start", behavior: "instant" });
          focus.textContent = "Return to page";
        } else {
          window.scrollTo({ top: returnScroll, behavior: "instant" });
          returnScroll = null;
          focus.textContent = "Focus instructions";
        }
      },
      { variant: "quiet", small: true },
    ),
  );
  focus.addEventListener("click", (event) => event.stopPropagation());
  section.aside.append(focus);
  initSplitPanes(panes, {
    key: "project-instructions",
    panes: [
      {
        key: "instructions",
        selector: ".project-instruction-list",
        name: "instruction list",
      },
    ],
  });
  const retired = [...tree.byId.values()].filter(
    (row) =>
      row.retired_at &&
      (!row.parent_id || tree.active(tree.byId.get(row.parent_id))),
  );
  if (retired.length) {
    const archive = window.BSUI.section({
      title: "Archived instructions",
      role: "instruction-archive",
      count: retired.length,
    });
    for (const step of retired)
      archive.body.append(
        node("p", step.title),
        node("p", step.archive_reason || "", "project-instruction-text"),
        button("Restore " + step.title, () =>
          action("/steps/" + step.id + "/restore", {}),
        ),
        revisions(ctx, item, step),
      );
    section.body.append(archive.root);
  }
  return section.root;
}
