import { initLessons } from "./lessons-learned.js?v=workshop-values-20261128";
import { initSiteHeader } from "./site-header.js?v=workshop-values-20261128";
import { initInformationCalculators } from "./calculators.js?v=workshop-values-20261128";
initSiteHeader();
initLessons(document.getElementById("lessons-learned"));
initInformationCalculators(document.getElementById("calculators"));
