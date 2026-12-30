import { traceAssemblies } from "./assembly-genealogy.js";
import { qualityHeld } from "./trace-quality.js";
import { node } from "./workshop-ui.js";
import { manufacturingHref } from "./part-links.js";
import { designLabel } from "./manufacturing/job-design.js";
import {
  assemblyInput,
  assemblyLink,
  componentLabel,
  traceLabel,
} from "./manufacturing/assembly-fields.js";

const { button, fieldRow } = window.BSUI;
const title = (...values) => values.filter(Boolean).join(" · ");
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const signed = (event) => title(event.by, date.format(new Date(event.at)));
const fact = (name, value) => fieldRow(name, value).root;
const types = {
  repair: "Repair",
  rework: "Rework",
  warranty: "Warranty",
  inspection: "Inspection",
  test: "Test",
  firmware: "Firmware",
};
const results = { pass: "Pass", fail: "Fail", na: "Not applicable" };
const orderLabel = (job) =>
  title(job.number, job.partNumber, job.partName, designLabel(job));
const quantity = (n, unit) => n + " " + unit;
function rememberBuild(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set("build", id);
  else url.searchParams.delete("build");
  history.replaceState(history.state, "", url);
}

function serviceForm(job, context) {
  const editor = node("details", "", "assembly-trace");
  const form = node("form", "", "assembly-trace");
  const panel = node("div", "", "assembly-fields");
  const kind = assemblyInput(panel, "Event type", {
    options: Object.entries(types),
  });
  const serials = job.trace?.serials || [];
  let serial;
  if (serials.length) {
    serial = assemblyInput(panel, "Serial number", {
      options: [["", "All pieces"], ...serials.map((value) => [value, value])],
    });
    serial.required = false;
  }
  const result = assemblyInput(panel, "Result", { max: 300 });
  const check = assemblyInput(panel, "Check result", {
    options: [
      ["", "Choose a result"],
      ["pass", "Pass"],
      ["fail", "Fail · hold until rechecked"],
    ],
  });
  const warning = node(
    "div",
    "A failure blocks shipment and component use. Record a passing check of the same type after rework.",
    "shop-warning",
  );
  panel.append(warning);
  kind.onchange = () => {
    const testing = ["test", "inspection"].includes(kind.value);
    result.parentElement.hidden = result.disabled = testing;
    check.parentElement.hidden = check.disabled = !testing;
    warning.hidden = !testing || !job.completedAt;
    check.value = "";
  };
  kind.onchange();
  const firmware = assemblyInput(panel, "Firmware version");
  const note = assemblyInput(form, "History note", { multi: true, max: 2000 });
  note.required = true;
  const submit = button("Save history", null, {
    variant: "primary",
    small: true,
  });
  submit.type = "submit";
  const actions = node("div", "", "shop-actions");
  const error = node("span", "", "shop-warning");
  error.setAttribute("role", "alert");
  actions.append(submit, error);
  form.prepend(panel);
  form.append(actions);
  editor.append(node("summary", "Add history"), form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = "";
    rememberBuild(job.id);
    try {
      await context.save({
        action: "recordAssemblyEvent",
        workOrderId: job.id,
        kind: kind.value,
        serial: serial?.value || "",
        note: note.value.trim(),
        result: check.disabled ? result.value.trim() : results[check.value],
        firmware: firmware.value.trim(),
      });
      context.notify("History saved for " + job.number + ".");
    } catch (reason) {
      error.textContent = reason.message;
      if ([401, 403].includes(reason.status)) context.showError(reason);
    } finally {
      submit.disabled = false;
    }
  };
  return editor;
}

function log(entries) {
  const panel = node("div");
  for (const entry of entries) panel.append(node("div", entry, "assembly-log"));
  return panel;
}

function sourceLink(job) {
  const link = assemblyLink(job);
  link.textContent = title(job.number, job.partNumber, job.trace?.lot);
  return link;
}

function historyPanel(job, context, byId, parents) {
  const body = node("div", "", "shop-detail");
  const { trace } = job;
  const view = node("a", "Open work order");
  view.href = manufacturingHref({ ...job, workOrderId: job.id });
  const header = node("div", "", "shop-actions");
  header.append(
    view,
    node(
      "span",
      title(
        job.projectName,
        quantity(job.quantity, job.unit),
        "Released",
        signed({ at: job.createdAt, by: job.createdBy }),
      ),
    ),
  );
  body.append(header);
  const build = job.assembly.build;
  if (build)
    body.append(fact("Configuration", title(build.masterNumber, build.name)));
  if (trace) {
    body.append(
      fact(
        "Finished",
        title(
          traceLabel(trace),
          job.good + " accepted",
          job.quantity - job.good + " rejected",
        ),
      ),
      fact(
        "Inspection",
        title(
          results[trace.inspection],
          "Functional test · " + results[trace.test],
          signed(trace),
        ),
      ),
    );
    if (trace.note) body.append(fact("Notes", trace.note));
    const held = trace.serials.length
      ? trace.serials.filter((serial) => qualityHeld(job, serial))
      : qualityHeld(job)
        ? [trace.lot]
        : [];
    if (held.length)
      body.append(
        fact(
          "Quality hold",
          node(
            "strong",
            held.join(", ") + " · Add a passing recheck after rework.",
            "shop-warning",
          ),
        ),
      );
    const outbound = [];
    for (const row of context.state.items.find(
      (item) => item.id === job.stockId,
    )?.traceWithdrawals || [])
      if (row.sourceWorkOrderId === job.id)
        outbound.push(
          title(
            "Stock adjustment",
            quantity(row.quantity, job.unit),
            traceLabel(row),
            row.reason,
            signed(row),
          ),
        );
    for (const order of context.state.customerOrders || [])
      for (const event of order.history || [])
        for (const row of event.tracePicks || [])
          if (row.sourceWorkOrderId === job.id)
            outbound.push(
              title(
                event.kind === "issue" ? "Issued" : "Shipped",
                order.reference,
                order.name,
                quantity(row.quantity, job.unit),
                traceLabel(row),
                signed(event),
              ),
            );
    if (outbound.length) body.append(fact("Outbound", log(outbound)));
  }
  const route = [];
  for (const step of job.operations) {
    const event = step.progress?.events?.at(-1);
    route.push(
      title(
        step.title,
        context.features.team &&
          step.assignee &&
          event?.by !== step.assignee &&
          "Assigned to " + step.assignee,
        context.features.purchasing && step.vendor,
        event
          ? title(
              event.stage[0].toUpperCase() + event.stage.slice(1),
              signed(event),
            )
          : "Not started",
        step.note,
      ),
    );
  }
  body.append(fact("Operations", log(route)));
  const components = node("div");
  for (const c of job.assembly.components) {
    const entry = node("div", "", "assembly-log");
    entry.append(
      node(
        "strong",
        title(componentLabel(c), quantity(c.required, c.unit) + " required"),
      ),
    );
    const issues = (job.materialHistory || []).filter(
      (row) => row.kind === "consume" && row.stockId === c.stockId,
    );
    if (!issues.length) entry.append(node("div", "No issue recorded."));
    for (const row of issues) {
      const line = node(
        "div",
        title(
          quantity(row.quantity, row.unit),
          traceLabel(row),
          row.location,
          signed(row),
        ),
      );
      const source = byId.get(row.sourceWorkOrderId);
      if (source) line.append(" · From ", sourceLink(source));
      entry.append(line);
    }
    components.append(entry);
  }
  body.append(fact("Components", components));
  for (const pair of job.trace?.pairings || []) {
    const items = pair.inputs.map(({ stockId, serials }) => {
      const part = job.assembly.components.find((c) => c.stockId === stockId);
      return (
        (part?.partNumber || part?.partName || "Component") +
        " · " +
        (serials.join(", ") || "Lot only")
      );
    });
    body.append(fact("Inside " + pair.serial, items.join(" / ")));
  }
  if (parents?.size) {
    const links = node("div", "", "shop-actions");
    for (const parent of parents) links.append(sourceLink(parent));
    body.append(fact("Used in", links));
  }
  const history = job.assemblyHistory || [];
  if (history.length)
    body.append(
      fact(
        "History",
        log(
          [...history]
            .reverse()
            .map((row) =>
              title(
                types[row.kind],
                traceLabel(row),
                row.result,
                row.note,
                signed(row),
              ),
            ),
        ),
      ),
    );
  if (!job.cancelledAt && context.can("recordAssemblyEvent"))
    body.append(serviceForm(job, context));
  return body;
}

// Resolve all levels against the same inventory read. Keep operator-entered
// lot, certificate and serial searches out of URLs and browser storage.
export function drawTraceability(host, context) {
  const jobs = context.state.workOrders.filter((row) => row.assembly);
  if (!jobs.length) {
    host.append(
      node(
        "p",
        "No assembly work orders yet. Open an assembly in Parts, add its operations and create a work order.",
        "shop-empty",
      ),
    );
    return;
  }
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const parents = new Map();
  for (const job of jobs) {
    for (const row of job.materialHistory || []) {
      if (!row.sourceWorkOrderId) continue;
      if (!parents.has(row.sourceWorkOrderId))
        parents.set(row.sourceWorkOrderId, new Set());
      parents.get(row.sourceWorkOrderId).add(job);
    }
  }
  const controls = node("div", "", "shop-actions");
  const query = node("input", "", "ui-control assembly-search");
  query.type = "search";
  query.placeholder = "Part, order, lot, serial, certificate or firmware";
  query.setAttribute("aria-label", "Search assemblies");
  query.autocomplete = "off";
  const count = node("span");
  count.setAttribute("role", "status");
  const list = node("div", "", "shop-sheet");
  controls.append(query, count);
  host.append(
    controls,
    node(
      "p",
      "Results include assemblies built with a matching component or subassembly. A lot match applies to the whole work order.",
      "assembly-help",
    ),
    list,
  );
  function render(selected) {
    const matched = new Map();
    const rows = traceAssemblies(jobs, query.value, matched);
    const first = byId.get(selected);
    if (first) rows.sort((a, b) => Number(b === first) - Number(a === first));
    count.textContent =
      rows.length + (rows.length === 1 ? " work order" : " work orders");
    list.replaceChildren();
    if (!rows.length)
      list.append(node("p", "No matching assemblies.", "shop-empty"));
    for (const job of rows) {
      const card = node("details", "", "shop-panel assembly-trace");
      const status = job.scrappedAt
        ? "Scrapped"
        : job.cancelledAt
          ? "Cancelled"
          : job.completedAt
            ? job.good + " accepted"
            : "In progress";
      const summary = node(
        "summary",
        title(
          orderLabel(job),
          status,
          matched.has(job.id)
            ? "Matched S/N " + [...matched.get(job.id)].join(", ")
            : job.trace && traceLabel(job.trace),
        ),
      );
      card.append(summary);
      const expand = () => {
        if (!card.open || card.childElementCount > 1) return;
        card.append(historyPanel(job, context, byId, parents.get(job.id)));
      };
      card.ontoggle = expand;
      card.open = job === first || rows.length === 1;
      expand();
      list.append(card);
    }
  }
  query.oninput = () => {
    rememberBuild(null);
    render();
  };
  render(new URLSearchParams(location.search).get("build"));
}
