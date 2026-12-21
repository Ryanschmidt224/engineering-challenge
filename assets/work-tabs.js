import { featureVisibility } from "./feature-visibility.js";
import { node } from "./workshop-ui.js";

export const workTitles = {
  tasks: "Manufacturing",
  admin: "Tasks",
  responsibilities: "Responsibilities",
  inbox: "Inbox",
  questions: "Questions",
  changes: "Change requests",
  reviews: "Revision Reviews",
};

export function workPath(view, person, rest = {}) {
  const params = new URLSearchParams({
    ...(view !== "tasks" && { view }),
    ...(person && { person }),
    ...rest,
  });
  return "/tasks.html" + (params.size ? "?" + params : "");
}

// The two paths share one person. Scope and filters belong to the selected
// page. Keep direct question and review URLs accessible inside Inbox.
export function workTabs(view, admin = true) {
  const nav = node("div", "", "work-tabs");
  const paths = node("nav", "", "ui-section-nav");
  paths.setAttribute("aria-label", "My Work");
  paths.dataset.sectionNav = "tasks";
  const links = {};
  function add(container, key, title, current) {
    const link = node("a", title);
    links[key] = link;
    link.dataset.section = key;
    link.href = workPath(key);
    if (current) link.setAttribute("aria-current", "page");
    container.append(link);
  }
  const engineering = view !== "tasks";
  add(paths, "tasks", workTitles.tasks, !engineering);
  add(paths, "engineering", "Engineering", engineering);
  links.tasks.hidden = !featureVisibility().production;
  nav.append(paths);
  if (admin && engineering && featureVisibility().team) {
    const tabs = node("nav", "", "work-direction");
    tabs.setAttribute("aria-label", "Engineering");
    const tab = ["admin", "responsibilities"].includes(view) ? view : "inbox";
    for (const key of ["admin", "responsibilities", "inbox"])
      add(tabs, key, workTitles[key], key === tab);
    nav.append(tabs);
  }
  function setPerson(selected, active) {
    links.tasks.href = workPath(
      "tasks",
      selected,
      engineering ? { view: "tasks" } : {},
    );
    links.engineering.href = workPath("admin", selected);
    if (!links.inbox) return;
    links.admin.href = workPath("admin", selected);
    links.responsibilities.href = workPath("responsibilities", selected);
    links.inbox.href = workPath("inbox", active);
  }
  setPerson();
  document.title = workTitles[view] + " · My Work — Building Schmidt";
  return { nav, links, setPerson };
}

export function headingPerson(heading, person) {
  person.classList.add("work-person");
  person.setAttribute("aria-label", "Person");
  heading.querySelector("h1").after(person);
}

export function inboxType(view, person, sent) {
  const type = node("select", "", "ui-control");
  type.setAttribute("aria-label", "Inbox type");
  for (const key of ["inbox", "questions", "changes", "reviews"])
    type.add(new Option(key === "inbox" ? "All types" : workTitles[key], key));
  type.value = view;
  type.onchange = () =>
    location.assign(
      workPath(
        type.value,
        ["all", "unassigned"].includes(person.value) ? null : person.value,
        sent?.() && type.value !== "reviews" ? { sent: "1" } : {},
      ),
    );
  return type;
}
