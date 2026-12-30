import { routedTo } from "./departments.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { orderAction, orderHelp } from "./visibility.js";
import { partLabel } from "../project-presentation.js";
import { beginActivity } from "../activity-feedback.js";
import { action } from "./controls.js";
import { operationGrip } from "./drag.js";
import { icon } from "./icons.js";
import { operationStatus } from "./workflow.js";

// Part setups, single builds and released orders share a single sequence.
// The active operation owns the editor, so neither navigation nor status
// changes require a modal, a second list, or a second copy of any field.
export function setupWindow({
  item,
  close,
  select,
  move,
  complete,
  setupOnly = false,
}) {
  const dialog = node("div", "", "mfg-workbook");
  dialog.setAttribute("role", "region");
  dialog.setAttribute("aria-label", "Manufacturing setup");
  if (setupOnly) dialog.classList.add("wo-setup");
  const heading = node("div", "", "mfg-caption"),
    count = node("span"),
    meter = node("progress");
  meter.setAttribute("aria-label", "Operations completed");
  const dismiss = action("", close, { read: true });
  dismiss.setAttribute("aria-label", move ? "Close setup" : "Close work order");
  dismiss.append(icon("close"));
  heading.append(node("strong", partLabel(item)), count, meter, dismiss);
  if (move) {
    heading.firstChild.remove();
    dismiss.remove();
    if (setupOnly) heading.hidden = true;
  }
  const chain = node("div", "", "mfg-chain");
  chain.setAttribute("role", "group");
  chain.setAttribute("aria-label", "Operation sequence");
  const strip = node("div", "", "mfg-strip");
  const pages = node("nav", "", "mfg-pages");
  pages.setAttribute("aria-label", "Setup pages");
  // Changing setup pages can flush edits. Arrows move focus only so that
  // scanning a long strip never triggers saves or a supplier request.
  pages.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tabs = [...pages.querySelectorAll("button[aria-pressed]:enabled")];
    const i = tabs.indexOf(event.target);
    if (i < 0) return;
    const next = {
      ArrowRight: (i + 1) % tabs.length,
      ArrowLeft: (i + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].focus();
  });
  strip.append(pages);
  const editor = node("div", "", "mfg-inline-editor");
  editor.id = "mfg-editor-" + crypto.randomUUID();
  const sheet = node("div", "", "mfg-sheet"),
    footer = node("div", "", "mfg-footer");
  const notice = node("div", "", "mfg-handoff-error");
  notice.setAttribute("role", "status");
  editor.append(strip, notice, sheet, footer);
  dialog.append(heading, chain);

  function sequence(operations, selected) {
    const { team, purchasing } = featureVisibility();
    const origin = purchasing ? "Source / vendor" : "Source";
    chain.classList.toggle("wo-solo", !setupOnly && !team);
    const labels = node("div", "", "mfg-ruler mfg-head");
    for (const caption of setupOnly
      ? ["Operation", origin]
      : ["Operation", "Complete", ...(team ? ["Assigned to"] : []), origin])
      labels.append(node("span", caption));
    chain.replaceChildren(labels);
    const rows = operations.map((op, i) => {
      const row = node("div", "", "mfg-operation mfg-chain-row");
      const line = node("div", "", "mfg-op-summary");
      const reveal = action("", () => select(op), { read: true });
      reveal.classList.add("mfg-reveal");
      const expanded = selected === op;
      const name = op.title || "Choose operation";
      reveal.setAttribute("aria-expanded", String(expanded));
      if (expanded) reveal.setAttribute("aria-controls", editor.id);
      reveal.setAttribute("aria-label", "Operation " + (i + 1) + ", " + name);
      const title = node("span", "", "mfg-overview"),
        owner = node("span", "", "mfg-owner"),
        source = node("span", "", "wo-source"),
        state = node("label", "", "mfg-state"),
        check = node("input");
      title.append(node("span", i + 1), node("span", name));
      check.type = "checkbox";
      check.setAttribute("aria-label", name + " complete");
      check.addEventListener("change", () => {
        // Commit through the same checked transaction as the footer.
        // Never imply success before any required receipt has posted.
        check.checked = !check.checked;
        if (check.disabled || !check.closest(".project-part-page.is-editing"))
          return;
        complete(op);
      });
      state.append(check);
      reveal.append(title);
      if (team && !setupOnly) reveal.append(owner);
      reveal.append(source, icon(expanded ? "down" : "right"));
      if (!expanded && op.note) {
        const preview = node("small", "", "wo-note-preview");
        preview.append(node("strong", "WO notes"), node("span", op.note));
        preview.title = op.note;
        reveal.append(preview);
      }
      line.append(reveal);
      if (!setupOnly) line.append(state);
      row.append(line);
      if (expanded) row.append(editor);
      if (move) {
        row.dataset.mfgOperation = op.id;
        if (!op.progress && operations.length > 1) {
          operationGrip(reveal, row, chain, (id, after) => move(op, id, after));
          title.firstElementChild.title =
            reveal.getAttribute("aria-description");
        }
      }
      chain.append(row);
      return (entry) => {
        owner.textContent = entry.owner;
        source.textContent = purchasing
          ? entry.vendor
          : op.source === "outside"
            ? "Outside"
            : "In house";
        if (setupOnly) {
          reveal.setAttribute("aria-description", source.textContent);
          return;
        }
        row.dataset.bucket = entry.bucket;
        if (entry.bucket === "ready") row.setAttribute("aria-current", "step");
        else row.removeAttribute("aria-current");
        check.checked = entry.complete;
        check.toggleAttribute("data-requires-edit", !entry.disabled);
        check.disabled =
          !!entry.disabled || !check.closest(".project-part-page.is-editing");
        state.title =
          entry.reason || (entry.complete ? "Reopen " : "Complete ") + name;
        check.setAttribute("aria-description", state.title);
        reveal.setAttribute(
          "aria-description",
          [
            entry.complete ? "Complete" : "Not complete",
            team && entry.owner,
            source.textContent,
            !expanded && op.note && "WO notes · " + op.note,
          ]
            .filter(Boolean)
            .join(", "),
        );
      };
    });
    return (entries) => {
      const done = entries.filter((e) => e.complete).length;
      count.textContent = done + " of " + entries.length + " complete";
      meter.max = entries.length || 1;
      meter.value = done;
      // Saving a structural edit can notify listeners before the new rows mount.
      if (rows.length === entries.length)
        rows.forEach((update, i) => update(entries[i]));
    };
  }
  function focusSelected() {
    const control = chain.querySelector('.mfg-reveal[aria-expanded="true"]');
    if (!control) return;
    control.focus({ preventScroll: true });
    const bounds = control.getBoundingClientRect();
    const top = parseFloat(getComputedStyle(control).scrollMarginTop) || 0;
    if (bounds.top < top || bounds.bottom > window.innerHeight * 0.72)
      control.scrollIntoView({ block: "start" });
    const tab = pages.querySelector('[aria-pressed="true"]');
    if (tab && pages.scrollWidth > pages.clientWidth)
      pages.scrollLeft = tab.offsetLeft - pages.offsetLeft;
  }
  return {
    dialog,
    sequence,
    focusSelected,
    strip,
    pages,
    sheet,
    footer,
    notice,
  };
}

// Buying, receiving and advancing the job are distinct transactions. The
// footer submits only the displayed operation and only after its edits save.
export function handoffControls({
  book,
  ctx,
  draft,
  op,
  routes,
  directory,
  entryDrafts,
  close,
  select,
  refresh,
}) {
  const { footer, notice, dialog } = book;
  const hint = node("div", "", "mfg-hint");
  const read = action(
    "Edit to update",
    () => dialog.closest(".project-part-page")?.bsEditPage(),
    { read: true },
  );
  read.classList.add("mfg-enable-edit");
  const finish = action("Complete", (event) => {
    if (event.detail > 1) return;
    sync();
    if (!finish.disabled && !finish.hidden) record("complete");
  });
  finish.classList.add("mfg-complete");
  const done = action("Done", close, { read: true });
  done.classList.add("mfg-close");
  footer.replaceChildren(hint, read, done, finish);
  let pending = false;
  function reason() {
    if (routes.unavailable)
      return "Workflow unavailable. Refresh to try again.";
    if (dialog.querySelector(".route-po[data-unsaved-page-edit]"))
      return "Finish or cancel the PO edit first.";
    if (entryDrafts.size) return "Finish or cancel the open detail first.";
    if (draft.error) return "Retry the failed save first.";
    if (
      pending ||
      draft.busy ||
      draft.dirty ||
      directory.saving ||
      !routes.ready
    )
      return "Waiting for changes to save…";
    if (routes.activeBatch(op)) return "Use the batch handoffs in General.";
    const link = routes.status(op);
    if (link && !link.received)
      return !featureVisibility().purchasing
        ? orderHelp
        : link.label === "Draft"
          ? "Place the draft order first."
          : "Receive remaining items first.";
    const blocker = directory.blocker(op);
    if (blocker)
      return blocker === "Needs vendor"
        ? "Choose a vendor in General."
        : "Assign a person in General.";
    const phase = operationStatus(draft.plan.operations, op);
    if (phase.action === "order")
      return directory.current("vendors", op)
        ? orderAction()
        : "Mark ordered in General.";
    if (phase.action === "receive") return "Mark received in General.";
    return phase.action === "complete"
      ? ""
      : "Finish the current operation first.";
  }
  function sync() {
    if (!op || !draft.plan.operations.includes(op)) return;
    const steps = draft.plan.operations;
    const current = steps.find(
      (step) => step.title?.trim() && step.progress?.stage !== "completed",
    );
    if (
      notice.hasAttribute("data-leave-guard") &&
      !entryDrafts.size &&
      !dialog.querySelector(".route-po[data-unsaved-page-edit]")
    ) {
      delete notice.dataset.leaveGuard;
      notice.textContent = "";
    }
    const why = reason();
    finish.hidden = current !== op || !!routes.activeBatch(op);
    finish.disabled = !!why;
    finish.title = why;
    hint.replaceChildren();
    if (current && current !== op) {
      hint.append(
        "Current operation ",
        action(
          steps.indexOf(current) + 1 + " · " + current.title,
          () => select(current),
          { read: true },
        ),
      );
    } else if (!current)
      hint.textContent = steps.every(
        (step) => step.progress?.stage === "completed",
      )
        ? "All operations complete"
        : "Choose an operation.";
    else if (why) hint.textContent = why;
    else {
      const next = steps
        .slice(steps.indexOf(op) + 1)
        .find((o) => o.title?.trim() && o.progress?.stage !== "completed");
      hint.textContent = next
        ? "Next · " +
          next.title +
          " · " +
          routedTo(next, directory.current("people", next))
        : "Last operation";
    }
  }
  async function record(transition) {
    if (
      pending ||
      draft.busy ||
      draft.dirty ||
      entryDrafts.size ||
      directory.saving ||
      !routes.ready ||
      dialog.querySelector(".route-po[data-unsaved-page-edit]")
    )
      return;
    if (transition === "complete" && reason()) {
      notice.textContent = reason();
      return;
    }
    pending = true;
    delete notice.dataset.leaveGuard;
    notice.textContent = "";
    const end = beginActivity(footer, "Recording progress…");
    try {
      await draft.advance(op, transition);
      if (!dialog.isConnected) return;
      if (transition === "complete") {
        const next = draft.plan.operations.find(
          (s) => s.title?.trim() && s.progress?.stage !== "completed",
        );
        if (next) select(next);
        else close();
      } else refresh();
    } catch (error) {
      if (error.status === 401) return ctx.signIn();
      const message =
        error instanceof TypeError || error instanceof SyntaxError
          ? "Could not verify progress. Retry or reload this part."
          : error.message;
      notice.textContent = message;
      if (!dialog.isConnected) ctx.notify(message);
    } finally {
      pending = false;
      end();
      if (footer.contains(finish)) sync();
    }
  }
  return { sync, record };
}
