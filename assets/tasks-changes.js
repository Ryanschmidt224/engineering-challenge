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
  workPath as path,
  workTitles as titles,
} from "./work-tabs.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { node, actions } from "./workshop-ui.js";

const { button } = window.BSUI;
const labels = {
  inbox: {
    hold: "Work in production",
    open: "Action needed",
    waiting: "Waiting",
    declined: "Request declined",
    notices: "Notifications",
    answered: "Answered",
  },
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
const kinds = {
  reviews: "Revision review",
  questions: "Question",
  changes: "Change request",
};
function link(name, href, style = "ui-button") {
  const el = node("a", name, style);
  el.href = href;
  return el;
}
export function destination(row, person, combined = false) {
  return row.question
    ? path("questions", person, {
        change: row.record.id,
        question: row.question.id,
        partId: row.scope.partId,
        ...(combined && { from: "inbox" }),
      })
    : changeHref(row.scope.partId, {
        change: row.record.id,
        person,
        ...(row.opId && { opId: row.opId }),
      });
}
function countLink(el, count) {
  el.lastElementChild?.remove();
  if (!count) {
    el.removeAttribute("aria-description");
    return;
  }
  const amount = node("span", " · " + count);
  amount.setAttribute("aria-hidden", "true");
  el.append(amount);
  el.setAttribute(
    "aria-description",
    count + " open or new · Questions, changes and reviews",
  );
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

// Changes and reviews are independent reads. A failure of either source
// must not hide the other queue or clear any read markers.
async function loadInbox() {
  function recover(error) {
    if ([401, 403].includes(error.status)) throw error;
    return null;
  }
  const [changes, reviews] = await Promise.all([
    changeQueue().catch(recover),
    import("./tasks-reviews.js")
      .then((module) => module.loadInboxReviews())
      .catch(recover),
  ]);
  const directory = changes || reviews;
  if (!directory) throw Error("Could not load inbox.");
  return {
    changes,
    reviews,
    people: directory.people,
    personId: directory.personId,
    fixedPersonId: directory.fixedPersonId,
  };
}

const individual = (id) => id && id !== "all" && id !== "unassigned";

export function changeShortcuts(view, data) {
  const { nav, links, setPerson } = workTabs(view);
  let generation = 0;
  function render(id) {
    const person = individual(id) ? id : data?.personId;
    setPerson(id, person);
    const scopes = data?.changes?.scopes || [];
    const questions = person ? questionRows(scopes, person) : [];
    const changes = person ? changeRows(scopes, person) : [];
    const reviews = person ? data?.reviews?.forPerson(person) || [] : [];
    const count =
      [...questions, ...changes, ...reviews].filter(
        (row) => row.status === "open" || row.status === "hold",
      ).length + (person ? newNotices(changes, person).length : 0);
    countLink(links.inbox, count);
    return { questions, changes, reviews };
  }
  async function refresh(getPerson) {
    const stamp = ++generation;
    const next = await loadInbox().catch(() => null);
    if (stamp !== generation) return;
    data = next;
    render(getPerson());
    return data?.changes;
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
function thread(row, person, combined) {
  return {
    status: row.status,
    heading: rowHeading(row),
    prompt: row.prompt,
    search: row.record.what,
    href: destination(row, person, combined),
    detail: row.status === "declined" ? row.record.reason : "",
  };
}

// Keep one list of actions for a person. Sent uses the original thread
// instead of each recipient's actions. Reviews have no outgoing thread.
function inboxEntries(data, personal, view, id, sent) {
  if (view === "reviews")
    return individual(id)
      ? personal.reviews
      : data.reviews?.forPerson(id) || [];
  if (!id) return [];
  const combined = view === "inbox";
  const rows = [];
  for (const kind of combined ? Object.keys(kinds) : [view]) {
    if (kind === "reviews" && sent) continue;
    const source = sent
      ? sentRows(data.changes?.scopes || [], id, kind)
      : personal[kind];
    for (const item of source) {
      if (kind === "reviews" && !item.href) continue;
      const entry = kind === "reviews" ? item : thread(item, id, combined);
      rows.push(
        combined && entry.status !== "hold"
          ? { ...entry, heading: kinds[kind] + " · " + entry.heading }
          : entry,
      );
    }
  }
  return rows;
}

function renderSection(label, rows, status) {
  const section = node("section", "", "change-task-section");
  if (status === "declined") section.classList.add("change-task-declined");
  if (status === "hold") section.classList.add("review-holds");
  section.append(node("h2", label + " · " + rows.length));
  for (const row of rows) {
    const entry = link("", row.href, "change-task-row");
    entry.append(
      node("span", row.heading, "muted"),
      node("strong", row.prompt),
    );
    if (row.detail)
      entry.append(
        node("span", row.detail, status === "hold" ? "review-alert" : ""),
      );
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
      (kinds[view] || "Inbox").toLowerCase() +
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
  const shortcuts = changeShortcuts("questions", data);
  const row = shortcuts
    .render(person)
    .questions.find(
      ({ record, question, scope }) =>
        question.id === id &&
        (!params.has("change") || record.id === params.get("change")) &&
        (!params.has("partId") || scope.partId === params.get("partId")),
    );
  if (!row) return unavailable(main, "questions");
  const { inquiryView } = await import("./change-inquiry.js");
  const view = params.get("from") === "inbox" ? "inbox" : "questions";
  const back = link(
    "Back to " + titles[view].toLowerCase(),
    path(view, person),
  );
  const header = titleBar(back);
  document.title =
    "Question for you · " + workHeading() + " — Building Schmidt";
  const { scope, record } = row;
  const canAnswer = !data.fixedPersonId || data.fixedPersonId === person;
  const onSave = async (body) => {
    await saveChange(scope, {
      ...body,
      participantId: person,
      changeId: record.id,
    });
    // Commit first. A fresh read failure cannot turn a recorded answer
    // into a second submission from a still-enabled form.
    history.replaceState(null, "", back.href);
    await showChangeTasks(main, view, "Reply saved.");
  };
  const panel = inquiryView(scope, record, {
    participantId: person,
    questionId: id,
    onSave: canAnswer ? onSave : null,
    full: false,
  });
  main.replaceChildren(
    header,
    shortcuts.nav,
    node(
      "p",
      (canAnswer ? "Recording for " : "Viewing questions for ") +
        personName(data, person),
      "muted",
    ),
    panel,
  );
}

function showList(main, data, view, personId, feedback, filters) {
  const params = new URLSearchParams(location.search);
  const shortcuts = changeShortcuts(view, data);
  const heading = titleBar(button("Refresh", () => location.reload()));
  const person = node("select", "", "ui-control");
  headingPerson(heading, person);
  const field = node("div", "", "change-task-filters");
  const type = node("select", "", "ui-control");
  type.setAttribute("aria-label", "Inbox type");
  for (const key of ["inbox", "questions", "changes", "reviews"])
    type.add(new Option(key === "inbox" ? "All types" : titles[key], key));
  type.value = view;
  const text = node("input", "", "ui-control");
  text.type = "search";
  text.placeholder = "Part, operation or order";
  text.value = filters.search || "";
  const caption = node("span");
  const search = node("label");
  search.append(caption, text);
  const info = node("p", "", "muted");
  const note = node("p", feedback, "tasks-feedback");
  note.setAttribute("role", "status");
  note.tabIndex = -1;
  const error = node("p", "", "tasks-error");
  error.setAttribute("role", "alert");
  const results = node("div", "", "change-task-links");
  const directions = node("div", "", "work-direction");
  directions.setAttribute("role", "group");
  let sent = params.get("sent") === "1";
  for (const key of ["view", "person", "sent"]) params.delete(key);
  const inbox = button("For me", () => choose(false));
  const outgoing = button("Sent", () => choose(true));
  directions.append(inbox, outgoing);
  const reviews = data.reviews?.controls(
    params,
    update,
    (message, department) =>
      showChangeTasks(main, "reviews", message, {
        search: text.value,
        department,
      }),
    filters.department,
  );
  field.append(type);
  if (reviews) field.append(reviews.field);
  field.append(search);
  main.replaceChildren(
    heading,
    shortcuts.nav,
    field,
    info,
    directions,
    note,
    error,
  );
  if (reviews) main.append(reviews.scope, reviews.tabs);
  main.append(results);
  let personal, entries;
  function select(id) {
    view = type.value;
    const reviewing = view === "reviews";
    person.replaceChildren();
    if (reviewing) {
      person.add(new Option("All people", "all"));
      person.add(new Option("Unassigned", "unassigned"));
      id ||= "all";
      sent = false;
    } else {
      if (!individual(id)) id = data.personId;
      if (!id) person.add(new Option("Choose a person", ""));
      reviews?.clear();
      params.delete("status");
    }
    for (const entry of data.people)
      if (!entry.archived) person.add(new Option(entry.name, entry.id));
    person.value = id || "";
    document.title =
      titles[view] + " · " + workHeading() + " — Building Schmidt";
    directions.hidden = reviewing;
    directions.setAttribute("aria-label", titles[view]);
    caption.textContent = "Search " + view;
    field.classList.toggle("review-filters", reviewing);
    if (reviews)
      for (const element of [reviews.field, reviews.scope, reviews.tabs])
        element.hidden = !reviewing;
    personal = shortcuts.render(person.value);
    choose(sent);
  }
  function render() {
    const id = person.value;
    const combined = view === "inbox";
    const reviewing = view === "reviews";
    inbox.setAttribute("aria-pressed", String(!sent));
    outgoing.setAttribute("aria-pressed", String(sent));
    const selected = data.people.find((p) => p.id === id);
    info.textContent = id
      ? (selected?.departments || []).join(" · ")
      : "Select the person whose work you want to review.";
    info.hidden = !info.textContent;
    const term = text.value.trim().toLocaleLowerCase();
    const visible = entries.filter(
      (r) =>
        !term ||
        [r.heading, r.prompt, r.detail, r.search]
          .join(" ")
          .toLocaleLowerCase()
          .includes(term),
    );
    results.replaceChildren();
    error.textContent = "";
    if (!data.changes && !reviewing)
      error.textContent =
        "Could not load questions and changes. Refresh to retry.";
    if (!data.reviews && (reviewing || (combined && !sent)))
      error.textContent = "Could not load reviews. Refresh to retry.";
    if (reviewing) reviews?.show(results, visible, term, renderSection);
    else if (id) {
      for (const [status, label] of Object.entries(
        (sent ? sentLabels : labels)[view],
      )) {
        const group = visible.filter((row) => row.status === status);
        if (group.length) results.append(renderSection(label, group, status));
      }
      if (
        (!data.fixedPersonId || data.fixedPersonId === id) &&
        !sent &&
        !term &&
        data.changes &&
        (combined || view === "changes")
      )
        newNotices(personal.changes, id, true);
      if (!results.childElementCount && !error.textContent)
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
    }
    const url = path(view, id, {
      ...Object.fromEntries(params),
      ...(sent && { sent: "1" }),
    });
    if (location.pathname + location.search !== url)
      history.replaceState(null, "", url);
  }
  function choose(outbound) {
    if (entries) note.textContent = "";
    sent = outbound;
    entries = inboxEntries(data, personal, view, person.value, sent);
    render();
  }
  function update() {
    note.textContent = "";
    render();
  }
  type.onchange = person.onchange = () => select(person.value);
  text.oninput = update;
  select(personId);
  if (feedback) note.focus();
}

export async function showChangeTasks(main, view, feedback = "", filters = {}) {
  if (!main.classList.contains("tasks-changes")) {
    main.classList.add("tasks-changes");
    window.addEventListener("pagehide", (event) => {
      if (event.persisted) main.hidden = true;
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) location.reload();
    });
  }
  // A successful decision should never become resubmittable if its refresh fails.
  if (feedback) main.replaceChildren();
  const end = beginActivity(
    main,
    "Loading " + titles[view].toLowerCase() + "…",
  );
  try {
    const data = await loadInbox();
    const params = new URLSearchParams(location.search);
    const scoped =
      view === "reviews" &&
      ["partId", "opId", "releaseId"].some((key) => params.has(key));
    const person = params.get("person") || (scoped ? "all" : data.personId);
    if (
      person &&
      !(view === "reviews" && !individual(person)) &&
      !data.people.some((p) => !p.archived && p.id === person)
    )
      return unavailable(main, view);
    if (view === "questions" && params.has("question")) {
      if (!data.changes) throw Error("Could not load questions.");
      return await showQuestion(main, data, person, params.get("question"));
    }
    showList(main, data, view, person, feedback, filters);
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
