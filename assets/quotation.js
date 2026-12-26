import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { block, note } from "./sales-ui.js";
import { customerPaper, printDocument } from "./sales-document.js";
import { responses } from "./sales-response.js";

// The fragment never goes into a request URL. Remove it from the address
// bar before loading any quote, and never use a visitor's owner cookies.
const key = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
const root = document.querySelector("main");
async function request(response) {
  if (!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(key))
    throw Error("Reopen the full link from your invitation.");
  const r = await fetch("/api/quotation", {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    method: response ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: response && JSON.stringify(response),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Unable to open this quote.");
  return data;
}
async function load(saved = false) {
  root.replaceChildren(
    node("h1", saved ? "Response recorded" : "Review your quote"),
  );
  if (saved)
    root.append(
      note(
        "Thank you. The shop will confirm availability and delivery dates before placing the order.",
      ),
    );
  try {
    const q = await request();
    const paper = customerPaper(q);
    const actions = block("sale-actions", printDocument(paper));
    root.append(actions, paper);
    if (q.lines.some((l) => l.approval === "pending")) {
      const form = responses(
        q,
        async (reply) => {
          await request(reply);
          await load(true);
          window.scrollTo(0, 0);
        },
        true,
      );
      actions.prepend(
        button("Choose lines", () => form.scrollIntoView({ block: "start" }), {
          variant: "primary",
        }),
      );
      root.append(form);
    } else
      root.append(
        note(
          "All lines have a response. Contact the shop if you need a change.",
        ),
      );
    root.append(
      note(
        "Keep this link private. To return later, reopen your original invitation.",
      ),
    );
  } catch (e) {
    root.append(note(e.message, true));
  }
}
void load();
