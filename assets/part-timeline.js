import { featureVisibility } from "./feature-visibility.js";
import { changeHref } from "./change-client.js";
import { label } from "./change-part-view.js";
import { conversationEntry } from "./part-conversations.js";
import { readControl } from "./part-page-mode.js";
import { releaseHref } from "./part-release-status.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

function releaseRow(source, row) {
  const current = source.release?.releaseId === row.releaseId;
  const link = node(
    "a",
    (current ? "Revision " : "Released ") + revisionLetter(row.level),
  );
  link.href = releaseHref(source, row.releaseId);
  const line = node("div", "", "part-release-line"),
    details = node("div");
  line.append(
    link,
    node(
      "span",
      new Date(row.createdAt).toLocaleDateString() + " · " + row.releasedBy,
      "muted",
    ),
  );
  if (row.imported) line.append(node("strong", "Imported history"));
  else if (current) {
    line.append(node("strong", "Current"));
    const pending = row.operations.filter((op) => !op.approvedAt).length;
    if (featureVisibility().production && row.operations.length) {
      const reviews = node(
        "a",
        pending
          ? pending + (pending === 1 ? " review pending" : " reviews pending")
          : "All operations approved",
      );
      reviews.href = link.href + "#operation-reviews";
      line.append(reviews);
    }
  }
  details.append(line, node("p", row.whatChanged, "part-release-change"));
  return details;
}

// A summary belongs to one discussion. Only infer a legacy association from
// a verified link to this original part and one of its own live threads.
function topicFor(note, source, topics) {
  if (note.changeId) return topics.has(note.changeId) ? note.changeId : null;
  if (!note.sourceUrl) return null;
  try {
    const url = new URL(note.sourceUrl);
    const id = url.searchParams.get("change");
    if (
      url.origin === location.origin &&
      ["/project", "/project.html"].includes(url.pathname) &&
      url.searchParams.get("partId") === source.partId &&
      !url.searchParams.has("imported") &&
      !topics.get(id)?.imported &&
      topics.has(id)
    )
      return id;
  } catch {
    // Free-form links from early backups remain standalone notes.
  }
  return null;
}

function noteRow(event, source) {
  const details = node("details", "", "timeline-note");
  details.dataset.noteId = event.id;
  const header = node("summary");
  // Discussion dates are calendar days, so don't shift them through UTC.
  const date = new Date(event.payload.date + "T12:00:00").toLocaleDateString();
  header.append(
    node("span", date + " · Conversation", "muted"),
    node("span", event.summary),
  );
  details.append(header, conversationEntry(event, source, { compact: true }));
  return details;
}

function topicRow(source, record, imported) {
  const root = node("div");
  const row = node("div", "", "change-entry");
  if (record.state === "declined") row.classList.add("change-declined");
  const info = node("div");
  const heading = [
    new Date(record.updatedAt).toLocaleDateString(),
    imported ? "Imported history" : null,
    record.state === "released" ? "Change" : label(record),
  ];
  info.append(
    node("strong", heading.filter(Boolean).join(" · ")),
    node("p", record.what),
  );
  if (record.state === "declined") info.append(node("p", record.reason));
  const link = node("a", "Open");
  link.href = changeHref(source.partId, {
    change: record.id,
    ...(imported && { imported: "1" }),
  });
  link.setAttribute("aria-label", "Open " + record.what);
  row.append(info);
  if (featureVisibility().team) row.append(link);
  const notes = node("div");
  notes.dataset.topicNotes = record.id;
  root.append(row, notes);
  return root;
}

const recentFirst = (a, b) =>
  b.date.localeCompare(a.date) || b.time.localeCompare(a.time);

export function appendPartTimeline(ctx, item, panel, source) {
  const log = window.BSUI.section({
    title: "Releases and discussions",
    role: "part-conversations",
    open: true,
  });
  log.root.dataset.itemId = item.id;
  const history = node("div", "", "part-release-list");
  const status = node("p", "", "muted");
  status.setAttribute("role", "status");
  const more = readControl(
    window.BSUI.button("Load earlier conversations", load),
  );
  more.hidden = true;
  log.body.append(history, status, more);
  panel.body.append(log.root);
  const path = "/" + ctx.projectId + "/items/" + item.id;
  let busy = false,
    cursor = null,
    releases,
    scope,
    focusId;
  const notes = [];
  const linked = new Map();

  // The same discussion can move from an open row to a selected detail
  // without reloading. Show its summaries exactly once at the visible topic.
  panel.refreshNotes = () => {
    const seen = new Set();
    for (const slot of panel.body.querySelectorAll("[data-topic-notes]")) {
      const id = slot.dataset.topicNotes;
      const group = linked.get(id);
      if (!group || seen.has(id)) {
        slot.replaceChildren();
        continue;
      }
      seen.add(id);
      if (slot.firstChild === group) continue;
      slot.replaceChildren(group);
    }
  };

  function render() {
    const groups = new Map(
      releases.map((row) => [row.releaseId, { row, entries: [] }]),
    );
    const other = [];
    const topics = new Map();
    const conversationGroups = new Map();
    for (const [records, imported] of [
      [scope.records, false],
      [scope.imported, true],
    ]) {
      for (const record of records) {
        topics.set(record.id, { imported });
        if (
          featureVisibility().team &&
          !imported &&
          !["closed", "declined", "released"].includes(record.state)
        )
          continue;
        const destination =
          groups.get(record.issuedReleaseId)?.entries || other;
        destination.push({
          date: record.updatedAt.slice(0, 10),
          time: record.updatedAt,
          element: topicRow(source, record, imported),
        });
      }
    }
    for (const note of notes) {
      const id = topicFor(note.payload, source, topics);
      const element = noteRow(note, source);
      if (id) {
        if (!conversationGroups.has(id)) conversationGroups.set(id, []);
        conversationGroups.get(id).push(element);
      } else {
        const destination =
          groups.get(note.payload.release?.releaseId)?.entries || other;
        destination.push({
          date: note.payload.date,
          time: note.created_at,
          element,
        });
      }
    }
    const result = [];
    if (other.length) {
      const block = node("div");
      block.append(
        node("strong", "No linked release"),
        ...other.sort(recentFirst).map((r) => r.element),
      );
      result.push(block);
    }
    for (const { row, entries } of groups.values()) {
      const block = releaseRow(source, row);
      block.append(...entries.sort(recentFirst).map((r) => r.element));
      result.push(block);
    }
    history.replaceChildren(...result);
    linked.clear();
    for (const [id, entries] of conversationGroups) {
      const list = node("details", "", "timeline-linked");
      list.append(
        node("summary", "Conversations (" + entries.length + ")"),
        ...entries,
      );
      linked.set(id, list);
    }
    panel.refreshNotes();
    log.root.hidden = !result.length && !cursor;
    status.textContent = "";
    more.hidden = !cursor;
    more.textContent = "Load earlier conversations";
  }

  async function load() {
    if (busy) return;
    busy = true;
    more.hidden = true;
    status.textContent = "Loading releases and discussions…";
    try {
      const [loaded, issued, page] = await Promise.all([
        scope || panel.loadChangeScope(),
        releases ||
          ctx.client.request(path + "/releases").then((data) => data.releases),
        ctx.client.request(
          path +
            "/conversations" +
            (cursor ? "?before=" + encodeURIComponent(cursor) : ""),
        ),
      ]);
      scope = loaded;
      releases = issued;
      notes.push(...page.entries);
      cursor = page.nextCursor;
      render();
    } catch (error) {
      status.textContent = error.message;
      more.textContent = "Try again";
      more.hidden = false;
      return;
    } finally {
      busy = false;
    }
    if (focusId) showConversation(focusId);
  }

  function showConversation(id) {
    focusId = id;
    if (busy) return;
    const target = panel.body.querySelector('[data-note-id="' + id + '"]');
    if (!target) {
      if (!scope || cursor) void load();
      return;
    }
    focusId = null;
    for (let el = target; el; el = el.parentElement)
      if (el.tagName === "DETAILS") el.open = true;
    target.scrollIntoView({ block: "nearest" });
  }
  log.root.showConversation = showConversation;
  panel.root.addEventListener("toggle", () => {
    if (panel.root.open && !scope) void load();
  });
}
