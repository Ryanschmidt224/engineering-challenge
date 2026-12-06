import { initLessons } from "./lessons-learned.js";
import { initSiteHeader } from "./site-header.js";

function openLegacyCalculatorLink() {
  if (location.hash !== "#calculators") return false;
  location.replace("calculators.html");
  return true;
}

if (!openLegacyCalculatorLink()) {
  initSiteHeader();
  initLessons(document.getElementById("lessons-learned"));
  window.addEventListener("hashchange", openLegacyCalculatorLink);
}
