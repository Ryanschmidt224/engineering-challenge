import { manufacturingHref, partHref, placementHref } from "./part-links.js";
import { stockForDisplay } from "./inventory-client.js";
import { buildQuantity, orderQuantity, targetAt } from "./work-order-stock.js";
import { node } from "./workshop-ui.js";

const { button } = window.BSUI;
const count = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const amount = (n, unit) =>
  (n > 0 && n < 0.0001 ? "<" + count.format(0.0001) : count.format(n)) +
  " " +
  unit;
const projectName = (p) =>
  [p.projectNumber, p.projectName].filter(Boolean).join(" · ");
const shortage = (row, purchasing) =>
  purchasing ? row.shortage : row.shortageNoPurchasing;
const target = (row, purchasing) =>
  (purchasing ? row.target : row.targetNoPurchasing) || 0;
const filters = { search: "", project: "", all: false };

function link(text, href) {
  const a = node("a", text);
  a.href = href;
  return a;
}
function stockLink(id, label = "View stock") {
  return link(
    label,
    "/inventory.html?" + new URLSearchParams({ stock: id }) + "#stock",
  );
}

// An untracked item must keep its real project or Workshop identity, including
// its unit. A name or SKU alone cannot identify the correct stock record.
function addStock(row) {
  const source =
    row.projects.find((p) => p.projectId && p.projectId === filters.project) ||
    row.projects.find(
      (p) => (p.projectId && p.itemId) || p.productId || p.partId,
    );
  if (!source) return node("span", "No stock link", "muted");
  const params = new URLSearchParams();
  if (source.projectId && source.itemId) {
    params.set("project", source.projectId);
    params.set("item", source.itemId);
  } else if (source.partId) params.set("partId", source.partId);
  params.set("unit", source.unit || row.unit);
  if (source.productId) params.set("product", source.productId);
  return link("Add stock item", "/inventory.html?" + params);
}

function nextStep(ctx, row, stock) {
  const { purchasing } = ctx.features;
  const short = shortage(row, purchasing);
  const actions = node("div", "", "planning-next");
  if (!row.stockId)
    return ctx.can("saveItem") ? addStock(row) : node("span", "Untracked");
  if (row.multiple || row.made == null || !stock || stock.archived)
    return stockLink(
      row.stockId,
      row.multiple ? "Review stock records" : "View stock",
    );
  if (
    ctx.can("releaseWorkOrder") &&
    ctx.features.production &&
    short > 0 &&
    row.made &&
    (stock.partId || (stock.projectId && stock.itemId))
  ) {
    const make = buildQuantity(
      stock,
      short - target(row, purchasing),
      ctx.features.automation,
    );
    const query = new URLSearchParams({
      reorder: stock.id,
      shortage: String(short),
    });
    const href =
      partHref({ ...stock, occurrenceId: stock.productionOccurrenceId }) +
      "&" +
      query;
    actions.append(link("Make " + amount(make, row.unit), href));
  } else if (short > 0 && purchasing && !row.made && ctx.can("saveOrder")) {
    // A draft is a proposed purchase. Account for it only in the suggested
    // quantity so opening the editor twice doesn't duplicate the proposal.
    const buy = orderQuantity(stock, short - row.draftQty);
    if (buy > 0)
      actions.append(
        button(
          "Draft PO · " + amount(buy, row.unit),
          () => ctx.reorder(stock.id, buy),
          { small: true },
        ),
      );
  }
  if (purchasing && row.draftQty > 0)
    actions.append(
      node("span", amount(row.draftQty, row.unit) + " in drafts", "muted"),
    );
  if (!actions.childElementCount) return stockLink(stock.id);
  return actions;
}

function breakdown(ctx, row, stock, work) {
  const grid = node("div", "", "planning-detail");
  function group(title) {
    const section = node("section");
    section.append(node("h3", title));
    grid.append(section);
    return (label, value) => {
      const line = node("div");
      line.append(label, node("strong", amount(value, row.unit)));
      section.append(line);
    };
  }
  const usage = group("Project demand");
  for (const source of row.projects)
    usage(
      source.projectId && source.itemId
        ? link(
            projectName(source) + (source.stockDemand ? " · stock demand" : ""),
            placementHref(source),
          )
        : projectName(source),
      source.quantity,
    );
  if (!row.projects.length) usage("No project demand", 0);
  const desired = target(row, ctx.features.purchasing);
  if (row.jobs.length || row.committed || desired) {
    const required = group("Work orders and commitments");
    for (const job of row.jobs) {
      const order = work.get(job.workOrderId);
      const title = node("span");
      title.append(
        order
          ? link(
              job.number,
              manufacturingHref({ ...order, workOrderId: order.id }),
            )
          : job.number,
      );
      if (projectName(job)) title.append(" · " + projectName(job));
      if (job.reserved)
        title.append(" · " + amount(job.reserved, row.unit) + " reserved");
      if (job.planned) title.append(" · planned");
      required(title, job.quantity);
    }
    if (row.committed) required("Other commitments", row.committed);
    if (desired) required("Target stock", desired);
  }
  const records =
    row.multiple && stock ? stockForDisplay(ctx.state, stock)?.items : null;
  const supply = group("Supply");
  supply(
    stock && !records ? stockLink(stock.id, "On hand") : "On hand",
    row.onHand,
  );
  supply("Reserved", row.reserved);
  supply("Available", row.available);
  if (ctx.features.production && row.softReserved)
    supply("Of available, held for plans", row.softReserved);
  if (ctx.features.purchasing) supply("On order", row.onOrder);
  if (ctx.features.production) supply("In production", row.inProduction);
  if (ctx.features.production && row.planned)
    supply("Planned output", row.planned);
  if (!records && (stock?.minOrderQty || stock?.orderMultiple)) {
    const rules = group("Order sizing");
    if (stock.minOrderQty) rules("Minimum order", stock.minOrderQty);
    if (stock.orderMultiple)
      rules("Pack or batch multiple", stock.orderMultiple);
  }
  if (records) {
    const balances = group("On hand by stock record");
    for (const item of records)
      balances(
        stockLink(item.id, [item.sku, item.name].filter(Boolean).join(" - ")),
        item.onHand,
      );
  }
  if (ctx.features.purchasing && row.draftQty > 0) {
    const drafts = group("Drafts awaiting placement");
    const ids = new Set(records?.map((item) => item.id) || [row.stockId]);
    for (const order of ctx.state.orders) {
      if (order.status !== "draft") continue;
      const qty = order.lines.reduce(
        (sum, line) =>
          ids.has(line.stockId) &&
          !line.service &&
          !line.batchId &&
          !line.workOrderId
            ? sum + line.quantity - (line.received || 0)
            : sum,
        0,
      );
      if (qty > 0)
        drafts(
          link(
            order.number,
            "/inventory.html?" +
              new URLSearchParams({ order: order.id }) +
              "#orders",
          ),
          qty,
        );
    }
  }
  return grid;
}

function table(ctx, rows) {
  const { purchasing } = ctx.features;
  const stocks = new Map(ctx.state.items.map((item) => [item.id, item]));
  const work = new Map(
    (ctx.state.workOrders || []).map((job) => [job.id, job]),
  );
  const listing = node("table", "", "stock-table planning-table");
  listing.setAttribute("aria-label", "Supply planning");
  const headings = [
    "Item",
    "Demand",
    "On hand",
    "Reserved",
    ...(purchasing ? ["On order"] : []),
    ...(ctx.features.production ? ["In production"] : []),
    "Shortage",
    "Next step",
  ];
  const head = listing.createTHead().insertRow();
  for (const title of headings) {
    const th = node("th", title);
    th.scope = "col";
    head.append(th);
  }
  const body = listing.createTBody();
  for (const row of rows) {
    const stock = stocks.get(row.stockId);
    const line = body.insertRow();
    const detail = body.insertRow();
    detail.hidden = true;
    detail.id = "planning-" + crypto.randomUUID();
    detail.className = "planning-breakdown";
    const cell = detail.insertCell();
    cell.colSpan = headings.length;
    const toggle = button(
      [row.sku, row.name].filter(Boolean).join(" - "),
      () => {
        detail.hidden = !detail.hidden;
        toggle.setAttribute("aria-expanded", String(!detail.hidden));
        if (!cell.childElementCount)
          cell.append(breakdown(ctx, row, stock, work));
      },
      { className: "planning-item", small: true, variant: "quiet" },
    );
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", detail.id);
    const short = shortage(row, purchasing);
    const values = [
      toggle,
      amount(
        row.projectDemand +
          row.required +
          row.committed +
          target(row, purchasing),
        row.unit,
      ),
      count.format(row.onHand),
      count.format(row.reserved),
      ...(purchasing ? [count.format(row.onOrder)] : []),
      ...(ctx.features.production
        ? [
            count.format(row.inProduction) +
              (row.planned
                ? " + " + count.format(row.planned) + " planned"
                : ""),
          ]
        : []),
      node("strong", amount(short, row.unit), short > 0 ? "stock-low" : ""),
      nextStep(ctx, row, stock),
    ];
    values.forEach((value, i) => {
      const td = line.insertCell();
      td.dataset.label = headings[i];
      td.append(value);
    });
  }
  return listing;
}

export function renderPlanning(host, ctx) {
  host.replaceChildren();
  if (!ctx.features.inventory) return;
  const { purchasing, production } = ctx.features;
  const policy = new Map(ctx.state.items.map((item) => [item.id, item]));
  // Paused jobs are neither new demand nor incoming supply. Their existing
  // reservations remain unavailable to the project.
  const rows = production
    ? ctx.state.planning
    : ctx.state.planning
        .map((row) => {
          const needed = row.projectDemand - row.available;
          const stock = !row.multiple && policy.get(row.stockId);
          const desired = targetAt(stock, row.onOrder - needed);
          const targetNoPurchasing = targetAt(stock, -needed);
          return {
            ...row,
            jobs: [],
            required: 0,
            committed: 0,
            target: desired,
            targetNoPurchasing,
            shortage: Math.max(
              0,
              Number((needed + desired - row.onOrder).toFixed(4)),
            ),
            shortageNoPurchasing: Math.max(
              0,
              Number((needed + targetNoPurchasing).toFixed(4)),
            ),
          };
        })
        .filter((row) => row.projectDemand > 0 || target(row, purchasing));
  const heading = node("div", "", "stock-heading");
  heading.append(
    node("h2", "Supply planning"),
    button("Back to stock", () => ctx.openStock(), { small: true }),
  );
  const controls = node("div", "", "ui-directory-toolbar planning-filters");
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = production ? "Item, SKU or work order" : "Item or SKU";
  search.setAttribute("aria-label", "Search supply");
  search.value = filters.search;
  const project = node("select", "", "ui-control");
  project.setAttribute("aria-label", "Project");
  const projects = new Map();
  for (const row of rows)
    for (const p of [...row.projects, ...row.jobs])
      if (p.projectId && projectName(p))
        projects.set(p.projectId, projectName(p));
  project.add(new Option("All projects", ""));
  for (const [id, name] of [...projects].sort((a, b) =>
    a[1].localeCompare(b[1], undefined, { numeric: true }),
  ))
    project.add(new Option(name, id));
  project.value = projects.has(filters.project) ? filters.project : "";
  const modes = node("div", "", "stock-filters");
  const only = button(
    "Shortages",
    () => {
      filters.all = false;
      draw();
    },
    { small: true },
  );
  const all = button(
    "All demand",
    () => {
      filters.all = true;
      draw();
    },
    { small: true },
  );
  modes.append(only, all);
  const summary = node("span", "", "ui-toolbar-count");
  summary.setAttribute("role", "status");
  controls.append(search, project, modes, summary);
  const hint = node("p", "", "muted");
  const results = node("div");
  host.append(heading, controls, hint, results);
  function draw() {
    filters.search = search.value;
    filters.project = project.value;
    only.setAttribute("aria-pressed", String(!filters.all));
    all.setAttribute("aria-pressed", String(filters.all));
    hint.textContent = [
      project.value && "Totals still include all projects.",
      production
        ? "Demand includes projects, materials for planned and released work, commitments and triggered stock targets. Reserved stock counts once."
        : "Demand uses project quantities. Only available stock counts toward those quantities.",
      purchasing &&
        "Draft POs reduce the suggested order quantity. Only placed orders count as incoming.",
    ]
      .filter(Boolean)
      .join(" ");
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const visible = rows
      .filter((row) => {
        if (!filters.all && !(shortage(row, purchasing) > 0)) return false;
        if (
          project.value &&
          !row.projects.some((p) => p.projectId === project.value) &&
          !row.jobs.some((job) => job.projectId === project.value)
        )
          return false;
        const text = [
          row.sku,
          row.name,
          ...row.jobs.flatMap((job) => [job.number, projectName(job)]),
          ...row.projects.flatMap((p) => [p.sku, p.name, projectName(p)]),
        ]
          .join(" ")
          .toLowerCase();
        return terms.every((term) => text.includes(term));
      })
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
    summary.textContent =
      visible.length + (visible.length === 1 ? " item" : " items");
    if (visible.length) results.replaceChildren(table(ctx, visible));
    else
      results.replaceChildren(
        node(
          "p",
          filters.all
            ? "No matching items."
            : "No shortages for this selection.",
          "stock-empty",
        ),
      );
  }
  search.oninput = project.onchange = draw;
  draw();
}
