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

// Keep deep links stable. The three Engineering views answer different
// questions even when the same person owns the part and the current task.
const engineeringHelp = {
  admin: "Work that needs action",
  responsibilities: "Parts, assemblies and operations you own",
  inbox: "Questions, change requests and revision reviews",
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

// The owner can switch between job and engineering views.
// Invited members only get the views authorized by the tasks endpoint.
export function orderViews({ inventory }) {
  return [
    ...(inventory ? [["plan", "Coming soon"]] : []),
    ["open", "◷ In progress"],
    ["done", "Completed"],
  ];
}

export function orderPath(view, person, partId) {
  const params = new URLSearchParams();
  if (
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).get("line") === "assemble"
  )
    params.set("line", "assemble");
  if (view !== "open") params.set("shop", view);
  if (person) params.set("person", person);
  if (partId && ["open", "done"].includes(view)) params.set("partId", partId);
  return (
    "/inventory.html" + (params.size ? "?" + params : "") + "#manufacturing"
  );
}

export function taskViews(ownerQueue = false) {
  return [
    ...(!ownerQueue && featureVisibility().production
      ? [["tasks", workTitles.tasks]]
      : []),
    ["engineering", "Engineering"],
  ];
}

// The two paths share one person. Scope and filters belong to the selected
// page. Keep direct question and review URLs accessible inside Inbox.
export function workTabs(view, admin = true) {
  const nav = node("div", "", "work-tabs");
  const paths = node("nav", "", "ui-section-nav ui-view-tabs");
  paths.setAttribute("aria-label", workHeading());
  paths.dataset.sectionNav = "tasks";
  const links = {};
  function add(container, key, title, current) {
    const link = node("a", title);
    links[key] = link;
    link.dataset.section = key;
    if (engineeringHelp[key]) {
      link.title = engineeringHelp[key];
      link.setAttribute("aria-description", engineeringHelp[key]);
    }
    link.href = workPath(key);
    if (current) link.setAttribute("aria-current", "page");
    container.append(link);
  }
  const engineering = view !== "tasks";
  const orders =
    admin && featureVisibility().production
      ? orderViews(featureVisibility())
      : [];
  for (const [key, title] of orders)
    add(paths, key, title, key === "open" && !engineering);
  for (const [key, title] of taskViews(orders.length > 0))
    add(paths, key, title, (key === "engineering") === engineering);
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
    if (links.tasks)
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
