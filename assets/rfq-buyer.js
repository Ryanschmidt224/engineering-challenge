import { invitationToken } from "./vendor-client.js";
import { pageById } from "./navigation-pages.js";
import { shopDate } from "./order-schedule.js";
import { partHref, workOrderHref } from "./part-links.js";
import {
  editor,
  internalCheck,
  newerModels,
  catalogFiles,
} from "./rfq-editor.js";
import { conversation, vendorQuotes, offerSummary } from "./rfq-dialogue.js";
import {
  node,
  part,
  label,
  scope,
  situation,
  current,
  stamp,
  packageView,
  details,
  feedback,
  card,
  grid,
  btn,
  link,
  sub,
  text,
  title,
  split,
  group,
  picker,
  input,
  table,
  row,
  stack,
  files,
  tabs,
  duration,
  total,
  when,
  dollars,
  inviting,
  warn,
  dateLabel,
} from "./rfq-ui.js";

const requestPage = pageById.get("vendor-quotes");
const poURL = (id) =>
  "/inventory.html?order=" + encodeURIComponent(id) + "#orders";
const vendorURL = (r, token) =>
  new URL("/vendor.html#rfq=" + r.id + "." + token, location.origin).href;

// An approved price, a placed order and a shipment are separate events.
// Never draw a completed production path for a cancellation or paused RFQ.
function progress({ r, state }) {
  const po = state.orders.find((o) => o.id === r.orderId);
  if (
    !r.round ||
    r.stage === "hold" ||
    (r.stage === "closed" && po?.status !== "received")
  )
    return null;
  const labels = [
    "RFQ issued",
    "Quotes",
    "Approval",
    po?.orderedAt ? "PO issued" : "Prepare PO",
    "Production",
    "Receiving",
    "Closed",
  ];
  const at =
    r.stage === "closed"
      ? 6
      : po?.shipping?.shipmentCount || po?.receipts?.length
        ? 5
        : po?.shipping?.ship
          ? 4
          : po || r.stage === "approved"
            ? 3
            : r.selectedId
              ? 2
              : 1;
  const path = node("ol", "", "rfq-progress");
  path.setAttribute("aria-label", "Purchase progress");
  labels.forEach((name, index) => {
    const step = node("li");
    if (index === at) step.setAttribute("aria-current", "step");
    step.append(
      node("strong", index < at || at === 6 ? "✓" : String(index + 1)),
      name,
    );
    path.append(step);
  });
  return path;
}
function changes(context) {
  const { r } = context;
  if (r.stage === "closed" || !r.files.some((f) => f.model)) return null;
  if (context.checking === r) return context.banner;
  context.checking = r;
  const banner = (context.banner = stack());
  banner.hidden = true;
  catalogFiles()
    .then((catalog) => {
      const newer = newerModels(r.files, catalog);
      if (!newer.length) return;
      banner.append(
        warn(
          "Newer models are on file. Review " +
            newer.join(", ") +
            ". The approved files do not update automatically.",
        ),
      );
      banner.hidden = false;
    })
    .catch(() => {
      banner.append(
        sub(
          "Could not check for newer saved models. Review the package in Parts.",
        ),
      );
      banner.hidden = false;
    });
  return banner;
}
function invitation(context, v) {
  const { r, secrets } = context;
  const token = secrets.get(v.id);
  const key = invitationToken();
  const error = feedback();
  const status =
    v.expiresAt && new Date(v.expiresAt) > Date.now()
      ? "Link expires " + when(v.expiresAt)
      : "No active invitation";
  const root = stack();
  if (token) {
    const field = input("Private link for " + v.name, vendorURL(r, token), {
      readOnly: true,
    });
    field.control.onclick = () => field.control.select();
    const copy = btn("Copy link", async () => {
      try {
        await navigator.clipboard.writeText(field.control.value);
        copy.textContent = "Copied";
      } catch {
        field.control.select();
        error.textContent = "Copy the selected invitation link.";
      }
    });
    const preview = btn("Vendor view", () =>
      window.open(field.control.value, "_blank", "noopener,noreferrer"),
    );
    root.append(field.box, row(copy, preview));
  }
  function update(action) {
    const task =
      action === "renew" ? "Replace private link" : "Revoke private link";
    const apply = btn(task, async () => {
      try {
        await context.save(
          {
            task: action,
            vendorId: v.id,
            ...(action === "renew" && { token: key }),
          },
          action === "renew"
            ? "New link ready. The old invitation no longer works."
            : "Invitation revoked.",
        );
      } catch (e) {
        error.textContent = e.message;
      }
    });
    return details(
      action === "renew" ? "Renew link" : "Revoke link",
      sub("The current link will stop working immediately."),
      row(apply),
    );
  }
  if (!context.canPurchase) return sub(status);
  root.append(
    sub(status),
    row(inviting(r) && update("renew"), v.expiresAt && update("revoke")),
    error,
  );
  return root;
}

function invitePanel(context) {
  const { r } = context;
  const area = card(
    title("Private invitations"),
    sub(
      "Only people with a vendor’s link can use it. Copy each link now and share it privately. After you leave, renew a link to get a new one.",
    ),
  );
  for (const v of r.vendors)
    area.append(details(v.name, invitation(context, v)));
  // Show the names beside newly issued links rather than making the buyer
  // expand every vendor before they can copy the invitation.
  for (const entry of area.querySelectorAll(":scope > details"))
    entry.open = true;
  return area;
}
function vendors(context) {
  const { r } = context,
    v = r.vendors.find((v) => v.id === context.vendorId) || r.vendors[0];
  const select = picker(
    "Vendor",
    r.vendors.map((v) => [v.id, v.name]),
    v.id,
    "",
  );
  select.control.onchange = () => context.open("Vendors", select.control.value);
  return stack(
    card(select.box, r.stage !== "closed" && invitation(context, v)),
    vendorQuotes(context, v),
    conversation(context, v),
  );
}
function compare(context) {
  const { r } = context;
  const rows = [],
    extras = [];
  for (const v of r.vendors) {
    const b = current(v, r);
    const selected = b && b.id === r.selectedId;
    const turn = () => context.open("Vendors", v.id);
    const action = selected
      ? node("strong", "Selected")
      : !b
        ? btn("Open conversation", turn)
        : inviting(r) && context.canPurchase
          ? context.action("Select quote", { task: "select", offerId: b.id })
          : null;
    rows.push([
      btn(v.name, turn),
      b ? "Quote received" : "Awaiting reply",
      b ? dollars(b.unitCents) : "—",
      b ? total(b, r) : "—",
      b ? duration(b.leadDays) : "—",
      action,
    ]);
    if (b)
      extras.push(
        details(
          v.name + " · " + (b.terms || "Offer details"),
          offerSummary(b, r),
          b.files?.length ? files(context, b.files, b.round) : null,
        ),
      );
  }
  return card(
    split(
      title("Compare quotes"),
      sub(r.quantity + " " + r.unit + " · " + stamp(r)),
    ),
    table(["Vendor", "Status", "Unit price", "Total", "Lead time", ""], rows),
    ...extras,
  );
}
function createOrder(context, v, b) {
  const { r, state } = context;
  const team = state.team;
  const candidates = team.people.filter((p) => !p.archived);
  const buyer = picker(
    "Buyer",
    candidates.map((p) => [p.id, p.name]),
    team.ownerPersonId,
  );
  const due = input("Requested delivery", "", { type: "date", required: true });
  const notes = input("Purchase order notes", "", { rows: 3, maxLength: 2000 });
  const jobs = (state.workOrders || []).filter(
    (job) =>
      !job.completedAt &&
      !job.cancelledAt &&
      !job.scrappedAt &&
      job.itemId === r.itemId &&
      job.projectId === r.projectId &&
      job.quantity === r.quantity &&
      job.operations?.some((op) => op.sourceOpId === r.opId),
  );
  const related = !r.workOrderId && r.scope === "operation" && jobs.length > 0;
  const originalJob = state.orders.find((o) => o.id === r.replacesOrderId)
    ?.lines[0]?.workOrderId;
  const job = picker(
    "Released work order",
    jobs.map((job) => [job.id, job.number + " · " + r.quantity + " " + r.unit]),
    jobs.some((j) => j.id === originalJob)
      ? originalJob
      : jobs.length === 1
        ? jobs[0].id
        : "",
  );
  const error = feedback();
  const form = node("form", "", "rfq-stack");
  const submit = btn("Create PO draft", null, true);
  submit.type = "submit";
  form.append(
    grid(
      ...[context.team && buyer.box, due.box, related && job.box].filter(
        Boolean,
      ),
    ),
    notes.box,
    sub(
      "The draft uses " +
        v.name +
        "’s approved price of " +
        total(b, r) +
        ". Review and place the PO separately before sharing it with the vendor.",
    ),
    error,
    row(submit),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (related && !job.control.value) {
      error.textContent = "Select the released work order.";
      return;
    }
    try {
      await context.save(
        {
          task: "convert",
          buyerId: buyer.control.value,
          expectedDate: due.control.value,
          notes: notes.control.value.trim(),
          ...(related && { workOrderId: job.control.value }),
        },
        "PO draft created. Review before placing it.",
      );
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return form;
}
function reviseOrder(context, order) {
  if (
    order.shipping?.shipmentCount ||
    order.receipts?.length ||
    order.status === "partial" ||
    order.lines.some(
      (line) => line.received || line.pendingInspection || line.rejected,
    )
  )
    return sub(
      "Shipment or receiving has started. Start a separate RFQ for additional work.",
    );
  const form = node("form", "", "rfq-stack");
  const reason = input("Reason for cancelling", "", {
    rows: 2,
    required: true,
    maxLength: 2000,
  });
  const consent = node("label", "", "rfq-choice");
  const accept = node("input");
  accept.type = "checkbox";
  accept.required = true;
  consent.append(accept, "I understand this cancels " + order.number + ".");
  const submit = btn("Cancel PO and revise");
  submit.type = "submit";
  const error = feedback();
  form.append(
    warn(
      "This permanently cancels " +
        order.number +
        " and places the RFQ on hold. Contact " +
        order.vendor +
        " directly to stop work. No notification will be sent.",
    ),
    sub(
      "Review the replacement package with this vendor and obtain new pricing and approvals before placing another order.",
    ),
    reason.box,
    consent,
    error,
    row(submit),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await context.save(
        {
          task: "hold",
          cancelOrderId: order.id,
          text: reason.control.value.trim(),
        },
        order.number +
          " cancelled. Notify the vendor directly before continuing.",
      );
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return details("Revise after PO creation", form);
}
function approvals(context) {
  const { r, state } = context;
  const v = r.vendors.find(
    (v) => current(v, r)?.id === r.selectedId && r.selectedId,
  );
  if (!v)
    return card(
      title("Approvals"),
      sub("Choose the vendor’s current quote before requesting approval."),
      row(btn("Compare quotes", () => context.open("Quotes"))),
    );
  const b = current(v, r);
  const pane = card(
    title(v.name),
    offerSummary(b, r),
    row(node("strong", scope(r)), r.quantity + " " + r.unit, stamp(r)),
    text(r.instructions),
    files(context, r.files, r.round),
    internalCheck(r),
  );
  const order = state.orders.find((o) => o.id === r.orderId);
  if (order) {
    pane.append(
      split(
        node("strong", order.number),
        link("Open purchase order", poURL(order.id), true),
      ),
    );
    if (context.canPurchase && r.stage === "ordered")
      pane.append(reviseOrder(context, order));
  } else if (r.stage === "approved") {
    if (context.canPurchase)
      pane.append(title("Prepare purchase order"), createOrder(context, v, b));
    else pane.append(sub("Approved for Purchasing."));
  } else {
    const step = {
      selected: [
        "Request approval",
        "requestApproval",
        "Verify the vendor, scope, files, price and lead time.",
      ],
      engineering: [
        "Approve engineering",
        "approveEngineering",
        "Confirm the revision, manufacturing requirements and file set.",
      ],
      purchase: [
        "Approve purchase",
        "approvePurchase",
        "Confirm pricing, lead time and vendor terms. This approval allows a PO draft.",
      ],
    }[r.stage];
    if (step) {
      if (
        !(step[1] === "approveEngineering"
          ? context.canReview
          : context.canPurchase)
      ) {
        pane.append(sub(step[2]));
        return pane;
      }
      const note = input("Approval note", "", { rows: 2, maxLength: 2000 });
      pane.append(
        title("Approvals"),
        sub(step[2]),
        note.box,
        row(
          context.action(
            step[0],
            () => ({ task: step[1], text: note.control.value.trim() }),
            true,
          ),
        ),
      );
    } else pane.append(sub("Approval is paused for this request."));
  }
  return pane;
}
function historyView(context) {
  const { r } = context;
  const area = card(title("Request history"));
  for (const e of [...(r.history || [])].reverse())
    area.append(
      group(
        "rfq-message",
        sub([when(e.at), e.actor].filter(Boolean).join(" · ")),
        text(e.text),
      ),
    );
  // Retain each vendor's response and frozen attachments under the exact
  // package they saw, even when the current request no longer invites them.
  for (const p of [...(r.packages || [])].reverse()) {
    const past = { ...r, ...p, stage: "closed" };
    const archived = { ...context, r: past };
    area.append(
      details(
        stamp(p),
        packageView(archived),
        internalCheck(p),
        p.orderId && link("Original purchase order", poURL(p.orderId)),
        ...p.vendors.map((v) =>
          details(v.name, vendorQuotes(archived, v), conversation(archived, v)),
        ),
      ),
    );
  }
  return area;
}
function safety(context) {
  const r = context.r;
  const controls = stack(
    title("Change request"),
    sub(
      "Placing a request on hold pauses pricing. Review the files and issue a replacement package before continuing.",
    ),
  );
  const note = input("Reason", "", { rows: 2, maxLength: 2000 });
  controls.append(
    note.box,
    row(
      inviting(r) &&
        context.action("Place on hold", () => ({
          task: "hold",
          text: note.control.value.trim(),
        })),
      context.action("Close RFQ", () => ({
        task: "close",
        text: note.control.value.trim(),
      })),
    ),
  );
  return details("Hold or close request", controls);
}

export function buyer(host, ctx, initial, requestedVendor, onCreated) {
  const context = {
    canPurchase: ctx.can("rfq"),
    canReview: ctx.can("approveEngineering"),
    state: ctx.state,
    r: initial,
    team: ctx.features.team,
    vendorId: requestedVendor,
    secrets: new Map(),
    save,
    action,
    open,
  };
  let tab = requestedVendor
    ? "Vendors"
    : ["ordered", "approved", "selected", "engineering", "purchase"].includes(
          initial?.stage,
        )
      ? "Approvals"
      : initial?.stage === "closed"
        ? "History"
        : initial?.stage === "hold"
          ? "Package"
          : initial?.stage === "open" &&
              !initial.vendors.some((v) => current(v, initial))
            ? "Invitations"
            : "Quotes";
  const error = feedback();
  const notice = node("p", "", "rfq-notice");
  notice.setAttribute("role", "status");
  let busy = false;
  // The signed-in ledger serializes writes and handles retries. The tokens
  // live only here, never in the saved RFQ or in browser storage.
  async function save(fields, message, onSaved) {
    if (busy) return;
    busy = host.inert = true;
    error.textContent = notice.textContent = "";
    try {
      const result = await ctx.save({
        action: "rfq",
        ...(context.r && { rfqId: context.r.id }),
        ...fields,
      });
      if (!host.isConnected) return;
      const found = result.rfqs?.find(
        (x) => x.id === (result.rfqId || context.r?.id),
      );
      if (!found)
        throw Error("Refresh the register to verify the saved request.");
      onSaved?.();
      if (!context.r) onCreated?.();
      context.r = found;
      context.state.rfqs = result.rfqs;
      if (fields.task === "issue") {
        context.secrets.clear();
        for (const v of fields.rfq.vendors) context.secrets.set(v.id, v.token);
        tab = "Invitations";
      } else if (fields.task === "renew")
        context.secrets.set(fields.vendorId, fields.token);
      else if (fields.task === "revoke")
        context.secrets.delete(fields.vendorId);
      else if (
        [
          "select",
          "requestApproval",
          "approveEngineering",
          "approvePurchase",
          "convert",
        ].includes(fields.task)
      )
        tab = "Approvals";
      else if (fields.task === "close") tab = "History";
      else if (fields.task === "hold") tab = "Package";
      else if (fields.task === "draft") tab = "Package";
      history.replaceState(
        null,
        "",
        "?rfq=" + encodeURIComponent(found.id) + "#quotes",
      );
      notice.textContent = message || "Saved.";
      render();
      window.scrollTo(0, 0);
    } finally {
      busy = host.inert = false;
    }
  }
  function action(name, command, primary = false) {
    return btn(
      name,
      async () => {
        try {
          await save(typeof command === "function" ? command() : command);
        } catch (e) {
          error.textContent = e.message;
          error.scrollIntoView({ block: "nearest" });
        }
      },
      primary,
    );
  }
  function open(view, id) {
    if (id) context.vendorId = id;
    tab = view;
    error.textContent = notice.textContent = "";
    render();
  }
  function edit() {
    editor(context, host, () => {
      if (context.r) render();
      else location.assign(requestPage.href);
    });
  }
  function render() {
    const { r } = context;
    if (!r) return edit();
    const draft = r.stage === "draft";
    const options = !r.round
      ? ["Package", "History"]
      : [
          "Quotes",
          "Vendors",
          ...(r.stage !== "closed" && r.stage !== "ordered"
            ? ["Invitations"]
            : []),
          "Package",
          "Approvals",
          "History",
        ];
    if (!options.includes(tab)) tab = options[0];
    const head = stack(
      r.groupId &&
        row(
          node("strong", "Request lines"),
          ...context.state.rfqs
            .filter((x) => x.groupId === r.groupId)
            .map((x) =>
              x.id === r.id
                ? node("strong", label(x))
                : link(
                    label(x) + " · " + part(x),
                    "?rfq=" + encodeURIComponent(x.id) + "#quotes",
                  ),
            ),
        ),
      split(
        row(
          link(requestPage.label, requestPage.href),
          node("strong", label(r)),
          sub(situation(r)),
        ),
        context.canPurchase &&
          !["closed", "ordered"].includes(r.stage) &&
          btn(draft ? "Edit draft" : "Revise package", edit),
      ),
      split(
        node("h2", part(r)),
        sub(
          [
            scope(r),
            r.quantity + " " + r.unit,
            "Rev " + (r.revision || "—"),
            r.due && "Reply by " + dateLabel(r.due),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      ),
      (r.itemId || r.workOrderId) &&
        row(
          r.itemId && link("Open part", partHref(r)),
          r.workOrderId &&
            link("Open work order", workOrderHref(r.workOrderId, r.opId)),
        ),
      progress(context),
      changes(context),
    );
    const pane = {
      Quotes: compare,
      Vendors: vendors,
      Invitations: invitePanel,
      Package: (ctx) => stack(packageView(ctx), internalCheck(ctx.r)),
      Approvals: approvals,
      History: historyView,
    }[tab](context);
    const area = stack(
      head,
      error,
      notice,
      r.stage === "hold" &&
        warn(
          "This request is on hold. Review and reissue the package with fresh approvals.",
        ),
      r.replacesOrderId &&
        row(link("View cancelled PO", poURL(r.replacesOrderId))),
      r.due &&
        r.due < shopDate() &&
        inviting(r) &&
        warn("The requested reply date has passed."),
      tabs(options, tab, open),
      pane,
      context.canPurchase &&
        draft &&
        details(
          "Close draft",
          sub("Keep this draft in All requests and remove it from Open."),
          row(context.action("Close RFQ", { task: "close" })),
        ),
      context.canPurchase &&
        !["ordered", "closed", "draft"].includes(r.stage) &&
        safety(context),
    );
    host.replaceChildren(area);
  }
  if (context.canPurchase && initial?.stage === "draft") edit();
  else render();
}
