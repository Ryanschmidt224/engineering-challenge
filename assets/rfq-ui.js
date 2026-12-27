import { node } from "./workshop-ui.js";
import { dateLabel, dollars, link } from "./sales-ui.js";

export { node, dateLabel, dollars, link };
export const label = (r) => "RFQ-" + r.number;
export const when = (iso) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
export const scope = (r) =>
  r.scope === "operation"
    ? r.operation || "Outside operation"
    : "Finished part";
export const part = (r) => [r.sku, r.name].filter(Boolean).join(" · ");
export const current = (v, r) => v.offers?.findLast((b) => b.round === r.round);
export const duration = (days) => days + (days === 1 ? " day" : " days");
export const total = (b, r) => dollars(Math.round(b.unitCents * r.quantity));
export const stamp = (r) =>
  [r.round ? "Package " + r.round : "Draft", r.revision && "Rev " + r.revision]
    .filter(Boolean)
    .join(" · ");
export const inviting = (r) =>
  ["open", "selected", "engineering", "purchase", "approved"].includes(r.stage);
export const stages = {
  draft: "Draft",
  open: "Awaiting quotes",
  selected: "Quote selected",
  engineering: "Engineering review",
  purchase: "Purchase approval",
  approved: "Ready for PO",
  ordered: "PO created",
  hold: "On hold",
  closed: "Closed",
};
export const situation = (r) => {
  const count = r.vendors.filter((v) => current(v, r)).length;
  return r.stage === "open" && count
    ? count > 1
      ? "Comparing quotes"
      : "Quote received"
    : stages[r.stage];
};
export function group(cls, ...children) {
  const box = node("div", "", cls);
  box.append(
    ...children.filter((x) => x !== null && x !== undefined && x !== false),
  );
  return box;
}
export const stack = (...xs) => group("rfq-stack", ...xs);
export const row = (...xs) => group("rfq-row", ...xs);
export const split = (...xs) => group("rfq-split", ...xs);
export const grid = (...xs) => group("rfq-fields", ...xs);
export const card = (...xs) => group("rfq-card rfq-stack", ...xs);
export const title = (t) => node("h3", t);
export const sub = (t) => node("span", t, "rfq-muted");
export const text = (t) => node("p", t, "rfq-text");
export const warn = (t) => node("p", t, "rfq-warn");
export function btn(label, run, primary = false) {
  const b = node(
    "button",
    label,
    primary ? "ui-button ui-button--primary" : "ui-button",
  );
  b.type = "button";
  b.onclick = run;
  return b;
}
export function input(label, value = "", attrs = {}) {
  const control = node(attrs.rows ? "textarea" : "input", "", "ui-control");
  Object.assign(control, attrs);
  control.value = value ?? "";
  const box = node("label", label, "rfq-field");
  box.append(control);
  return { box, control };
}
export function picker(label, options, value, placeholder = "Choose…") {
  const control = node("select", "", "ui-control");
  control.setAttribute("aria-label", label);
  if (placeholder) control.add(new Option(placeholder, ""));
  for (const [v, t] of options) control.add(new Option(t, v));
  control.value = value || "";
  const box = node("label", label, "rfq-field");
  box.append(control);
  return { box, control };
}
export function details(label, ...children) {
  const root = node("details", "", "rfq-details");
  root.append(node("summary", label), stack(...children));
  return root;
}
export function feedback() {
  const message = node("p", "", "rfq-error");
  message.setAttribute("role", "alert");
  return message;
}
export function table(headings, rows) {
  const el = node("table", "", "rfq-table");
  const tr = el.createTHead().insertRow();
  for (const name of headings) {
    const h = node("th", name);
    h.scope = "col";
    tr.append(h);
  }
  const body = el.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    cells.forEach((child, i) => {
      const td = row.insertCell();
      td.dataset.label = headings[i];
      td.append(child ?? "—");
    });
  }
  return el;
}
export function tabs(items, active, select) {
  const area = group("rfq-tabs");
  for (const name of items) {
    const b = btn(name, () => select(name));
    b.className = "";
    b.setAttribute("aria-pressed", String(name === active));
    area.append(b);
  }
  return area;
}
// The same file component is used on both sides of the invitation. An
// opaque file ID alone never identifies a file without its request and round.
export function files(context, items, round) {
  if (!items?.length) return sub("No attached files.");
  const error = feedback();
  return stack(
    ...items.map((f) => {
      const download = btn(f.name, async () => {
        error.textContent = "";
        download.disabled = true;
        try {
          const query = new URLSearchParams({ file: f.fileId, round });
          if (!context.token) query.set("rfqId", context.r.id);
          const path = context.token ? "/api/rfq-portal" : "/api/rfq";
          const response = await fetch(path + "?" + query, {
            cache: "no-store",
            credentials: context.token ? "omit" : "same-origin",
            redirect: "error",
            referrerPolicy: "no-referrer",
            headers: context.token
              ? { authorization: "Bearer " + context.token }
              : {},
          });
          if (
            !response.ok ||
            !response.headers
              .get("content-disposition")
              ?.startsWith("attachment")
          )
            throw Error(
              "File unavailable. Refresh the request or contact the buyer.",
            );
          const a = node("a");
          a.download = f.name;
          a.href = URL.createObjectURL(await response.blob());
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        } catch (e) {
          error.textContent = e.message;
        } finally {
          download.disabled = false;
        }
      });
      return row(
        download,
        f.size ? sub(Math.ceil(f.size / 1024) + " KB") : null,
      );
    }),
    error,
  );
}
export function packageView(context, r = context.r) {
  return card(
    split(title(part(r)), sub(stamp(r))),
    row(
      node("strong", scope(r)),
      r.quantity + " " + r.unit,
      r.due && "Reply by " + dateLabel(r.due),
    ),
    text(r.instructions),
    files(context, r.files, r.round),
  );
}
