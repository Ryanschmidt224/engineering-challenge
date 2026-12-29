import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import {
  quoteLines,
  lineName,
  qty,
  block,
  note,
  dateLabel,
  field,
  dollars,
  totalOf,
} from "./sales-ui.js";

// The shop can also record an emailed PO. Use the same decisions for both
// entry points so a paper reply cannot split a conditional price group.
export function responses(q, submit, external = false) {
  const lines = quoteLines(q);
  const single = !external && lines.length === 1;
  const choices = [];
  const host = block(
    "sale-panel",
    node("h3", external ? "Your response" : "Record customer approval"),
  );
  const total = block("sale-line");
  total.setAttribute("aria-live", "polite");
  const error = node("p", "", "sale-alert");
  error.hidden = true;
  error.setAttribute("role", "alert");
  const picked = (value) =>
    choices.filter((c) => c.input.value === value).map((c) => c.item);
  function update() {
    const accepted = picked("accepted"),
      declined = picked("declined");
    total.replaceChildren(
      node(
        "strong",
        "Approving " + accepted.length + " · " + dollars(totalOf(accepted)),
      ),
      note(
        declined.length +
          " declined · " +
          picked("pending").length +
          " pending",
      ),
    );
    error.hidden = true;
  }
  const selectAll = (value) => {
    for (const c of choices) c.input.value = value;
    update();
  };
  if (!single) {
    host.append(
      note(
        "Approve any lines now. Leave undecided lines pending until " +
          dateLabel(q.valid) +
          ". Submitted choices are final for this revision.",
      ),
    );
    if (lines.some((l) => l.group))
      host.append(
        note(
          "Changing a grouped line selects the same response for its whole group.",
        ),
      );
    host.append(
      block(
        "sale-actions",
        button("Approve all pending", () => selectAll("accepted")),
        button("Clear selections", () => selectAll("pending")),
      ),
    );
    for (const l of lines) {
      if (l.approval !== "pending") continue;
      const input = node("select", "", "ui-control");
      input.setAttribute("aria-label", "Line " + l.lineNo + " decision");
      for (const [value, label] of [
        ["pending", "Pending"],
        ["accepted", "Approve"],
        ["declined", "Decline"],
      ])
        input.add(new Option(label, value));
      const key = l.group?.normalize("NFKC").trim().toLowerCase();
      choices.push({ input, item: l, key });
      input.onchange = () => {
        if (key)
          for (const c of choices)
            if (c.key === key) c.input.value = input.value;
        update();
      };
      const title = "Line " + l.lineNo + " · " + lineName(l);
      host.append(
        block(
          "sale-decision",
          block(
            "sale-name",
            node("strong", title),
            note(
              [
                qty(l.quantity) + " " + l.unit,
                dollars(l.totalCents),
                "Ready " + dateLabel(l.ready),
                l.group && "Group " + l.group,
                l.requiresLine &&
                  "Requires approval of equipment line " + l.requiresLine,
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          ),
          input,
        ),
      );
    }
    host.append(total);
    update();
  } else
    host.append(
      note(
        "Record approval of this exact revision, then check availability and dates.",
      ),
    );
  const form = node("form", "", "sale-actions");
  const name =
    external &&
    field(form, "Your name", "", {
      required: true,
      maxLength: 80,
      autoComplete: "name",
    });
  const reference = field(
    form,
    external ? "PO or reference" : "Customer PO or reference",
    "",
    { maxLength: 80, required: true },
  );
  const save = button(
    external ? "Submit response" : single ? "Mark accepted" : "Record response",
    null,
    { variant: "primary" },
  );
  save.type = "submit";
  form.append(save);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    error.hidden = true;
    const acceptLines = single ? [1] : picked("accepted").map((l) => l.lineNo);
    const declineLines = picked("declined").map((l) => l.lineNo);
    try {
      for (const row of lines) {
        if (
          row.requiresLine &&
          acceptLines.includes(row.lineNo) &&
          !acceptLines.includes(row.requiresLine) &&
          !lines.some(
            (l) => l.lineNo === row.requiresLine && l.approval === "accepted",
          )
        )
          throw Error(
            "Approve equipment line " +
              row.requiresLine +
              " before or with its service.",
          );
      }
      if (!acceptLines.length && !declineLines.length)
        throw Error("Choose at least one line to approve or decline.");
      if (!reference.value.trim() || (external && !name.value.trim()))
        throw Error("Complete the required fields.");
      save.disabled = host.inert = true;
      await submit({
        reference: reference.value.trim(),
        acceptLines,
        declineLines,
        ...(external && { name: name.value.trim() }),
      });
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      save.disabled = host.inert = false;
    }
  };
  host.append(form, error);
  return host;
}
