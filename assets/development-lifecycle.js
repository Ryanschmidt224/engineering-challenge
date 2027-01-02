import { node } from "./workshop-ui.js";
import { action, read, save } from "./prototype-queue.js";

const text = (s, cls = "") => node("p", s, cls);
const day = (n) => {
  const date = new Date();
  date.setDate(date.getDate() + n);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
};
const date = (s) => new Date(s).toLocaleString();
const options = {
  request: "Request approval",
  require: "Require approval",
  none: "No approval",
};
const preferences = new WeakMap();
function input(host, title, type = "text", max = 100) {
  const label = node("label", title),
    el = node(type === "textarea" ? "textarea" : "input", "", "ui-control");
  if (type !== "textarea") el.type = type;
  el.maxLength = max;
  label.append(el);
  host.append(label);
  return el;
}
function button(title, run, style = "primary") {
  const b = action(title, run);
  b.classList.add("ui-button--" + style);
  return b;
}
function detail(host, label) {
  const box = node("details");
  box.append(node("summary", label));
  host.append(box);
  return box;
}
function dialog(title) {
  const d = node("dialog", "", "dev-dialog life-dialog"),
    body = node("section"),
    footer = node("footer", "", "dev-row"),
    error = node("div");
  d.setAttribute("aria-label", title);
  error.setAttribute("role", "alert");
  const top = node("div", "", "dev-row");
  const close = action("×", () => d.close());
  close.setAttribute("aria-label", "Close dialog");
  top.append(node("h2", title), close);
  d.append(top, body, error, footer);
  document.body.append(d);
  d.onclose = () => d.remove();
  d.showModal();
  async function run(work) {
    if (d.inert) return;
    d.inert = true;
    d.oncancel = (e) => e.preventDefault();
    try {
      await work();
      d.close();
    } catch (e) {
      error.textContent = e.message;
      error.scrollIntoView({ block: "nearest" });
    } finally {
      d.inert = false;
      d.oncancel = null;
    }
  }
  return { d, body, footer, error, run };
}
function listParts(parent, numbers) {
  const box = detail(parent, "View part numbers (" + numbers.length + ")");
  for (const p of numbers) box.append(text(p.number + " · " + p.name));
}
function confirm(host, footer, label, verb, fn, danger) {
  const box = node("label", "", "life-check"),
    check = node("input");
  check.type = "checkbox";
  box.append(check, label);
  host.append(box);
  const done = button(
    verb,
    () => {
      if (check.checked) fn();
    },
    danger ? "danger" : "primary",
  );
  done.disabled = true;
  check.onchange = () => (done.disabled = !check.checked);
  footer.append(done);
}

export async function decision(data, w, draw, mode) {
  const remove = mode === "delete",
    verb = remove ? "Delete" : "Archive",
    r = w.decision;
  const { d, body, footer, error, run } = dialog(verb + " “" + w.name + "”?");
  const close = action(r ? "Close" : "Cancel", () => d.close());
  footer.append(close);
  const submit = (cmd) =>
    run(async () => {
      const next = await save(data, w, cmd),
        current = next.spaces.find((s) => s.id === w.id);
      d.close();
      draw(next, current?.id);
      if (current?.decision) await decision(next, current, draw, mode);
      else if (!current) {
        const done = dialog(w.name + (remove ? " deleted" : " archived"));
        done.body.append(
          text(
            remove
              ? "The development is permanently deleted. Its numbers are retired."
              : "The development and its collection links can be restored.",
          ),
        );
        done.footer.append(
          action("Done", () => done.d.close()),
          button(
            remove ? "Retired part numbers" : "Archived developments",
            () => {
              done.d.close();
              registry(next, draw, remove);
            },
          ),
        );
      }
    });
  body.append(
    text(
      remove
        ? "This is permanent. The development, its revisions and prototype orders cannot be recovered."
        : "You can undo this. Restore brings back the development, its history, prototype orders and original collection links.",
      remove ? "life-warning" : "life-note",
    ),
  );
  let impact;
  if (data.edit) {
    try {
      impact = await save(data, w, { action: "impact" });
    } catch (e) {
      error.textContent = e.message;
      return;
    }
  } else if (r) impact = r;
  else return;
  if (!d.open) return;
  const { links, people, numbers, signature } = impact;
  body.append(
    text(
      verb +
        (w.dev > 1
          ? " all " + w.dev + " development revisions."
          : " this development.") +
        (links.length
          ? " Remove its parts from " +
            links.length +
            " linked collection" +
            (links.length === 1 ? "" : "s") +
            "."
          : " No other collections contain these development parts.") +
        " Released parts and existing library parts stay in place.",
    ),
  );
  if (numbers) {
    body.append(
      text(
        remove
          ? "Retire " +
              numbers.length +
              (numbers.length === 1 ? " part number" : " part numbers") +
              " indefinitely. Reuse requires a separate review."
          : numbers.length === 1
            ? "The part number stays reserved."
            : "All " + numbers.length + " part numbers stay reserved.",
      ),
    );
    listParts(body, numbers);
  }
  if (links.length) {
    const used = detail(body, "Affected collections (" + links.length + ")");
    const items = new Map(
      w.items.map((p) => [p.id, p.details?.part_number || p.name]),
    );
    for (const link of links)
      used.append(
        text(
          link.name +
            " · " +
            link.rows
              .map(
                ([, key]) => items.get(key.split("/")[1]) || key.split("/")[1],
              )
              .join(", "),
        ),
      );
  }
  const stale = r && r.signature !== signature;
  const current = r ||
    preferences.get(w) || { policy: "require", day: day(7), message: "" };
  const rows = node("div"),
    controls = node("div");
  const fields = node("div", "", "life-options");
  const recipient = r?.people.find((p) => p.id === data.person);
  const expired =
    r?.policy === "request" && Date.parse(r.deadline) <= Date.now();
  const status = (p) =>
    p.reply
      ? p.reply.approve
        ? "Approved"
        : "Objected"
      : expired
        ? "Assumed"
        : "Pending";
  const ready =
    r &&
    !stale &&
    r.people.every((p) => ["Approved", "Assumed"].includes(status(p)));
  if (r) {
    body.append(
      node("b", options[r.policy] + " · " + r.by),
      text(
        r.deadline
          ? "Unanswered requests count as approved on " +
              date(r.deadline) +
              ". Objections never expire."
          : "Everyone must explicitly approve. There is no timeout.",
      ),
    );
    if (r.message) body.append(text(r.message, "life-note"));
    if (stale)
      body.append(
        text(
          "Membership changed. Cancel this request and review the new list.",
          "life-warning",
        ),
      );
  } else if (people.length) {
    body.append(node("b", "Approval for Archive and Delete"), fields, controls);
    for (const [key, title] of Object.entries(options)) {
      const label = node("label", "", "life-check"),
        radio = node("input");
      radio.type = "radio";
      radio.name = "policy";
      radio.checked = key === current.policy;
      radio.onchange = () => {
        current.policy = key;
        preferences.set(w, current);
        render();
      };
      label.append(radio, title);
      fields.append(label);
    }
  }
  if (people.length) {
    rows.append(node("b", "Affected people"));
    for (const p of r?.people || people) {
      const row = node("div", "", "dev-row");
      row.append(
        node("b", p.name),
        node(
          "small",
          (r?.links || links)
            .filter((g) => p.groups.includes(g.id))
            .map((g) => g.name)
            .join(", "),
        ),
      );
      if (r)
        row.append(
          node(
            "strong",
            status(p),
            p.reply?.approve === false ? "life-warning" : "dev-tag",
          ),
        );
      rows.append(row);
      if (p.reply?.note) rows.append(text(p.reply.note));
    }
    body.append(rows);
  }
  const end = node("div");
  body.append(end);
  function render() {
    controls.replaceChildren();
    end.replaceChildren();
    footer.replaceChildren(close);
    const base = { signature, mode, request: r?.id };
    const skip = !people.length || current.policy === "none";
    if (r) {
      if (data.edit) {
        const cancel = action("Cancel request", () => {
          const choice = dialog("Cancel this request?");
          choice.body.append(
            text("Discard all replies. No parts or collections will change."),
          );
          choice.footer.append(
            action("Go back", () => choice.d.close()),
            button(
              "Discard request",
              () => {
                choice.d.close();
                submit({ action: "cancelDecision", request: r.id });
              },
              "danger",
            ),
          );
        });
        footer.prepend(cancel);
      }
      if (recipient && !stale) {
        const note = input(end, "Response note (optional)", "textarea", 400);
        note.value = recipient.reply?.note || "";
        const reply = (approve) =>
          submit({
            action: "replyDecision",
            request: r.id,
            approve,
            note: note.value,
          });
        const replyBar = node("div", "", "dev-row");
        replyBar.append(
          action("I still need these", () => reply(false)),
          button("Approve " + mode, () => reply(true)),
        );
        end.append(replyBar);
      }
      if (!ready) {
        end.append(
          text(
            r.people.some((p) => p.reply?.approve === false)
              ? "Blocked by an objection."
              : "Waiting for approvals.",
          ),
        );
        footer.append(
          action("Refresh", () =>
            run(async () => {
              const next = await read();
              d.close();
              draw(next, w.id);
              const space = next.spaces.find((s) => s.id === w.id);
              if (space?.decision)
                await decision(next, space, draw, space.decision.mode);
            }),
          ),
        );
        return;
      }
      end.append(
        text(
          "Approvals complete. Nothing changes until final confirmation.",
          "life-note",
        ),
      );
    } else if (!skip) {
      let when;
      if (current.policy === "request") {
        when = input(controls, "Assume approval on", "date");
        when.min = day(1);
        when.required = true;
        when.value = current.day;
        controls.append(
          text(
            "At local midnight on this date, silence counts as approval. Objections still block the action.",
          ),
        );
      } else
        controls.append(
          text("Everyone listed must approve. There is no timeout."),
        );
      const message = input(
        end,
        "Message to everyone (optional)",
        "textarea",
        400,
      );
      message.value = current.message;
      message.oninput = () => (current.message = message.value);
      const send = button("Send requests", () =>
        submit({
          ...base,
          action: "requestDecision",
          policy: current.policy,
          message: message.value,
          deadline: when
            ? new Date(when.value + "T00:00:00").toISOString()
            : null,
        }),
      );
      if (when) {
        when.oninput = () => {
          current.day = when.value;
          send.disabled = !when.validity.valid;
          preferences.set(w, current);
        };
        when.oninput();
      }
      end.append(
        text(
          "Each person gets one task. No parts are removed until you confirm.",
          "muted",
        ),
      );
      footer.append(send);
      return;
    }
    if (data.edit)
      confirm(
        end,
        footer,
        (!r && people.length ? "I am proceeding without approval. " : "") +
          (remove
            ? "I understand deletion is permanent and the part numbers will be retired."
            : "Remove these parts from everyone’s collections until restored."),
        verb + " development",
        () =>
          submit({
            ...base,
            action: "finishDecision",
            policy: r?.policy || "none",
            withoutApproval: !r,
            confirm: w.id,
          }),
        remove,
      );
  }
  render();
}

function reuse(data, draw, index) {
  const r = data.retired[index];
  const { d, body, footer, run } = dialog("Reuse a retired number?");
  body.append(
    node("h3", r.number + " · Retired"),
    text(r.name + " · " + r.source),
    text(
      "Reuse is not recommended. Old drawings, labels or purchase orders can cause someone to make or order the wrong part. Use a new number instead.",
      "life-warning",
    ),
  );
  const prefix = r.number.match(/^([A-Za-z]{1,6}) - [0-9]+$/)?.[1];
  if (prefix) {
    const suggestion = text("", "muted");
    body.append(suggestion);
    // Only present an alternative checked against the current allocation pool.
    save(data, null, {
      action: "preview",
      prefix,
      count: 1,
      assemblyCount: r.assembly ? 1 : 0,
    })
      .then(
        ({ numbers }) =>
          (suggestion.textContent = "Suggested new number · " + numbers[0]),
      )
      .catch(
        () =>
          (suggestion.textContent =
            "Check available numbers in the development wizard."),
      );
  }
  const override = detail(body, "Reuse this number anyway");
  override.append(
    text(
      "Reserve this number for one new development part. The original part and its links stay deleted. Your name, date and reason will be recorded.",
    ),
  );
  const name = input(override, "New part name"),
    reason = input(override, "Reason for reuse", "textarea", 400),
    exact = input(override, "Type " + r.number + " exactly to confirm");
  const assign = button(
    "Reserve " + r.number + " for the new part",
    () =>
      run(async () => {
        const next = await save(data, null, {
          action: "reissueNumber",
          index,
          name: name.value,
          reason: reason.value,
          confirm: exact.value,
          acknowledge: true,
        });
        draw(next, next.spaces[0].id);
      }),
    "danger",
  );
  override.append(assign);
  assign.disabled = true;
  override.oninput = () =>
    (assign.disabled =
      !name.value.trim() || !reason.value.trim() || exact.value !== r.number);
  footer.append(
    button("Keep retired", () => {
      d.close();
      registry(data, draw, true);
    }),
  );
}
function restore(data, draw, a) {
  const { d, body, footer, run } = dialog("Restore “" + a.name + "”?");
  body.append(
    text(
      "Return the development and its parts to active lists. Reconnect the original collections and resume any open prototype orders.",
    ),
    text(a.collections.join(", ")),
  );
  listParts(body, a.numbers);
  footer.append(
    action("Cancel", () => d.close()),
    button("Restore development", () =>
      run(async () =>
        draw(
          await save(data, a, { action: "restoreDevelopment", confirm: a.id }),
          a.id,
        ),
      ),
    ),
  );
}
export function registry(data, draw, retired) {
  const { body, d, footer } = dialog(
    retired ? "Retired part numbers" : "Archived developments",
  );
  if (retired)
    body.append(
      text(
        "Retired numbers stay blocked indefinitely for both manual and automatic numbering.",
      ),
    );
  const search = input(
    body,
    retired
      ? "Search by number, part or development"
      : "Search archived developments",
    "search",
  );
  const list = node("div");
  body.append(list);
  function filter() {
    list.replaceChildren();
    const key = (s) => s.toLowerCase().replace(/[\s-]/g, "");
    (retired ? data.retired : data.archives).forEach((r, i) => {
      if (
        !key([r.name, r.source, r.number, r.reissued?.name].join(" ")).includes(
          key(search.value),
        )
      )
        return;
      const row = node("div", "", "dev-row"),
        info = node("div");
      info.append(
        node(
          "strong",
          retired
            ? r.number + " · " + (r.reissued ? "Reissued" : "Retired")
            : r.name,
        ),
        text(
          retired
            ? r.name + " · " + r.source
            : r.numbers.length +
                " part numbers · " +
                r.collections.length +
                " collections",
        ),
        node(
          "small",
          (r.by === data.owner ? "Workspace owner" : r.by) +
            " · " +
            date(r.date),
        ),
      );
      if (r.reissued)
        detail(info, "Reserved for " + r.reissued.name).append(
          text(r.reissued.by + " · " + date(r.reissued.date)),
          text(r.reissued.reason),
        );
      row.append(info);
      if (data.edit && !r.reissued)
        row.append(
          action(retired ? "Review" : "Restore", () => {
            d.close();
            if (retired) reuse(data, draw, i);
            else restore(data, draw, r);
          }),
        );
      list.append(row);
    });
    if (!list.childElementCount) list.append(text("No matching records."));
  }
  search.oninput = filter;
  filter();
  footer.append(button("Done", () => d.close()));
}
