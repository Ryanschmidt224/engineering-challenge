import {
  featureVisibility,
  previousFeatureVisibility,
} from "./feature-visibility.js";
import { loadPersonalLists } from "./personal-lists.js";
import { renderPartsTabs } from "./parts-tabs.js";

// These pages own their content and do not need a second read of the
// entire parts library just to let the user switch back to a list.
export function mountPageTabs(container, active, heading, picker) {
  container.classList.add("parts-page-nav");
  const options = {
    active,
    picker,
    heading,
    inventory: featureVisibility(previousFeatureVisibility() ?? {}).inventory,
  };
  const paint = () => renderPartsTabs(container, options);
  paint();
  window.addEventListener("feature-visibility-changed", ({ detail }) => {
    if (detail.inventory === options.inventory) return;
    options.inventory = detail.inventory;
    paint();
  });
  // A missing profile must not block access to either workspace.
  void loadPersonalLists().then(
    (personal) => {
      options.personal = personal;
      paint();
    },
    () => {},
  );
  return (count) => {
    if (options.developmentCount === count) return;
    options.developmentCount = count;
    paint();
  };
}
