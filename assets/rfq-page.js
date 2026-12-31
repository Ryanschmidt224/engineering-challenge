import {
  register as tradeRegister,
  tradeTable,
  quoteStages,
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
export function requestRegister(ctx, complete, editing) {
  const panel = node("div");
  const requests = [...(ctx.state.rfqs || [])].sort(
    (a, b) => b.number - a.number,
  );
  const active = requests.filter(open);
  const view = {
    key: requestPage.id,
    title: requestPage.label,
    icon: "manufacturing",
    count: active.length,
    total: requests.length,
    panel,
  };
  if (editing) return view;
  const finished = requests.filter((r) => !open(r));
  const search = findControl("Search RFQs");
  const filter = registerFilter(
    "Request view",
    ["All in process", "By vendor"],
    0,
    draw,
  );
  const content = tradeRegister(panel, requestPage.label, [search, filter]);
  content.classList.add("rfq-list");
  quoteStages(
    panel,
    active.length,
    requests.length,
    complete,
    ctx.can("rfq") ? detail("new") : null,
    (next) => {
      complete = next;
      filter.selectedIndex = 0;
      search.value = "";
      draw();
    },
  );
  function draw() {
    filter.hidden = complete;
    const match = (r, name) =>
      matches(search, label(r), part(r), scope(r), name, situation(r));
    const byVendor = filter.selectedIndex === 1;
    const rows = byVendor
      ? supplierRows(
          active.filter((r) => r.stage !== "draft"),
          match,
        )
      : (complete ? finished : active)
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
          : complete
            ? "No completed requests."
            : byVendor
              ? "No open invitations."
              : "No open requests for vendor pricing.",
      ),
    );
  }
  search.oninput = draw;
  draw();
  return view;
}
export function renderRFQ(host, ctx, params, onCreated) {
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
    .then(({ buyer }) =>
      buyer(area, ctx, request, params.get("vendor"), onCreated),
    )
    .catch(() =>
      area.replaceChildren(
        sub("Could not open this request."),
        btn("Retry", () => location.reload()),
      ),
    );
}
