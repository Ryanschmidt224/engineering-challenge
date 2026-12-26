import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { requestResult } from "./request-result.js";
export const dollars = (cents) =>
  cents == null
    ? "—"
    : (cents / 100).toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
      });
export const qty = (n) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 4 });
export const dateLabel = (s) =>
  s
    ? new Date(s.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Unconfirmed";
export const duration = (days) =>
  days == null
    ? "Unconfirmed"
    : !days
      ? "Ready now"
      : days + (days === 1 ? " workday" : " workdays");
export function rev(q) {
  let n = q.revision,
    result = "";
  while (n > 0) {
    n--;
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26);
  }
  return q.number + " · Rev " + result;
}
export function quoteURL(id, preview = false) {
  return (
    "/inventory.html?quote=" +
    encodeURIComponent(id) +
    (preview ? "&preview=1" : "") +
    "#quotes"
  );
}
export function orderURL(id) {
  return (
    "/inventory.html?customerOrder=" +
    encodeURIComponent(id) +
    "#customer-orders"
  );
}
export function link(label, href, primary = false) {
  const anchor = node(
    "a",
    label,
    primary ? "ui-button ui-button--primary" : "",
  );
  anchor.href = href;
  return anchor;
}
export function block(style, ...children) {
  const div = node("div", "", style);
  div.append(...children);
  return div;
}
export const line = (a, b) =>
  block("sale-line", node("span", a), node("strong", b));
export const note = (text, warn = false) =>
  node("p", text, warn ? "sale-alert" : "sale-note");
export function group(text, ...children) {
  const details = node("details", "", "sale-panel");
  details.append(node("summary", text), ...children);
  return details;
}
export function field(host, label, value = "", attributes = {}) {
  const wrap = node("label", label);
  const input = node("input", "", "ui-control");
  Object.assign(input, attributes);
  input.value = value ?? "";
  wrap.append(input);
  host.append(wrap);
  return input;
}
// Only the approved input fields leave the form. The ledger derives money,
// stock coverage and invoice quantities independently on each write.
export function action(ctx, title, command, primary = true, after) {
  const b = button(
    title,
    async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        const data = command();
        if (data) await ctx.save(data, after);
      } catch (error) {
        ctx.showError(error);
      } finally {
        b.disabled = false;
      }
    },
    { variant: primary ? "primary" : "" },
  );
  return b;
}
export function snapshot(stock) {
  return requestResult(
    "/api/inventory?" + new URLSearchParams({ view: "quote", stock }),
    { cache: "no-store" },
  );
}

// Older revisions are immutable single-item records. Treat them as one
// line for display without migrating or rewriting the signed-off terms.
export function quoteLines(q) {
  return (
    q.lines || [
      {
        ...q,
        lineNo: 1,
        kind: "custom",
        approval: q.acceptedAt
          ? "accepted"
          : q.stage === "declined"
            ? "declined"
            : "pending",
      },
    ]
  );
}
export const lineName = (l) =>
  [l.sku, l.description].filter(Boolean).join(" · ");
export const totalOf = (lines) =>
  lines.reduce((sum, l) => sum + l.totalCents, 0);
