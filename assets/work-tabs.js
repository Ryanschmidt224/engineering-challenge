import { featureVisibility } from "./feature-visibility.js";
import { node } from "./workshop-ui.js";

export const workTitles = {
  tasks: "Operations",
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

export const workHeading = () =>
  featureVisibility().production ? "Work Orders" : "My Work";

// The owner can switch between job, operation and engineering views.
// Invited members only get the views authorized by the tasks endpoint.
export function orderViews({ inventory }) {
  return [
    ...(inventory ? [["plan", "To Make"]] : []),
    ["open", "Open"],
    ["done", "Completed"],
    ["setup", "Setup"],
  ];
}

export function orderPath(view, person, partId) {
  const params = new URLSearchParams();
  if (view !== "open") params.set("shop", view);
  if (person) params.set("person", person);
  if (partId && ["open", "done"].includes(view)) params.set("partId", partId);
  return (
    "/inventory.html" + (params.size ? "?" + params : "") + "#manufacturing"
  );
}

export function taskViews() {
  return [
    ["tasks", workTitles.tasks],
    ["engineering", "Engineering"],
  ];
}

// The two paths share one person. Scope and filters belong to the selected
// page. Keep direct question and review URLs accessible inside Inbox.
export function workTabs(view, admin = true) {
  const nav = node("div", "", "work-tabs");
  const paths = node("nav", "", "ui-section-nav");
  paths.setAttribute("aria-label", workHeading());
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
  const orders =
    admin && featureVisibility().production
      ? orderViews(featureVisibility())
      : [];
  for (const [key, title] of orders) add(paths, key, title, false);
  for (const [key, title] of taskViews())
    add(paths, key, title, (key === "engineering") === engineering);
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
    for (const [key] of orders) links[key].href = orderPath(key, selected);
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
  document.title =
    workTitles[view] + " · " + workHeading() + " — Building Schmidt";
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
