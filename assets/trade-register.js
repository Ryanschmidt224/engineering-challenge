import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

export function tradeTabs(names, active, select) {
  const area = node("div", "", "trade-tabs");
  for (const [index, name] of names.entries()) {
    const b = button(name, () => {
      for (const child of area.children)
        child.setAttribute("aria-pressed", String(child === b));
      select(index);
    });
    b.className = "";
    b.setAttribute("aria-pressed", String(index === active));
    area.append(b);
  }
  return area;
}

export function register(host, title, controls) {
  const area = node("section", "", "trade-register");
  area.setAttribute("aria-label", title);
  const bar = node("div", "", "trade-bar"),
    body = node("div", "", "trade-list");
  bar.append(...controls);
  if (controls.length) area.append(bar);
  area.append(body);
  host.append(area);
  return body;
}

export function tradeTable(labels, rows, empty, css = "") {
  if (!rows.length) return node("p", empty, "trade-empty");
  const table = node("table", "", "trade-grid");
  const head = table.createTHead().insertRow();
  for (const name of labels) {
    const h = node("th", name);
    h.scope = "col";
    head.append(h);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    if (css) row.className = css;
    for (const [i, value] of values.entries()) {
      const cell = row.insertCell();
      cell.dataset.label = labels[i];
      cell.append(value ?? "—");
    }
    const link = row.querySelector("a");
    if (link)
      row.onclick = (e) => {
        if (
          !e.target.closest("a,button,input,summary") &&
          !window.getSelection().toString()
        )
          link.click();
      };
  }
  return table;
}
export function withDetail(value, description) {
  const box = node("div");
  box.append(value);
  if (description) box.append(node("span", description, "trade-sub"));
  return box;
}
export function findControl(name) {
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = name;
  search.setAttribute("aria-label", name);
  return search;
}
export const matches = (search, ...fields) => {
  const text = fields.join(" ").toLowerCase();
  return search.value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((t) => text.includes(t));
};
export const calendarDate = (value) =>
  value
    ? new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        dateStyle: "medium",
      })
    : "—";

// Quote editors have their own URLs. Keep New a real link so it also
// works in a separate tab. Orders use inline or modal editors instead.
function stageRow(count, total, label, { complete, create, change, listHref }) {
  const row = node("div", "", "trade-tabs");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label + " stage");
  const controls = new Map();
  function select(key) {
    for (const [id, b] of controls)
      b.setAttribute("aria-pressed", String(key === id));
  }
  function add(key, name, n) {
    const b = node(listHref ? "a" : "button", name);
    b.dataset.pageRead = "";
    if (n !== undefined) {
      b.setAttribute("aria-label", name);
      b.setAttribute("aria-description", n + " " + label.toLowerCase() + "s");
      b.append(node("small", " " + n));
    }
    if (listHref) {
      const url = new URL(listHref, location.origin);
      if (key === "complete") url.searchParams.set("stage", "complete");
      b.href = url.pathname + url.search + url.hash;
      row.append(b);
      return;
    }
    b.type = "button";
    b.onclick = async () => {
      if (b.getAttribute("aria-pressed") === "true") return;
      if (key === "new") {
        select(key);
        const modal = create();
        // The purchase editor is modal. Closing it restores its previous list.
        if (modal) {
          await modal;
          select(complete ? "complete" : "active");
        }
        return;
      }
      // A draft can veto a change while the leave prompt is open.
      if ((await change(key === "complete")) === false || !row.isConnected)
        return;
      complete = key === "complete";
      select(key);
      const url = new URL(location.href);
      for (const k of ["customerOrder", "orderTab", "stage", "invoice"])
        url.searchParams.delete(k);
      if (complete) url.searchParams.set("stage", "complete");
      history.replaceState(history.state, "", url);
    };
    row.append(b);
    controls.set(key, b);
  }
  if (listHref) {
    // New is the current page. Clicking it again must not reset the draft.
    const current = node("a", "New");
    current.setAttribute("role", "link");
    current.setAttribute("aria-current", "page");
    row.append(current);
  } else if (typeof create === "string") {
    const link = node("a", "New");
    link.href = create;
    row.append(link);
  } else if (create) add("new", "New");
  add("active", "In process", count);
  add("complete", "Complete", total - count);
  select(complete ? "complete" : "active");
  return { row, controls };
}

export function newQuoteStages({ panel, count, total }, listHref) {
  panel.classList.add("quote-register");
  const { row } = stageRow(count, total, "Quote", { listHref });
  panel.prepend(row);
}

export function quoteStages(panel, count, total, complete, href, change) {
  // A pin or Back may target a different stage from this mounted list.
  panel.classList.add("quote-register");
  panel.dataset.stage = complete ? "complete" : "";
  const { row } = stageRow(count, total, "Quote", {
    complete,
    create: href,
    change(next) {
      panel.dataset.stage = next ? "complete" : "";
      change(next);
    },
  });
  panel.prepend(row);
}

export function orderStages(count, total, complete, create, change) {
  const { row, controls } = stageRow(count, total, "Order", {
    complete,
    create,
    change,
  });
  row.classList.add("order-stages");
  // Keep the backup reminder below the entire navigation stack.
  document.querySelector(".ui-workflow").after(row);
  return () => {
    controls.get("active").click();
    controls.get("new")?.focus();
  };
}
