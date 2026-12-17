import { node } from "../workshop-ui.js";
import { beginActivity } from "../activity-feedback.js";
import { action, edit, select } from "./controls.js";
import { icon } from "./icons.js";
import { operationStatus } from "./workflow.js";

function shortcut(directory, op, cell, kind, empty) {
  const person = kind === "people";
  const choices = directory.choices(kind).filter((x) => x.id);
  const current = directory.current(kind, op);
  const options = [
    ["", empty],
    ...choices.map((x) => [x.id, x.name]),
    ["new", "Enter new name…"],
  ];
  const field = select(
    (person ? "Assign " : "Vendor for ") + op.title,
    options,
    current && !current.archived ? current.id : "",
    (value) => {
      const chosen = choices.find((x) => x.id === value);
      field.value = current && !current.archived ? current.id : "";
      cell.quickAssign(value === "new" ? "new" : chosen);
    },
  );
  field.classList.add(person ? "mfg-quick-person" : "mfg-quick-vendor");
  return field;
}

function receiptText(receipt) {
  if (!receipt) return "Received";
  const { quantity, unit, partial } = receipt;
  const noun = unit === "pcs" ? (quantity === 1 ? "piece" : "pieces") : unit;
  return ["Received", partial ? "remaining" : "", quantity, noun]
    .filter(Boolean)
    .join(" ");
}

// Keep progress actions outside the disclosure. A receipt is a local confirmation
// until Complete submits one server command for the displayed line and balance.
export function bindTraveler({
  ctx,
  root,
  reveal,
  op,
  assignee,
  source,
  draft,
  directory,
  routes,
  entryDrafts,
  receipts,
  defaultQuantity,
  render,
}) {
  const bar = node("div", "", "mfg-traveler"),
    tools = node("div", "", "mfg-quick"),
    message = node("div", "", "mfg-handoff-error");
  message.hidden = true;
  message.setAttribute("role", "status");
  bar.append(reveal, tools);
  root.append(bar, message);
  // The expanded PO editor can record a smaller quantity. Opening it cancels
  // any staged full receipt and reserves the line until the editor closes.
  if (
    op.source === "outside" &&
    reveal.getAttribute("aria-expanded") === "true"
  ) {
    new MutationObserver(() => root.syncTraveler?.()).observe(root, {
      subtree: true,
      attributeFilter: ["data-unsaved-page-edit"],
    });
  }
  let pending = false;
  async function record(transition, receipt) {
    if (
      !root.isConnected ||
      pending ||
      draft.busy ||
      draft.dirty ||
      entryDrafts.size ||
      directory.saving ||
      routes.busy
    )
      return;
    if (!routes.ready) {
      ctx.notify("Wait for the workflow to load or refresh the part.");
      return;
    }
    pending = true;
    message.hidden = true;
    const finish = beginActivity(bar, "Recording progress…");
    try {
      if (receipt) {
        await receipt.finish(bar);
        receipts.delete(op.id);
        return;
      }
      await draft.advance(op, transition);
      receipts.delete(op.id);
      if (!root.isConnected) return;
      const section = root.closest("[data-section]");
      render();
      const current = draft.plan.operations.find(
        (step) => step.title && step.progress?.stage !== "completed",
      );
      const target =
        op.progress?.stage === "completed" && current ? current : op;
      const control = section.querySelector(
        '[data-mfg-operation="' + target.id + '"] .mfg-reveal',
      );
      control?.focus({ preventScroll: true });
      if (target !== op) control?.scrollIntoView({ block: "nearest" });
    } catch (error) {
      if (error.status === 401) return ctx.signIn();
      const text =
        error instanceof TypeError || error instanceof SyntaxError
          ? "Could not verify progress. Try again or reload this part."
          : error.message;
      message.textContent = text;
      message.hidden = false;
      if (!root.isConnected) ctx.notify(text);
    } finally {
      finish();
      pending = false;
      root.syncTraveler?.();
    }
  }
  root.showTraveler = (entry, unavailable) => {
    const { state, bucket, label, step, batch } = entry;
    const current = bucket === "ready" || bucket === "blocked";
    const next = bucket === "upcoming" && label === "Next";
    const open = reveal.getAttribute("aria-expanded") === "true";
    tools.replaceChildren();
    root.syncTraveler = null;
    if (current) root.setAttribute("aria-current", "step");
    else root.removeAttribute("aria-current");
    if (unavailable || (!current && !next)) return bar;
    if (step) {
      if (!open)
        tools.append(
          action("Open batch", () => routes.openBatch(batch), { read: true }),
        );
      return bar;
    }
    const outside = op.source === "outside";
    if (current && !outside) {
      const qty = draft.plan.quantity ?? defaultQuantity;
      reveal
        .querySelector(".mfg-meta")
        .append(
          node("span", "In-house · " + qty + (qty === 1 ? " pc" : " pcs")),
        );
    }
    const missing = directory.blocker(op);
    const manual = operationStatus(draft.plan.operations, op);
    const linked = !!state.orderId;
    const receipt = state.receipt;
    const required = !!receipt || (!linked && manual.action === "receive");
    if (
      !open &&
      !linked &&
      !op.progress &&
      (next || !outside || missing === "Needs assignee")
    ) {
      const empty = next
        ? "Unassigned"
        : outside
          ? "Assign buyer"
          : "Assign operator";
      tools.append(shortcut(directory, op, assignee, "people", empty));
    }
    if (next) return bar;
    const read = action(
      "Edit to update",
      () => root.closest(".project-part-page")?.bsEditPage(),
      { read: true },
    );
    read.classList.add("mfg-enable-edit");
    tools.append(read);
    let check, order;
    if (linked && !receipt) {
      if (!open) tools.append(action("Review draft", () => reveal.click()));
    } else if (required) {
      const key = JSON.stringify([
        state.orderId,
        receipt?.lineId,
        receipt?.quantity,
        receipt?.unit,
        op.progress?.events.at(-1)?.at,
      ]);
      if (receipts.get(op.id) !== key) receipts.delete(op.id);
      const confirmation = edit(node("label", "", "mfg-received"));
      check = node("input");
      check.type = "checkbox";
      check.checked = receipts.has(op.id);
      check.addEventListener("change", () => {
        if (check.checked) receipts.set(op.id, key);
        else receipts.delete(op.id);
        root.syncTraveler();
      });
      confirmation.append(check, node("span", receiptText(receipt)));
      if (receipt)
        confirmation.title =
          "For a partial delivery, expand the operation and use View order.";
      tools.append(confirmation);
    } else if (!open && missing === "Needs vendor" && !op.progress) {
      tools.append(shortcut(directory, op, source, "vendors", "Select vendor"));
    } else if (!open && !missing && manual.action === "order") {
      order = action("Mark ordered", () => record("order"));
      tools.append(order);
    }
    const complete = action("Complete", () => {
      root.syncTraveler();
      if (!complete.disabled)
        record(required ? "receiveAndComplete" : "complete", receipt);
    });
    complete.prepend(icon("check"));
    complete.classList.add("mfg-complete");
    tools.append(complete);
    root.syncTraveler = () => {
      const editingPO = !!root.querySelector(
        ".route-po[data-unsaved-page-edit]",
      );
      if (editingPO && check) {
        receipts.delete(op.id);
        check.checked = false;
      }
      const busy =
        editingPO ||
        pending ||
        draft.busy ||
        draft.dirty ||
        draft.error ||
        directory.saving ||
        entryDrafts.size ||
        !routes.ready;
      if (order) order.disabled = !!busy;
      const reason = editingPO
        ? "Finish or cancel the open purchase order edit first."
        : entryDrafts.size
          ? "Finish or cancel the open detail first."
          : busy
            ? "Wait for changes to finish saving."
            : missing
              ? missing
              : linked && !receipt
                ? "Place the draft order first."
                : required && !check.checked
                  ? "Confirm receipt first."
                  : !required && manual.action !== "complete"
                    ? "Mark this operation ordered first."
                    : "";
      complete.disabled = !!reason;
      complete.title = reason;
      if (check) {
        check.disabled = pending || editingPO;
        reveal.querySelector(".mfg-state").textContent =
          check.checked && !missing ? "Ready" : label;
      }
    };
    root.syncTraveler();
    return bar;
  };
  return record;
}
