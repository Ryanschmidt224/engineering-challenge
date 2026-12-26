// Opening a quote always takes a new snapshot. Stock changes from another
// tab must never become part of the saved manufacturing instructions.
import { openQuote } from "./quote-view.js";
import { node } from "./workshop-ui.js";
import { smallButton } from "./ui.js";
import { readControl } from "./part-page-mode.js";
export function quoteControl(parameters, label = "Quote lead time") {
  const root = node("div", "", "lead-quote"),
    body = node("div", "", "quote-body");
  body.hidden = true;
  const toggle = readControl(
    smallButton(label, async () => {
      body.hidden = !body.hidden;
      toggle.setAttribute("aria-expanded", String(!body.hidden));
      body.replaceChildren();
      if (body.hidden) return;
      const frame = node("div", "Checking saved work and stock…");
      body.append(frame);
      try {
        await openQuote(frame, parameters);
      } catch (error) {
        frame.textContent = error.message;
        frame.setAttribute("role", "alert");
      }
    }),
  );
  toggle.setAttribute("aria-expanded", "false");
  root.append(toggle, body);
  return root;
}
