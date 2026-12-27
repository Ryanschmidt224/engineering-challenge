import { listProfile, savePersonalLists } from "./personal-lists.js";
import { organizationKey } from "./part-organization.js";
import { titleOf } from "./parts-views.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { initProjectSignin } from "./project-signin.js";

const names = { parts: "My parts", collections: "My collections" };
const compare = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const pageSize = 80;

function record(id, label, extra = "") {
  return { id, label, search: (label + " " + extra).toLowerCase() };
}

// Only ordered IDs cross the network. The part directory already contains
// the names a user may see. A renamed record keeps its position in the list.
export function showMySettings({ items, projects, data, personal }) {
  const directory = document.getElementById("parts-directory");
  directory.hidden = true;
  const area = node("section", "", "my-settings");
  area.setAttribute("aria-label", "Parts and collections");
  directory.before(area);
  if (!data || !personal || personal.account !== data.account) {
    const reload = button("Reload", () => location.reload());
    area.append(
      node(
        "p",
        "Your lists couldn't be loaded. Reload before editing.",
        "error",
      ),
      reload,
    );
    return;
  }
  const choices = {
    parts: items.map((p) =>
      record(
        organizationKey(p),
        titleOf(p),
        [p.manufacturer, p.mpn, p.short_name].join(" "),
      ),
    ),
    collections: data.collections.map((c) => record(c.id, c.name)),
  };
  // Older bookmarks can include an entire workspace. Keep those existing
  // choices manageable without offering projects as new parts.
  for (const key of personal.parts) {
    if (!key.startsWith("workspace:")) continue;
    const project = projects.get(key.slice("workspace:".length));
    if (project)
      choices.parts.push(
        record(key, titleOf({ ...project, workspaceId: project.id })),
      );
  }
  const records = {};
  for (const [key, values] of Object.entries(choices)) {
    records[key] = new Map(values.filter((r) => r.id).map((r) => [r.id, r]));
    choices[key] = [...records[key].values()].sort((a, b) =>
      compare.compare(a.label, b.label),
    );
  }
  let current = location.hash === "#collections" ? "collections" : "parts",
    pending = false,
    busy = false,
    failed = false,
    limit = pageSize,
    orderLimit = pageSize;
  const status = node("span", "Changes save automatically.", "muted");
  status.setAttribute("role", "status");
  const retry = button(
    "Retry",
    () => {
      failed = false;
      save();
    },
    { small: true },
  );
  const reload = button(
    "Reload lists",
    () => {
      pending = false;
      location.reload();
    },
    { small: true },
  );
  retry.hidden = reload.hidden = true;
  const done = button("Done", () => location.assign("/items.html"), {
    variant: "primary",
  });
  const profile = listProfile(personal);
  const bar = node("div", "", "personal-bar");
  bar.append(node("h2", "Parts & collections"), status, retry, reload, done);
  const tabs = node("div", "", "personal-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Choose a personal list");
  const body = node("div", "", "personal-pickers");
  const browse = node("section"),
    order = node("section");
  const search = node("input", "", "ui-control");
  search.type = "search";
  const browseHeading = node("h3"),
    orderHeading = node("h3");
  const all = node("div", "", "personal-rows"),
    selected = node("div", "", "personal-rows");
  const total = node("span", "", "muted");
  total.setAttribute("role", "status");
  const summary = node("div", "", "personal-bar");
  summary.append(browseHeading, total);
  browse.append(summary, search, all);
  order.append(orderHeading, selected);
  body.append(browse, order);
  const profileBar = node("div", "", "personal-bar");
  profileBar.append(
    profile.label,
    button("View signed-in account", initProjectSignin(), { small: true }),
  );
  area.append(
    bar,
    profileBar,
    node(
      "p",
      "Choose whose My parts and My collections to show in this tab. Anyone using the owner account can edit these lists. Switching lists leaves sign-in and permissions unchanged.",
      "muted",
    ),
    tabs,
    body,
  );

  // Serialize writes so a quick series of clicks cannot send two different
  // lists with the same revision or replace a newer choice with a stale reply.
  const warn = (e) => {
    if (!pending && !busy) return;
    e.preventDefault();
    e.returnValue = true;
  };
  async function save() {
    pending = true;
    window.addEventListener("beforeunload", warn);
    if (busy || failed) return;
    busy = true;
    done.disabled = profile.select.disabled = true;
    retry.hidden = reload.hidden = true;
    status.className = "muted";
    status.textContent = "Saving…";
    try {
      while (pending) {
        pending = false;
        const saved = await savePersonalLists(personal);
        personal.revision = saved.revision;
      }
      status.textContent = "Saved";
      done.disabled = profile.select.disabled = false;
      window.removeEventListener("beforeunload", warn);
    } catch (e) {
      failed = pending = true;
      status.className = "error";
      status.textContent = "Unsaved changes. " + e.message;
      retry.hidden = !!e.conflict;
      reload.hidden = !e.conflict;
    } finally {
      busy = false;
    }
  }

  function paintChoices() {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const active = new Set(personal[current]);
    const matches = choices[current].filter((r) =>
      words.every((word) => r.search.includes(word)),
    );
    total.textContent =
      matches.length + (matches.length === 1 ? " match" : " matches");
    all.replaceChildren();
    for (const row of matches.slice(0, limit)) {
      const label = node("label", "", "personal-choice");
      const check = node("input");
      check.type = "checkbox";
      check.checked = active.has(row.id);
      check.onchange = () => {
        const ids = personal[current];
        if (check.checked) ids.push(row.id);
        else personal[current] = ids.filter((id) => id !== row.id);
        paintOrder();
        save();
      };
      label.append(check, node("span", row.label));
      all.append(label);
    }
    if (matches.length > limit)
      all.append(
        button(
          "Show more",
          () => {
            limit += pageSize;
            paintChoices();
          },
          { small: true },
        ),
      );
    if (!matches.length)
      all.append(
        node(
          "p",
          search.value ? "No matches." : "Nothing available yet.",
          "muted",
        ),
      );
  }

  function paintOrder() {
    const ids = personal[current];
    // Hidden or temporarily unavailable entries retain their relative slots.
    // Reordering visible entries cannot silently remove an inaccessible one.
    const slots = [];
    ids.forEach((id, i) => {
      if (records[current].has(id)) slots.push(i);
    });
    orderHeading.textContent = names[current] + " (" + slots.length + ")";
    selected.replaceChildren();
    if (!slots.length)
      selected.append(node("p", "Check a name to add it here.", "muted"));
    for (const [i, slot] of slots.slice(0, orderLimit).entries()) {
      const row = records[current].get(ids[slot]);
      const line = node("div", "", "personal-order");
      line.append(
        node("span", String(i + 1), "muted"),
        node("span", row.label),
      );
      function control(symbol, label, run) {
        const b = button(symbol, run, { small: true });
        b.setAttribute("aria-label", label);
        line.append(b);
        return b;
      }
      function move(delta) {
        const dest = i + delta;
        const other = slots[dest];
        [ids[slot], ids[other]] = [ids[other], ids[slot]];
        orderLimit = Math.max(orderLimit, dest + 1);
        paintOrder();
        const buttons = selected.children[dest].querySelectorAll("button");
        const next = buttons[delta < 0 ? 0 : 1];
        (next.disabled ? buttons[delta < 0 ? 1 : 0] : next).focus();
        save();
      }
      control("↑", "Move " + row.label + " up", () => move(-1)).disabled = !i;
      control("↓", "Move " + row.label + " down", () => move(1)).disabled =
        i === slots.length - 1;
      control("×", "Remove " + row.label + " from " + names[current], () => {
        ids.splice(slot, 1);
        paintChoices();
        paintOrder();
        const next = selected.children[Math.min(i, slots.length - 2)];
        (next?.querySelector("button:last-child") || search).focus();
        save();
      });
      selected.append(line);
    }
    if (slots.length > orderLimit)
      selected.append(
        button(
          "Show more selected",
          () => {
            orderLimit += pageSize;
            paintOrder();
          },
          { small: true },
        ),
      );
  }

  function choose(key) {
    current = key;
    for (const tab of tabs.children)
      tab.setAttribute("aria-pressed", String(tab.dataset.list === key));
    search.value = "";
    search.placeholder =
      key === "parts" ? "Part number or name" : "Collection name";
    search.setAttribute("aria-label", "Search " + key);
    browseHeading.textContent = "Choose " + key;
    limit = orderLimit = pageSize;
    paintChoices();
    paintOrder();
    all.scrollTop = selected.scrollTop = 0;
  }
  for (const [key, label] of Object.entries(names)) {
    const tab = button(label, () => {
      history.replaceState(
        history.state,
        "",
        location.pathname +
          location.search +
          (key === "collections" ? "#collections" : ""),
      );
      choose(key);
    });
    tab.dataset.list = key;
    tabs.append(tab);
  }
  search.oninput = () => {
    limit = pageSize;
    all.scrollTop = 0;
    paintChoices();
  };
  choose(current);
}
