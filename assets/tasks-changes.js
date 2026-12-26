import { beginActivity } from "./activity-feedback.js";
import {
  changeHref,
  changeQueue,
  personName,
  saveChange,
} from "./change-client.js";
import {
  changeRows,
  questionRows,
  sentRows,
  sentLabels,
} from "./change-queue.js";
import {
  workTabs,
  workHeading,
  headingPerson,
  inboxType,
  workPath as path,
  workTitles as titles,
} from "./work-tabs.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { node, actions } from "./workshop-ui.js";

const { button } = window.BSUI;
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
const loadReviews = () =>
  import("./tasks-reviews.js")
    .then((module) => module.loadInboxReviews())
    .catch(() => null);

export function changeShortcuts(view, initial, reviews) {
  const { nav, links, setPerson } = workTabs(view);
  let latest = initial;
  let generation = 0;
  function render(personId, currentReviews = reviews) {
    reviews = currentReviews;
    const person =
      personId && personId !== "unassigned" && personId !== "all"
        ? personId
        : latest?.personId;
    setPerson(personId, person);

    const openRows = (rows) => rows.filter((row) => row.status === "open");
    const asked =
      latest && person ? openRows(questionRows(latest.scopes, person)) : [];
    const rows = latest && person ? changeRows(latest.scopes, person) : [];
    const pending = openRows(rows);
    const notices = person ? newNotices(rows, person) : [];
    const count =
      asked.length +
      pending.length +
      notices.length +
      (reviews?.count(person) || 0);
    countLink(
      links.inbox,
      count,
      count + " open or new · Questions, changes and reviews",
    );
  }
  async function refresh(getPerson) {
    const stamp = ++generation;
    try {
      const [next, pendingReviews] = await Promise.all([
        changeQueue(),
        view === "reviews" ? null : loadReviews(),
      ]);
      if (stamp !== generation) return;
      latest = next;
      if (view !== "reviews") reviews = pendingReviews;
      render(getPerson());
      return next;
    } catch {
      if (stamp !== generation) return;
      latest = null;
      render(getPerson());
    }
  }
  return { nav, render, refresh };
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

function titleBar(control) {
  const heading = node("div", "", "tasks-heading");
  heading.append(node("h1", workHeading()), control);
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

async function showQuestion(main, data, person, id, reviews) {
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
  const shortcuts = changeShortcuts("questions", data, reviews);
  shortcuts.render(person);
  const back = link("Back to questions", path("questions", person));
  const header = titleBar(back);
  document.title =
    "Question for you · " + workHeading() + " — Building Schmidt";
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
    shortcuts.nav,
    node("p", "Recording for " + personName(data, person), "muted"),
    panel,
  );
}

function showList(main, data, view, personId, feedback, reviews) {
  const person = node("select", "", "ui-control");
  if (!personId) person.add(new Option("Choose a person", ""));
  for (const entry of data.people)
    if (!entry.archived) person.add(new Option(entry.name, entry.id));
  person.value = personId || "";

  const text = node("input", "", "ui-control");
  text.type = "search";
  text.placeholder = "Part number, name or operation";
  const search = node(
    "label",
    view === "inbox"
      ? "Search inbox"
      : view === "questions"
        ? "Search questions"
        : "Search changes",
  );
  search.append(text);
  const filters = node("div", "", "change-task-filters");

  const results = node("div", "", "change-task-links");
  const shortcuts = changeShortcuts(view, data, reviews);
  const heading = titleBar(button("Refresh", () => location.reload()));
  const info = node("p", "", "muted");
  let sent = new URLSearchParams(location.search).get("sent") === "1";
  headingPerson(heading, person);
  filters.append(
    inboxType(view, person, () => sent),
    search,
  );
  const directions = node("div", "", "work-direction");
  directions.setAttribute("role", "group");
  directions.setAttribute("aria-label", titles[view]);
  const inbox = button("For me", () => choose(false));
  const outgoing = button("Sent", () => choose(true));
  directions.append(inbox, outgoing);
  main.replaceChildren(heading, shortcuts.nav, filters, info, directions);
  if (feedback) {
    const note = node("p", feedback, "tasks-feedback");
    note.setAttribute("role", "status");
    main.append(note);
    person.addEventListener("change", () => note.remove(), { once: true });
    directions.addEventListener("click", () => note.remove(), { once: true });
  }
  main.append(results);
  const render = () => {
    const id = person.value;
    inbox.setAttribute("aria-pressed", String(!sent));
    outgoing.setAttribute("aria-pressed", String(sent));
    shortcuts.render(id);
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
    results.replaceChildren();
    const combined = view === "inbox";
    for (const type of combined ? ["questions", "changes"] : [view]) {
      const source = sent
        ? sentRows(data.scopes, id, type)
        : (type === "questions" ? questionRows : changeRows)(data.scopes, id);
      const rows = source.filter(
        (r) =>
          !term ||
          [rowHeading(r), r.prompt, r.record.what]
            .join(" ")
            .toLocaleLowerCase()
            .includes(term),
      );

      for (const [status, label] of Object.entries(
        (sent ? sentLabels : labels)[type],
      )) {
        const visible = rows.filter((row) => row.status === status);
        if (!visible.length && (combined || sent || status !== "open"))
          continue;
        const section = renderSection(
          combined ? titles[type] + " · " + label : label,
          visible,
          id,
          status,
        );
        if (!visible.length)
          section.append(
            node(
              "p",
              term
                ? "No matches."
                : type === "questions"
                  ? "No open questions."
                  : "No changes need your attention.",
              "muted",
            ),
          );
        results.append(section);
      }
      if (!combined && sent && !rows.length)
        results.append(
          node(
            "p",
            term
              ? "No matches."
              : "No " + titles[type].toLowerCase() + " sent.",
            "tasks-empty",
          ),
        );
      if (type === "changes" && !sent && !term) newNotices(rows, id, true);
    }
    if (combined && !sent) {
      if (reviews) reviews.render(results, id, term);
      else
        results.append(
          link(
            "Could not load reviews. Open Revision Reviews to retry.",
            path("reviews", id),
          ),
        );
    }
    if (!results.childElementCount)
      results.append(
        node(
          "p",
          term
            ? "No matches."
            : sent
              ? "Nothing sent."
              : "Your inbox is empty.",
          "tasks-empty",
        ),
      );
  };
  function choose(outbound) {
    sent = outbound;
    history.replaceState(
      null,
      "",
      path(view, person.value, sent ? { sent: "1" } : {}),
    );
    text.value = "";
    render();
  }
  person.onchange = () => choose(sent);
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
    const [data, reviews] = await Promise.all([changeQueue(), loadReviews()]);
    const params = new URLSearchParams(location.search);
    const person = params.get("person") || data.personId;
    if (person && !data.people.some((p) => !p.archived && p.id === person))
      return unavailable(main, view);
    if (view === "questions" && params.has("question"))
      return await showQuestion(
        main,
        data,
        person,
        params.get("question"),
        reviews,
      );
    showList(main, data, view, person, feedback, reviews);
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
