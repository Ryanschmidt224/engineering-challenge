import { canInventory } from "../inventory-access.js";
import { node } from "../workshop-ui.js";
import { button } from "../ui.js";
import { quoteControl } from "../quote-control.js";
import { buildStockTotals, units, scale } from "../work-order-stock.js";
import { customerCoverage } from "../order-schedule.js";
import { schedulePanel } from "./schedule-fields.js";

export function drawPlannedOrders(host, state, plans, save) {
  const { planAllocations, allocations } = buildStockTotals(state);
  const coverage = customerCoverage(state, allocations);
  const panels = node("div", "", "shop-sheet");
  panels.append(
    node(
      "p",
      "Plans can wait for material. Releasing creates an active work order and reserves its inputs. Customer orders can claim stock before release.",
    ),
  );
  const query = new URLSearchParams(location.search);
  const stockId = query.get("make");
  const review = query.get("reviewPlan");
  const rank = (p) => (p.id === review ? 2 : p.stockId === stockId ? 1 : 0);
  for (const plan of [...plans].sort((a, b) => rank(b) - rank(a))) {
    const section = node("section", "", "shop-panel");
    section.append(
      node(
        "h2",
        [
          plan.number,
          plan.partNumber,
          plan.partName,
          plan.quantity + " " + plan.unit,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    const schedule = schedulePanel(
      state,
      plan,
      (cmd) => save(cmd, "Schedule updated."),
      coverage.get(plan.id) || [],
    );
    const canPlan = canInventory(state.access, "editWorkOrder", { job: plan });
    if (canPlan && plan.id === review) {
      section.append(
        node(
          "p",
          "Choose a new build reason or customer and save the schedule, or use Cancel plan below.",
        ),
      );
      schedule.open = true;
    }
    section.append(schedule);
    const reserved = planAllocations.get(plan.id);
    let short = false;
    for (const row of plan.materials) {
      const have = reserved?.get(row.stockId) || 0;
      const missing = (units(row.required) - units(have)) / scale;
      if (missing > 0) short = true;
      section.append(
        node(
          "div",
          row.name +
            " · " +
            have +
            " of " +
            row.required +
            " " +
            row.unit +
            " allocated" +
            (missing > 0 ? " · Short " + missing + " " + row.unit : ""),
          missing > 0 ? "shop-warning" : "",
        ),
      );
    }
    const actions = node("div", "", "shop-actions");
    const run = async (action, message) => {
      actions.inert = true;
      try {
        await save({ action, plannedOrderId: plan.id }, message);
      } finally {
        actions.inert = false;
      }
    };
    const release = button(
      "Release planned order",
      () => run("releaseWorkOrder", "Plan released."),
      { variant: "primary", small: true },
    );
    release.disabled = short;
    const cancel = button(
      "Cancel plan",
      () => {
        const back = button("Keep plan", () => confirm.replaceWith(cancel), {
          small: true,
        });
        const confirm = node("div", "", "shop-actions");
        confirm.append(
          back,
          button(
            "Confirm cancellation",
            () => run("cancelWorkOrder", "Plan cancelled."),
            { small: true },
          ),
        );
        cancel.replaceWith(confirm);
        back.focus();
      },
      { small: true },
    );
    if (canPlan) actions.append(release);
    actions.append(quoteControl({ plan: plan.id }, "What’s holding this up?"));
    if (canPlan) actions.append(cancel);
    section.append(actions);
    panels.append(section);
  }
  host.append(panels);
}
