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

export function setupWindow({ item, close, select, move, setupOnly = false }) {
  const dialog = node("dialog", "", "mfg-workbook");
  dialog.setAttribute("aria-label", "Manufacturing setup");
  if (setupOnly) dialog.classList.add("wo-setup");
  const heading = node("div", "", "mfg-caption"),
    count = node("span");
  const dismiss = action("", close, { read: true });
  dismiss.setAttribute("aria-label", "Close setup");
  dismiss.append(icon("close"));
  heading.append(node("strong", partLabel(item)), count, dismiss);
  const chain = node("div", "", "mfg-chain");
  chain.setAttribute("role", "group");
  chain.setAttribute("aria-label", "Operation sequence");
  const strip = node("div", "", "mfg-strip");
  const pages = node("nav", "", "mfg-pages");
  pages.setAttribute("aria-label", "Setup pages");
  const title = node("strong");
  strip.append(title, pages);
  const sheet = node("div", "", "mfg-sheet"),
    footer = node("div", "", "mfg-footer");
  const notice = node("div", "", "mfg-handoff-error");
  notice.setAttribute("role", "status");
  dialog.append(heading, chain, strip, notice, sheet, footer);
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  function sequence(operations, selected) {
    const { team, purchasing } = featureVisibility();
    const origin = purchasing ? "Source / vendor" : "Source";
    chain.classList.toggle("wo-solo", !setupOnly && !team);
    const labels = node("div", "", "mfg-ruler");
    for (const caption of setupOnly
      ? ["#", "Operation", origin]
      : ["#", "Operation", "Status", ...(team ? ["Assigned to"] : []), origin])
      labels.append(node("span", caption));
    chain.replaceChildren(labels);
    const rows = operations.map((op, i) => {
      const row = action("", () => select(op), { read: true });
      row.classList.add("mfg-chain-row");
      row.setAttribute("aria-pressed", String(selected === op));
      const name = op.title || "Choose operation";
      const status = node("span", "", "mfg-chain-status"),
        owner = node("span"),
        source = node("span");
      row.append(
        node("span", i + 1),
        node("span", name),
        status,
        owner,
        source,
      );
      if (setupOnly) status.remove();
      if (setupOnly || !team) owner.remove();
      if (op === selected) title.textContent = i + 1 + " · " + name;
      // Released work orders share the viewer but never supply a move action.
      if (move && operations.length > 1) {
        row.dataset.mfgOperation = op.id;
        if (!op.progress) {
          operationGrip(row, row, chain, (id, after) => move(op, id, after));
          row.title = row.getAttribute("aria-description");
        }
      }
      chain.append(row);
      return (entry) => {
        status.textContent = entry.label;
        owner.textContent = entry.owner;
        source.textContent = purchasing
          ? entry.vendor
          : op.source === "outside"
            ? "Outside"
            : "In house";
        if (setupOnly) {
          row.setAttribute("aria-label", "Operation " + (i + 1) + ", " + name);
          return;
        }
        row.dataset.bucket = entry.bucket;
        row.setAttribute(
          "aria-label",
          "Operation " + (i + 1) + ", " + name + ", " + entry.label,
        );
      };
    });
    return (entries) => {
      count.textContent =
        entries.filter((e) => e.complete).length +
        " of " +
        entries.length +
        " complete";
      if (setupOnly) count.textContent = "Manufacturing setup";
      rows.forEach((update, i) => update(entries[i]));
    };
  }
  function focusSelected() {
    const selected = chain.querySelector('[aria-pressed="true"]');
    selected?.focus({ preventScroll: true });
    if (selected) {
      const top = selected.offsetTop - chain.firstElementChild.offsetHeight;
      chain.scrollTop = Math.max(top, 0);
    }
    pages
      .querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
  const done = action("Close", close, { read: true });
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
    if (transition === "complete" && reason()) return;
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
