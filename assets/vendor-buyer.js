import { node } from "./workshop-ui.js";
import { field } from "./purchase-dialog.js";
import { vendorClient } from "./vendor-client.js";
import { recipientFields, releaseEditor } from "./vendor-release.js";
import { orderPreview, portalCard } from "./vendor-order-view.js";

const { button } = window.BSUI;
const quiet = { variant: "quiet", small: true };
const openOrder = (order) => ["ordered", "partial"].includes(order.status);
const stamp = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
function row(...controls) {
  const actions = node("div", "", "purchase-actions");
  actions.append(...controls);
  return actions;
}
function disclosure(title) {
  const root = node("details", "", "vb-disclosure");
  root.append(node("summary", title));
  return root;
}
function noteField(parent, label, value, onInput) {
  const input = field(parent, label, node("textarea"), value);
  input.rows = 2;
  input.maxLength = 2000;
  input.oninput = () => onInput(input.value);
  return input;
}

function invitation(data, token) {
  const { order, portal } = data;
  const root = node("div", "", "vb-stack"),
    input = field(
      root,
      "Vendor link",
      node("input"),
      new URL("/vendor.html#" + token, location.origin).href,
    ),
    preview = disclosure("Preview invitation email"),
    feedback = node("span", "", "muted");
  input.readOnly = true;
  input.autocomplete = "off";
  input.onfocus = () => input.select();
  feedback.setAttribute("role", "status");
  const subject = order.number + " · Rev " + portal.label;
  const delivery = order.expectedDate
    ? " Requested delivery is " + order.expectedDate + "."
    : "";
  const body = [
    "Hi " + portal.contact + ",",
    "Please review " +
      order.number +
      " and confirm Rev " +
      portal.label +
      " and the ship date." +
      delivery,
    "Open this order to see the selected files, post a question or request a change. Please keep this link private.",
    input.value,
    "Thanks,\n" + order.buyer,
  ].join("\n\n");
  const email = field(
    preview,
    "Invitation",
    node("textarea"),
    subject + "\n\n" + body,
  );
  email.rows = 8;
  email.readOnly = true;
  email.autocomplete = "off";
  async function copy(control, message) {
    try {
      await navigator.clipboard.writeText(control.value);
      feedback.textContent = message;
    } catch {
      if (control === email) preview.open = true;
      control.focus();
      control.select();
      feedback.textContent = "Text selected. Use Copy on your device.";
    }
  }
  const draft = button(
    "Open email draft",
    () => {
      const to = encodeURIComponent(portal.email).replace("%40", "@");
      location.href =
        "mailto:" +
        to +
        "?subject=" +
        encodeURIComponent(subject) +
        "&body=" +
        encodeURIComponent(body);
    },
    { small: true },
  );
  root.append(
    row(
      button("Copy link", () => copy(input, "Link copied."), {
        variant: "primary",
        small: true,
      }),
      button("Copy invitation", () => copy(email, "Invitation copied."), {
        small: true,
      }),
      draft,
      feedback,
    ),
    node(
      "p",
      "Copy the link before leaving. Anyone with it can access this PO. Renewing the link disables the previous one.",
      "muted",
    ),
    preview,
  );
  return root;
}

function linkEditor(portal, renew, save, cancel) {
  const form = node("form", "", "vb-stack");
  form.autocomplete = "off";
  form.onsubmit = (e) => e.preventDefault();
  form.append(node("h3", renew ? "Renew vendor link" : "Revoke vendor link?"));
  const recipient = renew ? recipientFields(form, portal) : null;
  form.append(
    node(
      "p",
      renew
        ? "The old link will stop working. Anyone with the replacement link can view this PO, its selected files and shared history for up to 30 days."
        : "This immediately closes portal access. Files already downloaded and independent Dropbox links may still be available.",
    ),
  );
  const confirm = button(
    renew ? "Create replacement link" : "Confirm revoke",
    () => {
      if (form.reportValidity())
        save(
          renew ? { action: "renew", ...recipient() } : { action: "revoke" },
        );
    },
    { variant: renew ? "primary" : "danger" },
  );
  form.append(row(confirm, button("Cancel", cancel, quiet)));
  return form;
}

function previousReleases(portal, client) {
  const group = disclosure("Previous revisions");
  for (const release of [...portal.releases].reverse()) {
    const section = node("div", "", "vb-stack");
    section.append(
      node("strong", "Rev " + release.label + " · " + stamp(release.issuedAt)),
    );
    if (release.instructions)
      section.append(node("p", release.instructions, "vb-text"));
    for (const drawing of release.drawings) {
      const error = node("span", "", "vb-error");
      error.setAttribute("role", "alert");
      const download = button(
        drawing.name,
        async () => {
          download.disabled = true;
          error.textContent = "";
          try {
            await client.download(drawing.fileId, drawing.name, release.label);
          } catch (reason) {
            error.textContent = reason.message;
          } finally {
            download.disabled = false;
          }
        },
        quiet,
      );
      section.append(
        row(node("span", drawing.model ? "CAD" : "PDF"), download, error),
      );
    }
    for (const model of release.models) {
      const link = node("a", model.name);
      link.href = model.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      section.append(row(node("span", "Dropbox"), link));
    }
    group.append(section);
  }
  return group;
}

function privateNotes(portal, drafts, save, writable, expanded) {
  const details = disclosure("Private buyer notes");
  details.open = expanded;
  if (writable) {
    const note = noteField(
      details,
      "Private note",
      drafts.private,
      (value) => (drafts.private = value),
    );
    note.required = true;
    details.append(
      button(
        "Save private note",
        () => {
          if (note.reportValidity())
            save({ action: "private", text: note.value.trim() });
        },
        { small: true },
      ),
    );
  }
  for (const saved of [...portal.privateNotes].reverse()) {
    const entry = node("div");
    entry.append(
      node("strong", saved.actor + " · " + stamp(saved.at)),
      node("p", saved.text, "vb-text"),
    );
    details.append(entry);
  }
  return details;
}

function correction(order, portal, save) {
  const block = disclosure("Correct a shipment notice");
  const fields = node("div", "", "vb-stack");
  fields.append(
    node(
      "p",
      "Only withdraw a notice entered by mistake. The reason is shared with the vendor. Record the correct shipment again in the vendor portal. Receipts and stock stay unchanged.",
      "muted",
    ),
  );
  const select = node("select", "", "ui-control");
  for (const index of portal.voidable) {
    const row = portal.shipments[index],
      line = order.lines[row.line];
    select.add(
      new Option(
        [
          stamp(row.at),
          "Line " + (row.line + 1),
          line.sku || line.description,
          row.quantity + " " + line.unit,
          row.tracking,
        ]
          .filter(Boolean)
          .join(" · "),
        String(index),
      ),
    );
  }
  field(fields, "Unreceived shipment", select, select.value);
  const reason = noteField(fields, "Reason for correction", "", () => {});
  reason.required = true;
  fields.append(
    row(
      button(
        "Withdraw shipment notice",
        () => {
          if (reason.reportValidity())
            save({
              action: "voidShipment",
              index: Number(select.value),
              text: reason.value.trim(),
            });
        },
        { small: true },
      ),
    ),
  );
  block.append(fields);
  return block;
}

function composer(portal, drafts, save) {
  const fields = node("div", "", "vb-compose");
  if (portal.request && !portal.request.decision) {
    const reply = noteField(
      fields,
      "Reply",
      drafts.reply,
      (text) => (drafts.reply = text),
    );
    reply.placeholder = "Optional reply for this request";
    function decide(decision) {
      save({ action: "decide", decision, reply: reply.value.trim() });
    }
    fields.append(
      row(
        button("Approve request", () => decide("approved"), {
          variant: "primary",
          small: true,
        }),
        button("Decline request", () => decide("declined"), { small: true }),
      ),
      node(
        "span",
        "Applies to Rev " +
          portal.label +
          " only. The PO and stock counts stay unchanged.",
        "muted",
      ),
    );
  }
  const note = noteField(
    fields,
    "Shared note",
    drafts.note,
    (value) => (drafts.note = value),
  );
  note.required = true;
  fields.append(
    row(
      button(
        "Post note",
        () => {
          if (note.reportValidity())
            save({ action: "note", text: note.value.trim() });
        },
        { small: true },
      ),
    ),
  );
  return fields;
}

export function vendorBuyer(order, canPurchase) {
  const client = vendorClient({ orderId: order.id });
  // The vendor-facing order omits unissued manufacturing files. Use the
  // owner's linked lines only to seed the initial, editable release.
  const initialFiles = order.routeOrder ? order.lines : [];
  const root = node("section", "", "vendor-buyer"),
    header = node("div", "", "vb-header"),
    body = node("div"),
    status = node("span", "", "vb-status"),
    error = node("p", "", "vb-error");
  const drafts = { private: "", note: "", reply: "" };
  let data, currentInvite;
  status.setAttribute("role", "status");
  error.setAttribute("role", "alert");
  header.append(
    node("h3", "Vendor portal"),
    status,
    button("Refresh portal", () => update(), { small: true }),
  );
  root.append(header, error, body);

  function render(action) {
    const { order, portal } = data;
    const writable = openOrder(order);
    const editing = (content) => {
      status.textContent = error.textContent = "";
      body.replaceChildren(content);
    };
    const revision = () =>
      editing(
        releaseEditor(data, client, update, () => render(), initialFiles),
      );
    if (!portal) {
      if (canPurchase && writable) revision();
      else
        body.replaceChildren(
          node("p", "No vendor link was issued for this order.", "muted"),
        );
      return;
    }
    const card = portalCard("Buyer controls", "Internal only");
    const controls = node("div", "", "vb-stack");
    const active = writable && portal.active;
    const access = active
      ? "Link expires " + stamp(portal.expiresAt)
      : writable
        ? "Link inactive"
        : data.cancelled
          ? "Order cancelled · Vendor can see a stop notice only"
          : "Order closed · Link inactive";
    controls.append(
      node("strong", portal.contact + " · " + portal.email),
      node("span", access, "muted"),
    );
    if (writable && canPurchase) {
      if (active && currentInvite)
        controls.append(invitation(data, currentInvite.token));
      else
        controls.append(
          node(
            "span",
            "Use Renew link to create a replacement. The previous link stops working.",
            "muted",
          ),
        );
      const linkAction = (renew) =>
        editing(linkEditor(portal, renew, update, () => render()));
      const actions = row(
        button("Renew link", () => linkAction(true), { small: true }),
      );
      if (active)
        actions.append(button("Revoke link", () => linkAction(false), quiet));
      if (order.rfqPackage)
        controls.append(
          node(
            "span",
            "Request a revised quote in RFQs to change the approved package before shipment.",
            "muted",
          ),
        );
      else
        actions.append(button("Issue new revision", revision, { small: true }));
      controls.append(actions);
      if (portal.voidable?.length)
        controls.append(correction(order, portal, update));
    }
    if ((writable && canPurchase) || portal.privateNotes.length)
      controls.append(
        privateNotes(
          portal,
          drafts,
          update,
          writable && canPurchase,
          action === "private",
        ),
      );
    if (portal.releases.length)
      controls.append(previousReleases(portal, client));
    card.append(controls);
    body.replaceChildren(
      orderPreview(data, client, {
        buyer: true,
        response: card,
        composer:
          writable && canPurchase ? composer(portal, drafts, update) : null,
      }),
    );
  }

  async function update(command) {
    if (root.hasAttribute("aria-busy")) return;
    root.setAttribute("aria-busy", "true");
    const controls = [
      ...root.querySelectorAll("button:enabled,input:enabled,textarea:enabled"),
    ];
    for (const control of controls) control.disabled = true;
    error.textContent = "";
    status.textContent = command ? "Saving…" : "Loading…";
    try {
      const next = command
        ? await client.save(command, data.revision)
        : await client.load();
      if (command?.action === "private") drafts.private = "";
      if (command?.action === "note") drafts.note = "";
      if (
        command?.action === "decide" ||
        next.portal?.label !== data?.portal?.label
      )
        drafts.reply = "";
      // An invitation lives only on the mounted buyer page. A refresh may
      // reveal rotation or revocation from another tab, invalidating this URL.
      const id = next.portal?.invitationId;
      if (!next.portal?.active || !id || currentInvite?.id !== id)
        currentInvite = null;
      if (next.portal?.active && command?.token)
        currentInvite = { id, token: command.token };
      data = next;
      render(command?.action);
      if (currentInvite && command?.token)
        body
          .querySelector('[aria-label="Vendor link"]')
          ?.closest(".vb-stack")
          ?.scrollIntoView({ block: "nearest" });
      const notices = {
        issue: "Vendor link created. No email sent.",
        renew: "New link created. No email sent.",
        revoke: "Vendor link revoked.",
        reissue: next.portal?.active
          ? "Revision published. Notify the vendor to confirm again."
          : "Revision saved. Renew the link to share it.",
        voidShipment:
          "Notice withdrawn. The vendor can record a corrected shipment.",
        private: "Private note saved.",
        note: "Shared note posted.",
        decide: "Decision recorded.",
      };
      status.textContent = notices[command?.action] || "";
    } catch (cause) {
      status.textContent = "";
      error.textContent = cause.message;
      if (
        [401, 403].includes(cause.status) ||
        (cause.status === 404 && !command)
      ) {
        currentInvite = null;
        body.replaceChildren();
      }
      error.scrollIntoView({ block: "nearest" });
    } finally {
      for (const control of controls) control.disabled = false;
      root.removeAttribute("aria-busy");
    }
  }
  void update();
  return root;
}
