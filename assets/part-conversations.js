import { isWebUrl } from "./family-model.js";
import { releaseHref, releaseSource } from "./part-release-status.js";
import { readControl } from "./part-page-mode.js";
import { editable } from "./project-editors.js";
import { information } from "./project-information.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";

export function conversationEntry(event, source, { compact = false } = {}) {
  const note = event.payload;
  let link;
  // Imported project backups may predate link validation.
  if (typeof note.sourceUrl === "string" && isWebUrl(note.sourceUrl)) {
    link = node("a", "Open original conversation");
    link.href = note.sourceUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  const release = revisionLetter(note.release?.level);
  let released = release ? "Released " + release : "No release yet";
  if (release && source && note.release.releaseId) {
    released = node("a", released);
    released.href = releaseHref(source, note.release.releaseId);
  }
  const draft = revisionLetter(note.draftLevel);
  return information([note.date, note.author].join(" · "), [
    ["Discussion or decision", compact ? null : event.summary],
    ["Participants", note.participants],
    ["Next step", note.nextStep],
    ["Source", link],
    ["On this date", released],
    ["Draft when logged", draft],
  ]);
}

const pathFor = (id) => "/items/" + id + "/conversations";

export function conversationEditor(ctx, item, defaults = {}) {
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
  const draft = { date: today, ...defaults };
  let eventId;
  const editor = editable(
    {
      ...ctx,
      async refresh() {
        if ((await ctx.refresh()) === false) return false;
        const log = document.querySelector(
          '[data-section="part-conversations"][data-item-id="' + item.id + '"]',
        );
        for (let el = log; el; el = el.parentElement)
          if (el.tagName === "DETAILS") el.open = true;
        if (log?.showConversation && eventId) log.showConversation(eventId);
        else log?.scrollIntoView({ block: "nearest" });
      },
    },
    "Log conversation",
    "Save conversation",
    () => ({
      ...draft,
      offsetMinutes: new Date(draft.date + "T23:59:59").getTimezoneOffset(),
    }),
    async (data, token) => {
      const saved = await ctx.client.write(
        ctx.projectId,
        pathFor(item.id),
        "POST",
        data,
        token,
      );
      eventId = saved.eventId;
    },
  );
  editor.fields.append(
    node("strong", partLabel(item)),
    node(
      "p",
      "Your name and the latest release on that date are saved automatically. Approvals and revision letters stay the same.",
      "muted",
    ),
  );
  function entry(key, label, type, maxLength, required = false) {
    const row = field(
      label,
      draft[key],
      (value) => {
        draft[key] = value;
      },
      { type, required },
    );
    const control = row.querySelector("input,textarea");
    if (type === "date") control.max = today;
    else control.maxLength = maxLength;
    editor.fields.append(row);
  }
  entry("summary", "Discussion or decision", "textarea", 4000, true);
  entry("date", "Conversation date", "date", null, true);
  entry("participants", "Participants (optional)", "text", 500);
  entry("nextStep", "Next step (optional)", "text", 1000);
  entry("sourceUrl", "Source link (optional)", "url", 2048);
}

export function conversationSection(ctx, item) {
  const { button, section, sectionActions } = window.BSUI;
  const log = section({ title: "Change log", role: "part-conversations" });
  log.root.dataset.itemId = item.id;
  const create = button("Log conversation", () =>
    conversationEditor(ctx, item),
  );
  create.dataset.pageEdit = "";
  sectionActions(log.body, { primary: create });
  const list = node("div", "", "project-stack");
  const status = node("p", "", "muted");
  status.setAttribute("role", "status");
  const more = readControl(button("Load earlier conversations", load));
  more.hidden = true;
  log.body.append(list, status, more);

  let cursor = null,
    busy = false,
    loaded = false;
  async function load() {
    if (busy) return;
    busy = true;
    more.hidden = true;
    status.textContent = "Loading conversations…";
    try {
      const result = await ctx.client.request(
        "/" +
          ctx.projectId +
          pathFor(item.id) +
          (cursor ? "?before=" + encodeURIComponent(cursor) : ""),
      );
      const source = releaseSource(ctx, item);
      list.append(
        ...result.entries.map((event) => conversationEntry(event, source)),
      );
      status.textContent = list.childElementCount
        ? ""
        : "No conversations logged.";
      cursor = result.nextCursor;
      more.hidden = !cursor;
      more.textContent = "Load earlier conversations";
      loaded = true;
    } catch (error) {
      status.textContent = error.message;
      more.textContent = "Try again";
      more.hidden = false;
    } finally {
      busy = false;
    }
  }
  log.root.addEventListener("toggle", () => {
    if (log.root.open && !loaded) void load();
  });
  return log.root;
}
