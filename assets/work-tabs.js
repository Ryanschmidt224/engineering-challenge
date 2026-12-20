import { node } from "./workshop-ui.js";

export const workTitles = {
  tasks: "Tasks",
  responsibilities: "Responsibilities",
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

// Each tab has its own address. Switching keeps the selected person but
// leaves a part, project, department or individual question in its own view.
export function workTabs(view) {
  const nav = node("nav", "", "ui-section-nav work-tabs");
  nav.setAttribute("aria-label", "My Work");
  nav.dataset.sectionNav = "tasks";
  const links = {};
  for (const [key, name] of Object.entries(workTitles)) {
    const link = node("a", name);
    links[key] = link;
    link.dataset.section = key;
    link.href = workPath(key);
    if (key === view) link.setAttribute("aria-current", "page");
    nav.append(link);
  }
  function setPerson(selected, active) {
    links.tasks.href = workPath("tasks", selected);
    links.responsibilities.href = workPath("responsibilities", selected);
    links.questions.href = workPath("questions", active);
    links.changes.href = workPath("changes", active);
    links.reviews.href = workPath("reviews", selected || active);
  }
  document.title = workTitles[view] + " · My Work — Building Schmidt";
  return { nav, links, setPerson };
}
