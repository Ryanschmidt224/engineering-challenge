import { initLessons } from "./lessons-learned.js";
import { initKnowledgeDirectory } from "./knowledge-directory.js";
import { initSiteHeader } from "./site-header.js";

function openLegacyCalculatorLink() {
  if (location.hash !== "#calculators") return false;
  location.replace("calculators.html");
  return true;
}

if (!openLegacyCalculatorLink()) {
  initSiteHeader();
  const root = document.getElementById("lessons-learned");
  const url = new URL(location.href);
  // Existing bookmarks sometimes point directly at an archived lesson.
  if (
    url.searchParams.get("view") === "lessons" ||
    url.searchParams.has("bit")
  ) {
    document.title = "Lessons learned — Building Schmidt";
    const newLesson =
      url.searchParams.get("new") === "1" && !url.searchParams.has("bit");
    if (newLesson) {
      url.searchParams.delete("new");
      history.replaceState(null, "", url);
    }
    initLessons(root, { newLesson });
  } else {
    root.setAttribute("role", "main");
    initKnowledgeDirectory(root);
  }
  window.addEventListener("hashchange", openLegacyCalculatorLink);
}
