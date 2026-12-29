import { appendSpecifications } from "./po-specifications.js";
import { node } from "./workshop-ui.js";
import { lineAmount, orderAmount, usd } from "./purchase-cost.js";
import { cadDetails } from "./cad-link-model.js";

// The same purchase order is visible to both parties. Only render shared
// fields, including when an owner uses the preview with a richer response.
const date = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        dateStyle: "medium",
        timeZone: iso.length === 10 ? "UTC" : "America/Phoenix",
      })
    : "—";
const timestamp = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function leadTime(order, day) {
  const placed = order.orderedDate || order.orderedAt?.slice(0, 10);
  if (!day || !placed) return "";
  const days = (Date.parse(day) - Date.parse(placed)) / 86400000;
  if (!Number.isFinite(days) || days < 0) return "";
  return (
    days + (days === 1 ? " calendar day" : " calendar days") + " from PO issue"
  );
}

export function portalCard(title, aside = "") {
  const root = node("section", "", "vp-card");
  const header = node("div", "", "vp-head");
  header.append(node("h2", title));
  if (aside) header.append(node("small", aside));
  root.append(header);
  return root;
}

function summary(order, portal, interactive) {
  const card = node("section", "", "vp-card vp-summary"),
    header = node("div", "", "vp-head"),
    grid = node("dl", "", "vp-meta");
  const awaiting = portal.request && !portal.request.decision;
  const status = node(
    "strong",
    awaiting
      ? "Buyer approval needed"
      : portal.confirmedAt
        ? "Confirmed"
        : "Awaiting confirmation",
    "vp-status",
  );
  status.classList.toggle("vp-confirmed", !!portal.confirmedAt && !awaiting);
  header.append(
    node(interactive ? "h1" : "h2", order.number),
    node("strong", "Rev " + portal.label, "vp-revision"),
    status,
  );
  for (const [label, value] of [
    ["Vendor", order.vendor],
    ["Buyer", order.buyer],
    ["Requested delivery", date(order.expectedDate)],
    [
      "Promised ship date",
      portal.shipDate ? date(portal.shipDate) : "Unconfirmed",
    ],
  ]) {
    const group = node("div");
    group.append(node("dt", label), node("dd", value));
    grid.append(group);
  }
  card.append(header, grid);
  if (portal.confirmedAt) {
    const confirmation = [
      "Rev " + portal.label + " confirmed " + timestamp(portal.confirmedAt),
      leadTime(order, portal.shipDate),
      portal.jobNumber && "Vendor job " + portal.jobNumber,
    ].filter(Boolean);
    card.append(node("div", confirmation.join(" · "), "vp-caption"));
  }
  return card;
}

function fileRow(type, control, hint) {
  const item = node("div", "", "vp-file");
  const caption = node("div");
  caption.append(control, node("small", hint));
  item.append(
    node("span", type, type === "PDF" ? "vp-type vp-pdf" : "vp-type"),
    caption,
  );
  return item;
}

function drawingRow(drawing, client, label) {
  const download = node("button", drawing.name, "vp-download");
  download.type = "button";
  download.title = drawing.model
    ? "Download saved model"
    : "Download PDF drawing";
  const row = fileRow(
    drawing.model ? "CAD" : "PDF",
    download,
    drawing.model ? "Model · Download saved copy" : "Drawing · Download PDF",
  );
  const error = node("span", "", "vp-download-error");
  error.setAttribute("role", "alert");
  download.after(error);
  download.onclick = async () => {
    download.disabled = true;
    error.textContent = "";
    try {
      await client.download(drawing.fileId, drawing.name, label);
    } catch (reason) {
      error.textContent = reason.message;
    } finally {
      download.disabled = false;
    }
  };
  return row;
}

function modelRow(model) {
  // Draft previews may contain a link the server has not validated yet.
  const url = URL.canParse(model.url) ? new URL(model.url) : null;
  if (
    !url ||
    url.protocol !== "https:" ||
    !["www.dropbox.com", "dropbox.com"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/(scl\/fi|s)\/[^/]+/.test(url.pathname)
  )
    return fileRow(
      "CAD",
      node("span", model.name),
      "Check the Dropbox file link.",
    );
  const link = node("a", model.name);
  link.href = url.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const type = cadDetails(link.href).fileType;
  return fileRow(
    /^[A-Z0-9]{1,7}$/.test(type) ? type : "CAD",
    link,
    "Model · Open in Dropbox",
  );
}

function documentCard(order, portal, client, interactive) {
  const card = portalCard(
    "Order & files",
    "PO issued " + date(order.orderedDate || order.orderedAt),
  );
  if (order.scope) {
    card.append(node("strong", order.scope));
    if (Number.isInteger(order.rfqLeadDays))
      card.append(
        node(
          "p",
          "Accepted lead time · " +
            order.rfqLeadDays +
            (order.rfqLeadDays === 1 ? " day" : " days"),
          "vp-caption",
        ),
      );
    if (order.rfqTerms)
      card.append(
        node("p", "Accepted terms · " + order.rfqTerms, "vp-caption"),
      );
  }
  const lines = node("ol", "", "vp-lines");
  for (const line of order.lines) {
    const row = node("li");
    const label = [line.sku, line.description].filter(Boolean).join(" — ");
    row.append(
      node("strong", label),
      node(
        "span",
        line.quantity + " " + line.unit + " × " + usd(line.unitCents),
      ),
      node("b", usd(lineAmount(line))),
    );
    appendSpecifications(row, line);
    lines.append(row);
  }
  const total = node("div", "", "vp-total");
  total.append(
    node("strong", "Total (USD)"),
    node("strong", usd(orderAmount(order.lines))),
  );
  card.append(lines, total);
  if (order.notes) card.append(node("p", order.notes, "vp-caption"));
  const files = node("div", "", "vp-files");
  if (interactive) {
    const print = node("button", "Print PO or save PDF", "vp-download");
    print.type = "button";
    print.onclick = () => window.print();
    const row = fileRow(
      "PDF",
      print,
      "Purchase order · Use Save as PDF in the print dialog",
    );
    row.classList.add("vp-interactive");
    files.append(row);
  }
  for (const drawing of portal.drawings || [])
    files.append(drawingRow(drawing, client, portal.label));
  for (const model of portal.models || []) files.append(modelRow(model));
  if (files.childElementCount) card.append(files);
  const rev = node("div", "", "vp-caption");
  rev.append(node("strong", "Rev " + portal.label));
  if (portal.issuedAt) rev.append(" · Issued " + date(portal.issuedAt));
  if (portal.instructions) rev.append(node("p", portal.instructions));
  card.append(rev);
  return card;
}

function requestReview(request) {
  const block = node("div", "", "vp-caption vp-request");
  if (request.decision) block.dataset.decision = request.decision;
  block.append(
    node(
      "strong",
      request.decision
        ? "Request " + request.decision
        : "Awaiting buyer approval",
    ),
    node("p", request.text),
  );
  if (request.reply) block.append(node("p", request.reply));
  return block;
}

const eventKinds = {
  issue: "Order issued",
  reissue: "New revision",
  note: "Note",
  ship: "Shipment",
  voidShipment: "Shipment correction",
  confirm: "Confirmation",
  request: "Approval requested",
  decide: "Buyer decision",
};

function conversation(portal, composer) {
  const card = portalCard("Notes & approvals", "Shared with both parties");
  card.classList.add("vp-conversation");
  if (portal.request) card.append(requestReview(portal.request));
  if (composer) card.append(composer);
  const history = node("ol", "", "vp-history");
  for (const event of [...(portal.events || [])].reverse()) {
    const entry = node("li");
    const by = node("div");
    const initials = event.actor
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word.slice(0, 1))
      .join("")
      .toUpperCase();
    const badge = node("span", initials, "vp-initials");
    badge.setAttribute("aria-hidden", "true");
    by.append(
      node("strong", event.actor),
      node(
        "small",
        [eventKinds[event.kind], "Rev " + event.label, timestamp(event.at)]
          .filter(Boolean)
          .join(" · "),
      ),
      node("p", event.text),
    );
    entry.append(badge, by);
    history.append(entry);
  }
  card.append(history);
  return card;
}

export function orderPreview({ order, portal }, client, controls = null) {
  const interactive = !!controls && !controls.buyer;
  const root = node("div", "", "vp-view"),
    layout = node("div", "", "vp-layout"),
    orderStack = node("div", "", "vp-stack");
  orderStack.append(documentCard(order, portal, client, interactive));
  if (controls?.response) orderStack.append(controls.response);
  if (portal.shipments?.length) {
    const list = portalCard("Shipment history");
    for (const item of [...portal.shipments].reverse()) {
      const line = order.lines[item.line];
      list.append(
        node(
          "p",
          [
            timestamp(item.at),
            "Rev " + item.label,
            line.sku || line.description,
            item.quantity + " " + line.unit,
            item.tracking,
          ]
            .filter(Boolean)
            .join(" · "),
          "vp-caption",
        ),
      );
    }
    orderStack.append(list);
  }
  layout.append(orderStack, conversation(portal, controls?.composer));
  root.append(summary(order, portal, interactive), layout);
  return root;
}
