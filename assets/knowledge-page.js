import { initLessons } from "./lessons-learned.js";
import { initSiteHeader } from "./site-header.js";
import { initInformationCalculators } from "./calculators.js";
initSiteHeader();
initLessons(document.getElementById("lessons-learned"));
initInformationCalculators(document.getElementById("calculators"));
