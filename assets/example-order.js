import { requestResult } from "./request-result.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { usd } from "./purchase-cost.js";
import { tradeTable } from "./trade-register.js";

function group(title, ...children) {
  const box = node("section", "", "sale-box");
  box.append(node("h3", title), ...children);
  return box;
}
function inventory(stage) {
  const table = tradeTable(
    ["Part", "On hand", "Reserved", "Available"],
    stage.stock.map((i) => [
      i.sku + " · " + i.name,
      i.onHand,
      i.reserved,
      i.available,
    ]),
  );
  return group("Inventory", table);
}

function jobs(stage, operations) {
  const area = group("Manufacturing instructions");
  for (const [index, op] of operations.entries()) {
    const row = node("div");
    row.append(
      node(
        "strong",
        index + 1 + ". " + op.title + " · " + op.labor + " min per guide",
      ),
      node("div", op.instruction),
    );
    area.append(row);
  }
  for (const job of stage.jobs) {
    const status =
      job.good == null
        ? job.completed + " of 2 operations complete"
        : job.good + " of " + job.quantity + " accepted";
    const details = node("details", "", "sale-panel");
    details.open = true;
    details.append(node("summary", job.number + " · " + status));
    if (job.lots?.length)
      details.append(node("div", "Component lots · " + job.lots.join(", ")));
    if (job.serials)
      details.append(
        node("div", "Finished serials · " + job.serials.join(", ")),
      );
    else
      details.append(node("div", "Next · " + operations[job.completed].title));
    area.append(details);
  }
  return area;
}
export function renderExample(host, showError) {
  const root = node("div", "", "sale-workspace guide-example");
  const back = node("a", "Customer orders");
  back.href = "/inventory.html#customer-orders";
  const header = node("div", "", "sale-line");
  header.append(node("h2", "DG100 · Drill guide"), back);
  const controls = node("div", "", "sale-line");
  const choice = node("select", "", "ui-control");
  choice.setAttribute("aria-label", "Example scenario");
  for (const [label, id] of [
    ["Build three guides", "standard"],
    ["Ship one from stock, build two", "split"],
    ["Reject one and build a replacement", "reject"],
  ])
    choice.add(new Option(label, id));
  controls.append(
    choice,
    node(
      "span",
      "Example only. Your orders and stock stay unchanged.",
      "muted",
    ),
  );
  const body = node("div", "", "sale-result");
  root.append(header, controls, body);
  host.replaceChildren(root);
  let sequence = 0;
  async function load() {
    const ticket = ++sequence;
    body.replaceChildren(node("p", "Calculating order…"));
    try {
      const data = await requestResult(
        "/api/inventory?view=example&run=" + choice.value,
        { cache: "no-store" },
      );
      if (!root.isConnected || ticket !== sequence) return;
      const { pricing, days, stages, parts, operations } = data;
      const nav = node("nav", "", "guide-stages");
      nav.setAttribute("aria-label", "Order stages");
      const display = node("div", "", "sale-result");
      const status = node("div", "", "guide-status");
      status.setAttribute("aria-live", "polite");
      const previous = button("Back", () => go(index - 1), { small: true });
      const next = button(
        "Next",
        () => go(index === stages.length - 1 ? 0 : index + 1),
        { variant: "primary" },
      );
      const actions = node("div", "", "sale-line");
      const counter = node("strong");
      actions.append(counter, previous, next);
      let index = 0;
      stages.forEach((s, i) => {
        const step = button(i + 1 + " · " + s.title, () => go(i), {
          small: true,
          variant: "quiet",
        });
        nav.append(step);
      });
      function go(i) {
        index = i;
        const stage = stages[index];
        for (const [n, b] of [...nav.children].entries()) {
          if (n === i) b.setAttribute("aria-current", "step");
          else b.removeAttribute("aria-current");
        }
        previous.disabled = !i;
        counter.textContent =
          "Step " +
          (i + 1) +
          " of " +
          stages.length +
          " · " +
          stage.shipped +
          " of 3 shipped";
        next.textContent =
          i === stages.length - 1
            ? "Start again"
            : "Next · " + stages[i + 1].title;
        status.replaceChildren(
          node("strong", stage.title),
          node("div", stage.detail),
        );
        const summary = group(
          "Quote Q-1001 · " + days + " workdays",
          node(
            "strong",
            "3 × " + usd(pricing.unitCents) + " = " + usd(pricing.totalCents),
          ),
          node(
            "div",
            parts.map((p) => p.name + " " + usd(p.unitCents)).join(" · "),
          ),
          node(
            "div",
            usd(pricing.rows[0][1]) +
              " parts + " +
              usd(pricing.rows[2][1]) +
              " labor = " +
              usd(pricing.costCents) +
              " estimated cost",
          ),
          node(
            "strong",
            usd(pricing.profitCents) +
              " estimated profit · " +
              pricing.actual.toFixed(0) +
              "% margin",
          ),
        );
        const grid = node("div", "", "guide-grid");
        grid.append(inventory(stage), summary, jobs(stage, operations));
        if (stage.invoices.length)
          grid.append(
            group(
              "Invoices",
              ...stage.invoices.map((b) =>
                node(
                  "div",
                  b.number +
                    " · " +
                    b.quantity +
                    " pcs · " +
                    usd(b.totalCents) +
                    " · " +
                    (b.stage === "paid" ? "Paid" : "Draft"),
                ),
              ),
            ),
          );
        display.replaceChildren(grid);
      }
      body.replaceChildren(nav, status, actions, display);
      go(0);
    } catch (e) {
      if (root.isConnected && ticket === sequence) showError(e);
    }
  }
  choice.onchange = load;
  return load();
}
