import {
  register as tradeRegister,
  orderStages,
  tradeTable,
  openLabel,
  withDetail as compact,
  findControl,
  matches,
} from "./trade-register.js";
import { registerFilter } from "./register-tabs.js";
import {
  node,
  label,
  part,
  scope,
  situation,
  link,
  dateLabel,
  dollars,
  group,
  row,
  current,
  sub,
  split,
  btn,
} from "./rfq-ui.js";
import { pageById } from "./navigation-pages.js";
import { shopDate } from "./order-schedule.js";
const requestPage = pageById.get("vendor-quotes");
const detail = (id) =>
  "/inventory.html?rfq=" + encodeURIComponent(id) + "#quotes";
const open = (r) => !["closed", "ordered"].includes(r.stage);
const track = (r, highlight) => node("span", situation(r), highlight);
function statusBadge(r) {
  if (r.stage === "approved") return track(r, "trade-badge is-good");
  if (r.stage === "hold" || (r.due && r.due < shopDate() && open(r)))
    return track(r, "trade-badge is-wait");
  return track(r, "trade-badge");
}
const vendorLink = (r, v) =>
  "/inventory.html?rfq=" +
  encodeURIComponent(r.id) +
  "&vendor=" +
  encodeURIComponent(v.id) +
  "#quotes";
function requestRow(r) {
  const bids = r.vendors.map((v) => current(v, r)).filter(Boolean);
  const chosen = bids.find((b) => b.id === r.selectedId);
  const b = chosen || bids.sort((a, b) => a.unitCents - b.unitCents)[0];
  const response = link(
    bids.length + " of " + r.vendors.length + " replied",
    detail(r.id),
  );
  const meter = node("progress");
  meter.max = r.vendors.length || 1;
  meter.value = bids.length;
  meter.setAttribute("aria-label", response.textContent);
  const action =
    {
      draft: "Resume draft",
      ordered: "View PO",
      closed: "View history",
      engineering: "Review",
      purchase: "Review",
      approved: "Prepare PO",
      hold: "Review hold",
      selected: "Approvals",
    }[r.stage] ||
    (bids.length > 1 ? "Compare bids" : b ? "Review bid" : "Invitations");
  return [
    compact(link(label(r), detail(r.id)), r.quantity + " " + r.unit),
    compact(node("strong", part(r)), scope(r)),
    r.stage === "draft" ? r.vendors.length + " chosen" : row(response, meter),
    b
      ? compact(
          node("strong", dollars(b.unitCents)),
          chosen ? "Selected" : bids.length > 1 ? "Lowest bid" : "Quoted",
        )
      : "—",
    r.due ? dateLabel(r.due) : "—",
    statusBadge(r),
    link(
      action,
      r.stage === "ordered"
        ? "/inventory.html?order=" + encodeURIComponent(r.orderId) + "#orders"
        : detail(r.id),
    ),
  ];
}
function supplierRows(requests, match) {
  const rows = [];
  for (const r of requests)
    for (const v of r.vendors) {
      if (!match(r, v.name)) continue;
      const b = current(v, r);
      rows.push({
        name: v.name,
        row: [
          link(v.name, vendorLink(r, v)),
          link(label(r), detail(r.id)),
          compact(part(r), scope(r)),
          b ? dollars(b.unitCents) : "Awaiting quote",
          b ? b.leadDays + " days" : "—",
          dateLabel(r.due),
          link("Conversation", vendorLink(r, v)),
        ],
      });
    }
  return rows.sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.row);
}
export function requestRegister(ctx) {
  const panel = node("div");
  const requests = [...(ctx.state.rfqs || [])].sort(
    (a, b) => b.number - a.number,
  );
  const active = requests.filter(open);
  const options = [openLabel(active), "By vendor", "All requests", "Complete"];
  let mode = 0;
  const search = findControl("Search RFQs");
  const filter = registerFilter("Request view", options, mode, (i) => {
    mode = i;
    draw();
  });
  const content = tradeRegister(panel, requestPage.label, [
    search,
    filter,
    ...(ctx.can("rfq")
      ? [link("Request vendor pricing", detail("new"), true)]
      : []),
  ]);
  content.classList.add("rfq-list");
  orderStages(panel, panel.querySelector("a.ui-button--primary"), filter, 0, 3);
  function draw() {
    const match = (r, name) =>
      matches(search, label(r), part(r), scope(r), name, situation(r));
    const byVendor = mode === 1;
    const rows = byVendor
      ? supplierRows(
          active.filter((r) => r.stage !== "draft"),
          match,
        )
      : (mode === 3
          ? requests.filter((r) => !open(r))
          : mode === 2
            ? requests
            : active
        )
          .filter((r) => match(r, r.vendors.map((v) => v.name).join(" ")))
          .map(requestRow);
    const headers = byVendor
      ? [
          "Vendor",
          "RFQ",
          "Part and scope",
          "Unit price",
          "Lead time",
          "Reply by",
          "",
        ]
      : [
          "RFQ",
          "Part and scope",
          "Vendor replies",
          "Unit price",
          "Reply by",
          "Status",
          "",
        ];
    content.replaceChildren(
      tradeTable(
        headers,
        rows,
        search.value
          ? "No matching requests."
          : [
              "No open requests for vendor pricing.",
              "No open invitations.",
              "No requests for vendor pricing.",
              "No completed requests.",
            ][mode],
      ),
    );
  }
  search.oninput = draw;
  draw();
  return {
    key: requestPage.id,
    title: requestPage.label,
    icon: "manufacturing",
    count: active.length,
    panel,
  };
}
export function renderRFQ(host, ctx, params) {
  const id = params.get("rfq");
  if (id === "new" && !ctx.can("rfq"))
    return host.append(
      split(
        sub("Contact Purchasing to request a quote."),
        link(requestPage.label, requestPage.href),
      ),
    );
  const request = (ctx.state.rfqs || []).find((r) => r.id === id);
  if (!request && id !== "new") {
    host.append(
      split(
        sub("This request could not be found."),
        link(requestPage.label, requestPage.href),
      ),
    );
    return;
  }
  const area = group("rfq-stack rfq-workspace", sub("Loading request…"));
  host.append(area);
  return import("./rfq-buyer.js")
    .then(({ buyer }) => buyer(area, ctx, request, params.get("vendor")))
    .catch(() =>
      area.replaceChildren(
        sub("Could not open this request."),
        btn("Retry", () => location.reload()),
      ),
    );
}
