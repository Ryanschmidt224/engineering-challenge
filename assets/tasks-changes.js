import { beginActivity } from "./activity-feedback.js";
import {
  changeHref,
  changeQueue,
  personName,
  saveChange,
} from "./change-client.js";
import { changeRows, questionRows } from "./change-queue.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { node, actions } from "./workshop-ui.js";

const { button } = window.BSUI;
const path = (view, person, rest = {}) =>
  "/tasks.html?" +
  new URLSearchParams({ view, ...(person && { person }), ...rest });
const titles = {
  questions: "My questions",
  changes: "Changes",
  responsibilities: "My Responsibilities",
};
const labels = {
  questions: {
    open: "Open",
    waiting: "Waiting for information",
    answered: "Answered",
  },
  changes: {
    open: "Action needed",
    waiting: "Waiting",
    declined: "Request declined",
    notices: "Notifications",
  },
};
function link(name, href, style = "ui-button") {
  const el = node("a", name, style);
  el.href = href;
  return el;
}
export function destination(row, person) {
  return row.question
    ? path("questions", person, {
        change: row.record.id,
        question: row.question.id,
        partId: row.scope.partId,
      })
    : changeHref(row.scope.partId, {
        change: row.record.id,
        person,
        ...(row.opId && { opId: row.opId }),
      });
}
function countLink(el, count, description = count + " open") {
  el.lastElementChild?.remove();
  if (!count) {
    el.removeAttribute("aria-description");
    return;
  }
  const amount = node("span", " · " + count);
  amount.setAttribute("aria-hidden", "true");
  el.append(amount);
  el.setAttribute("aria-description", description);
}

// This browser remembers only notice IDs per directory person. Viewing a
// notice never acknowledges a decision, resolves an action or sends a receipt.
function newNotices(rows, person, mark = false) {
  const notices = rows.filter((row) => row.noticeId);
  const key = "bs.change-notices." + person;
  try {
    const seen = new Set(JSON.parse(localStorage.getItem(key) || "[]"));
    if (mark)
      localStorage.setItem(
        key,
        JSON.stringify(notices.map((row) => row.noticeId)),
      );
    return notices.filter((row) => !seen.has(row.noticeId));
  } catch {
    return notices;
  }
}

// Keep task assignment and engineering counts independent. A failed changes
// request must never hide manufacturing tasks or clear their read markers.
export function changeShortcuts() {
  const questions = link(titles.questions, path("questions")),
    changes = link(titles.changes, path("changes")),
    responsibilities = link(titles.responsibilities, path("responsibilities"));
  const notification = node("div", "", "change-task-notification");
  let latest;
  let generation = 0;
  function render(personId) {
    const person =
      ((!latest ||
        latest.people.some((p) => p.id === personId && !p.archived)) &&
        personId) ||
      latest?.personId;
    responsibilities.href = path("responsibilities", personId);
    questions.href = path("questions", person);
    changes.href = path("changes", person);
    notification.replaceChildren();
    const openRows = (rows) => rows.filter((row) => row.status === "open");
    const asked =
      latest && person ? openRows(questionRows(latest.scopes, person)) : [];
    const rows = latest && person ? changeRows(latest.scopes, person) : [];
    const pending = openRows(rows);
    const notices = person ? newNotices(rows, person) : [];
    countLink(questions, asked.length);
    countLink(
      changes,
      pending.length + notices.length,
      [
        pending.length && pending.length + " open",
        notices.length && notices.length + " new",
      ]
        .filter(Boolean)
        .join(", "),
    );
    if (!asked.length && !pending.length && !notices.length) return;
    notification.append(node("span", personName(latest, person), "muted"));
    for (const row of [asked[0], pending[0], notices[0]].filter(Boolean)) {
      const prompt = [
        row.scope.part_number,
        row.question ? "Question" : row.label,
        row.prompt,
      ]
        .filter(Boolean)
        .join(" · ");
      const shortcut = link(
        prompt,
        destination(row, person),
        row.status === "declined" ? "change-task-decline-alert" : "",
      );
      if (row.noticeId)
        shortcut.addEventListener("click", () => {
          const unread = new Set(notices);
          newNotices(
            rows.filter((r) => r === row || !unread.has(r)),
            person,
            true,
          );
        });
      notification.append(shortcut);
    }
  }
  async function refresh(getPerson) {
    const stamp = ++generation;
    try {
      const next = await changeQueue();
      if (stamp !== generation) return;
      latest = next;
      render(getPerson());
      return next;
    } catch {
      if (stamp !== generation) return;
      latest = null;
      render(getPerson());
      notification.append(
        node(
          "span",
          "Open My questions or Changes to retry loading counts.",
          "muted",
        ),
      );
    }
  }
  return {
    questions,
    changes,
    responsibilities,
    notification,
    render,
    refresh,
  };
}

function rowHeading(row) {
  const { scope, record, opId } = row;
  const op = scope.operations.find((entry) => entry.id === opId);
  return [
    partLabel(scope, scope.name),
    !row.question &&
      record.level &&
      (record.issuedLevel || record.releaseId ? "Rev " : "Draft ") +
        revisionLetter(record.issuedLevel || record.level),
    row.question?.operation || op?.title,
    row.status === "declined" ? "Unchanged" : row.label,
  ]
    .filter(Boolean)
    .join(" · ");
}
function renderSection(label, rows, person, status) {
  const section = node("section", "", "change-task-section");
  const heading = node("h2", label + " · " + rows.length);
  if (status === "declined") section.classList.add("change-task-declined");
  section.append(heading);
  for (const row of rows) {
    const entry = link("", destination(row, person), "change-task-row");
    entry.append(
      node("span", rowHeading(row), "muted"),
      node("strong", row.prompt),
    );
    if (row.status === "declined")
      entry.append(node("span", row.record.reason));
    section.append(entry);
  }
  return section;
}

function titleBar(text, ...controls) {
  const heading = node("div", "", "tasks-heading");
  heading.append(node("h1", text), actions(...controls));
  document.title = text + " — Building Schmidt";
  return heading;
}

function unavailable(main, view) {
  const error = node(
    "p",
    "This " +
      (view === "questions" ? "question" : "change") +
      " is unavailable for this person.",
    "tasks-error",
  );
  error.setAttribute("role", "alert");
  main.replaceChildren(
    error,
    actions(link(titles[view], path(view)), link("Tasks", "/tasks.html")),
  );
}

async function showQuestion(main, data, person, id) {
  const params = new URLSearchParams(location.search);
  const rows = questionRows(data.scopes, person);
  const row = rows.find(
    ({ record, question, scope }) =>
      question.id === id &&
      (!params.has("change") || record.id === params.get("change")) &&
      (!params.has("partId") || scope.partId === params.get("partId")),
  );
  if (!row) return unavailable(main, "questions");
  const { inquiryView } = await import("./change-inquiry.js");
  const back = link(titles.questions, path("questions", person));
  countLink(back, rows.filter((r) => r.status === "open").length);
  const header = titleBar("Question for you", back);
  const { scope, record } = row;
  const onSave = async (body) => {
    await saveChange(scope, {
      ...body,
      participantId: person,
      changeId: record.id,
    });
    // Commit first. A fresh read failure cannot turn a recorded answer
    // into a second submission from a still-enabled form.
    history.replaceState(null, "", back.href);
    main.replaceChildren();
    await showChangeTasks(main, "questions", "Reply saved.");
  };
  const panel = inquiryView(scope, record, {
    participantId: person,
    questionId: id,
    onSave,
    full: false,
  });
  main.replaceChildren(
    header,
    node("p", "Recording for " + personName(data, person), "muted"),
    panel,
  );
}

function showList(main, data, view, personId, feedback) {
  const person = node("select", "", "ui-control");
  if (!personId) person.add(new Option("Choose a person", ""));
  for (const entry of data.people)
    if (!entry.archived) person.add(new Option(entry.name, entry.id));
  person.value = personId || "";
  const label = node("label", "Person");
  label.append(person);
  const text = node("input", "", "ui-control");
  text.type = "search";
  text.placeholder = "Part number, name or operation";
  const search = node(
    "label",
    view === "questions" ? "Search questions" : "Search changes",
  );
  search.append(text);
  const filters = node("div", "", "change-task-filters");
  filters.append(label, search);
  const results = node("div", "", "change-task-links");
  const other = view === "questions" ? "changes" : "questions";
  const alternate = link(titles[other], path(other, personId));
  const responsibility = link(
    titles.responsibilities,
    path("responsibilities", personId),
  );
  const heading = titleBar(
    titles[view],
    link("Tasks", "/tasks.html"),
    alternate,
    responsibility,
    button("Refresh", () => location.reload()),
  );
  const info = node("p", "", "muted");
  main.replaceChildren(heading, filters, info);
  if (feedback) {
    const note = node("p", feedback, "tasks-feedback");
    note.setAttribute("role", "status");
    main.append(note);
    person.addEventListener("change", () => note.remove(), { once: true });
  }
  main.append(results);
  const render = () => {
    const id = person.value;
    const selected = data.people.find((p) => p.id === id);
    if (!selected) {
      info.hidden = false;
      info.textContent = "Select the person whose work you want to review.";
      results.replaceChildren();
      return;
    }
    info.textContent = (selected.departments || []).join(" · ");
    info.hidden = !info.textContent;
    const term = text.value.trim().toLocaleLowerCase();
    const rows = (view === "questions" ? questionRows : changeRows)(
      data.scopes,
      id,
    ).filter(
      (r) =>
        !term ||
        [rowHeading(r), r.prompt].join(" ").toLocaleLowerCase().includes(term),
    );
    results.replaceChildren();
    for (const [status, label] of Object.entries(labels[view])) {
      const visible = rows.filter((row) => row.status === status);
      if (!visible.length && status !== "open") continue;
      const section = renderSection(label, visible, id, status);
      if (!visible.length)
        section.append(
          node(
            "p",
            term
              ? "No matches."
              : view === "questions"
                ? "No open questions."
                : "No changes need your attention.",
            "muted",
          ),
        );
      results.append(section);
    }
    if (view === "changes" && !term) newNotices(rows, id, true);
  };
  person.onchange = () => {
    alternate.href = path(other, person.value);
    responsibility.href = path("responsibilities", person.value);
    history.replaceState(null, "", path(view, person.value));
    text.value = "";
    render();
  };
  text.oninput = render;
  render();
}
export async function showChangeTasks(main, view, feedback = "") {
  if (!main.classList.contains("tasks-changes")) {
    main.classList.add("tasks-changes");
    window.addEventListener("pagehide", (event) => {
      if (event.persisted) main.hidden = true;
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) location.reload();
    });
  }
  const end = beginActivity(
    main,
    "Loading " + titles[view].toLowerCase() + "…",
  );
  try {
    const data = await changeQueue();
    const params = new URLSearchParams(location.search);
    const person = params.get("person") || data.personId;
    if (person && !data.people.some((p) => !p.archived && p.id === person))
      return unavailable(main, view);
    if (view === "questions" && params.has("question"))
      return await showQuestion(main, data, person, params.get("question"));
    showList(main, data, view, person, feedback);
  } catch (error) {
    if ([401, 403].includes(error.status))
      return location.replace("/tasks.html");
    main.replaceChildren(
      node("h1", titles[view]),
      node(
        "p",
        [feedback, "Could not load this list."].filter(Boolean).join(" "),
      ),
      actions(
        button("Try again", () => location.reload()),
        link("Tasks", "/tasks.html"),
      ),
    );
  } finally {
    end();
  }
}
