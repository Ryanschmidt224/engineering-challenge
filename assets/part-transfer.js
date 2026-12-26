import { button } from "./ui.js";
import { node } from "./workshop-ui.js";
import { partHref } from "./part-links.js";

const endpoint = "/api/project-engine/part-migration";
const originals = "/project.html?view=originals";
const original = (id) =>
  "/project.html?" + new URLSearchParams({ project: id });
const collection = (id) =>
  "/items.html?" + new URLSearchParams({ category: id });
const label = (scope) => "P" + scope.number + " · " + scope.name;

function link(title, href, action = false) {
  const a = node("a", title, action ? "ui-button" : "");
  a.href = href;
  return a;
}

function size(value) {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (value >= 1024 && i < 3) {
    value /= 1024;
    i++;
  }
  return Number(value.toFixed(1)) + " " + units[i];
}
function count(n, word) {
  return n.toLocaleString() + " " + word + (n === 1 ? "" : "s");
}

async function request(revision) {
  // Only the explicit review action may change the owner model. The server
  // verifies that the records still match the set the owner just saw.
  const res = await fetch(endpoint, {
    cache: "no-store",
    ...(revision !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision }),
    }),
  });
  const value = await res.json();
  if (!res.ok)
    throw Error(
      value.error ||
        "Could not check the transfer. Reload to review the current records.",
    );
  if (!Array.isArray(value.report?.scopes))
    throw Error("The move report is unavailable. Reload to try again.");
  return value;
}
function shell({ content, heading, pageActions }, title) {
  document.title = title + " — Building Schmidt";
  heading.textContent = title;
  pageActions.replaceChildren(link("All parts", "/items.html", true));
  const area = node("div", "", "part-transfer");
  content.replaceChildren(area);
  return area;
}
function related(scope, report, actions) {
  const parent = report.scopes.find((s) => s.id === scope.parentId);
  if (parent)
    actions.append(link("Test for " + parent.name, original(parent.id)));
  for (const child of report.scopes.filter((s) => s.parentId === scope.id))
    actions.append(link("Test · " + child.name, original(child.id)));
}
function summary(report, migrated) {
  const intro = node("section", "", "transfer-intro");
  intro.append(
    node("h2", migrated ? "What moved" : "Review this move"),
    node(
      "p",
      [
        count(report.scopes.length, "original"),
        count(report.items, "distinct item"),
        report.shared + " shared",
        count(report.files, "file"),
        size(report.bytes),
      ].join(" · "),
    ),
  );
  intro.append(
    node(
      "p",
      migrated
        ? "This receipt records membership and file counts at the time of the move. Open a named record to find its notes, files, development tests and part links."
        : "All numbered items will open in Parts. Existing component trees and shared part numbers stay together. A collection groups the items from each active build. Its membership creates no demand for stock.",
    ),
  );
  if (!migrated)
    intro.append(
      node(
        "p",
        "This is a one-way change for this account. Project editing and project-level demand will stop. Existing orders, inventory balances, revisions and files are retained. Nothing is deleted.",
      ),
    );
  return intro;
}

export async function showMove(ui) {
  const result = await request();
  if (ui.stale()) return;
  const { migrated, report, revision } = result;
  const area = shell(ui, migrated ? "Original records" : "Move to Parts");
  area.append(summary(report, migrated));
  if (migrated && result.migratedAt)
    area.append(
      node(
        "small",
        "Moved " + new Date(result.migratedAt).toLocaleString(),
        "muted",
      ),
    );
  const empty = report.scopes.filter((s) => s.empty).length;
  if (empty)
    area.append(
      node(
        "p",
        count(empty, "record") +
          " with no active items. Keep for review. Notes, development records or uploads may still be useful.",
        "transfer-note",
      ),
    );
  for (const s of report.scopes) {
    const line = node("section", "", "transfer-row");
    const details = node("div");
    const name = node("h2");
    if (migrated) name.append(link(label(s), original(s.id)));
    else name.textContent = label(s);
    const parent = report.scopes.find((p) => p.id === s.parentId);
    details.append(
      name,
      node(
        "p",
        [
          parent && "Test for " + parent.name,
          s.archived && "Archived",
          s.empty ? "No active items" : count(s.partIds.length, "item"),
          count(s.files, "file"),
          size(s.bytes),
        ]
          .filter(Boolean)
          .join(" · "),
        "muted",
      ),
    );
    // A test without a parts list may be the only record of an experiment.
    // Show what survives so an empty collection is never a deletion signal.
    if (s.empty) {
      const saved = [
        [s.storedItems, "stored item"],
        [s.notes, "note"],
        [s.testNotes, "test field"],
        [s.milestones, "milestone"],
        [s.records, "record"],
        [s.steps, "step"],
        [s.events, "event"],
      ]
        .filter(([n]) => n)
        .map(([n, word]) => count(n, word));
      details.append(
        node(
          "p",
          saved.join(" · ") ||
            (s.hasEvidence
              ? "Includes saved details or files."
              : "No saved details, files or activity found."),
        ),
      );
    }
    line.append(details);
    if (s.empty)
      line.append(node("span", "Retained for review", "transfer-note"));
    else if (migrated && s.collectionId)
      line.append(link("View collection", collection(s.collectionId), true));
    area.append(line);
  }
  if (migrated) return;
  if (report.blocked) {
    area.append(node("p", report.blocked, "error"));
    return;
  }
  const status = node("p");
  status.setAttribute("role", "status");
  const go = button(
    "Finish move to Parts",
    async () => {
      go.disabled = true;
      status.textContent = "Checking for changes and moving to Parts…";
      try {
        const saved = await request(revision);
        if (!saved.migrated)
          throw Error(
            "The move could not be confirmed. Review the current records.",
          );
        if (!ui.stale()) location.replace(originals);
      } catch (e) {
        // An interrupted response may follow a successful commit. A fresh GET
        // distinguishes a completed move from a new review without double writes.
        status.textContent = e.message + " ";
        status.append(
          link("Check current status", "/project.html?view=move-parts"),
        );
      }
    },
    { variant: "primary" },
  );
  go.disabled = !revision;
  const actions = node("div", "", "ui-actions");
  actions.append(go, link("Cancel", "/items.html"));
  area.append(actions, status);
}

function section(title) {
  const box = node("details");
  box.append(node("summary", title));
  return box;
}

function narrative(main, project) {
  const o =
    typeof project.overview === "string"
      ? JSON.parse(project.overview || "{}")
      : project.overview || {};
  for (const text of [o.shortSummary, o.description, o.cadNote])
    if (text) main.append(node("p", text));
  if (o.tags?.length) main.append(node("small", o.tags.join(" · "), "muted"));
  for (const [title, entries] of [
    [
      "Design intent",
      o.intentVersions?.length ? o.intentVersions : [o.intent].filter(Boolean),
    ],
    ["Milestones", o.milestones],
    ["Notes", o.notes],
    ["CAD links", o.cadLinks],
    ["Development test", [o.developmentTest].filter(Boolean)],
  ]) {
    if (!Array.isArray(entries) || !entries.length) continue;
    const box = section(title);
    for (const entry of entries) {
      const block = node("article");
      if (entry.title || entry.name)
        block.append(node("strong", entry.title || entry.name));
      for (const [key, text] of Object.entries(entry)) {
        if (
          !text ||
          typeof text !== "string" ||
          ["id", "name", "title", "parentId"].includes(key)
        )
          continue;
        const field = node("p");
        field.append(
          node(
            "small",
            key.replace(/[A-Z]/g, (m) => " " + m.toLowerCase()) + " · ",
            "muted",
          ),
        );
        if (/^https?:\/\//i.test(text)) field.append(link(text, text));
        else field.append(document.createTextNode(text));
        block.append(field);
      }
      box.append(block);
    }
    main.append(box);
  }
}

function historyList(main, client, id) {
  const box = section("History");
  const rows = node("div"),
    error = node("p", "", "error");
  let cursor;
  const more = button("Load earlier", async () => {
    more.disabled = true;
    error.textContent = "";
    try {
      const query = new URLSearchParams({ limit: 30 });
      if (cursor) query.set("cursor", cursor);
      const data = await client.request("/" + id + "/history?" + query);
      if (!data.entries.length && !cursor)
        rows.append(node("p", "No history yet."));
      for (const event of data.entries) {
        const row = node("article");
        row.append(
          node(
            "strong",
            [event.part_number, event.display_title || event.title]
              .filter(Boolean)
              .join(" · "),
          ),
          node("p", new Date(event.created_at).toLocaleString(), "muted"),
        );
        if (event.outcome) row.append(node("p", event.outcome));
        rows.append(row);
      }
      cursor = data.nextCursor;
      more.hidden = !cursor;
    } catch (e) {
      error.textContent = e.message;
    } finally {
      more.disabled = false;
    }
  });
  box.append(rows, error, more);
  box.ontoggle = () => {
    if (box.open && !rows.childElementCount && !more.disabled) more.click();
  };
  main.append(box);
}

// Legacy bookmarks land here. Keep original files and development context
// discoverable while every editable link targets the one company part ID.
export async function showOriginal(ui) {
  const { state, client } = ui;
  const { report } = await request();
  if (ui.stale()) return;
  const scope = report.scopes.find((s) => s.id === state.project.id);
  if (!scope) {
    location.replace("/items.html");
    return;
  }
  const main = shell(ui, label(scope));
  ui.pageActions.prepend(link("Original records", originals, true));
  const header = node("section", "", "transfer-intro");
  const nav = node("div", "", "ui-actions");
  related(scope, report, nav);
  header.append(
    node("h2", "Original record"),
    node("p", "Read only. Open a numbered item in Parts to make changes."),
    nav,
  );
  main.append(header);
  narrative(main, state.project);
  const ids = new Set(scope.partIds);
  const members = state.libraryItems.filter((p) => ids.has(p.partId));
  const parts = section("Items at transfer · " + ids.size);
  parts.open = true;
  for (const p of members)
    parts.append(link(p.part_number + " · " + p.name, partHref(p)));
  if (!ids.size)
    parts.append(node("p", "No active items were linked at transfer."));
  if (members.length < ids.size)
    parts.append(
      node(
        "p",
        "Some original items are no longer available in Parts.",
        "muted",
      ),
    );
  main.append(parts);
  const files = state.files.filter((f) => f.state === "ready");
  const attachments = section("Stored files · " + files.length);
  const base = "/api/project-engine/projects/" + scope.id;
  for (const f of files)
    attachments.append(
      link(f.name + " · " + size(f.size), base + "/files/" + f.id),
    );
  if (files.length) main.append(attachments);
  historyList(main, client, scope.id);
  main.append(link("Export retained records", base + "/export"));
}
