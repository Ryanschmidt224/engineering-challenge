import { batchesAvailable } from "./display.js";
import { routeRequirement } from "./visibility.js";
import { getWorkflow } from "../inventory-client.js";
import { getTeam, addTeamName } from "../team-client.js";
import { node } from "../workshop-ui.js";
import { beginActivity } from "../activity-feedback.js";
import {
  newTemplate,
  newStep,
  anodizeStarter,
  stepName,
  templateName,
  hasDestination,
} from "./template-model.js";
import { templateStore, updateAssignment } from "./template-store.js";
import { drawTemplates, syncTemplates, suggestions } from "./template-view.js";
import { bindTemplateDrag } from "./template-drag.js";

export function initTemplates(anchor) {
  const section = window.BSUI.section({
    title: "Manufacturing templates",
    role: "manufacturing-templates",
    countLabel: ["template", "templates"],
  });
  section.root.id = "manufacturing-templates";
  section.root.classList.add("tpl-section");
  const host = node("div", "", "tpl-host"),
    status = node("div", "", "tpl-status"),
    notice = node("div", "", "tpl-live");
  notice.setAttribute("role", "status");
  status.setAttribute("role", "alert");
  section.body.append(status, host, notice);
  section.root.hidden = !batchesAvailable();
  anchor.before(section.root);

  let store,
    t,
    ed,
    loading = false,
    adding = false;
  const sessions = new Map();
  const index = () => t.steps.findIndex((s) => s.id === ed.opened);
  const current = () => t.steps[index()];
  function select(item) {
    t = item;
    if (!item) return;
    if (!sessions.has(t.id))
      sessions.set(t.id, {
        undo: [],
        opened: null,
        preview: false,
        sample: 0,
        removed: null,
      });
    ed = sessions.get(t.id);
    ed.removed = null;
    ed.preview = false;
  }
  function draw(focus, highlight = false) {
    section.setCount(store.templates.filter((item) => !item.archived).length);
    drawTemplates(host, store, t, ed);
    if (!focus) return;
    const input = host.querySelector(focus);
    if (input) {
      input.focus({ preventScroll: true });
      if (highlight) input.select();
      (input.closest(".tpl-edit") || input).scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }
  const report = ({ error, problem, dirty, busy }) => {
    status.replaceChildren();
    host.setAttribute("aria-busy", String(busy));
    section.aside.textContent = dirty ? "Unsaved changes" : "";
    if (error) {
      const conflict = error.status === 409;
      const text = conflict
        ? "Templates changed in another tab. Reload to review the latest version."
        : error.message;
      status.append(node("span", text));
      if (!conflict)
        status.append(
          window.BSUI.button("Retry", () => store.retry(), { small: true }),
        );
      status.append(
        window.BSUI.button("Reload templates", reload, { small: true }),
      );
    } else if (problem) {
      const { field, kind, name, template, item, archived } = problem;
      const requirement = routeRequirement(
        template.steps,
        template.vendorId || template.vendor,
      );
      if (requirement) {
        status.textContent = requirement;
        return;
      }
      const display = field === "owner" ? "People" : "Vendors";
      const prefix =
        templateName(template) +
        (field === "owner" ? " · " + stepName(item) : "");
      status.append(
        node(
          "span",
          prefix +
            " · " +
            (archived
              ? "Restore " +
                name +
                " in " +
                display +
                " or choose another name."
              : "Choose a name from " + display + " or add it."),
        ),
      );
      if (
        t !== template ||
        (field === "owner" && (ed.preview || ed.opened !== item.id))
      ) {
        status.append(
          window.BSUI.button(
            "Show field",
            () => {
              select(template);
              if (field === "owner") ed.opened = item.id;
              draw('[data-key="' + field + '"]');
              store.status();
            },
            { small: true },
          ),
        );
      }
      if (!archived)
        status.append(
          window.BSUI.button(
            "Add “" + name + "” to " + display,
            () => addName(kind, name),
            { small: true },
          ),
        );
    }
  };
  async function addName(kind, name) {
    if (adding) return;
    adding = true;
    const finish = beginActivity(host, "Saving name…");
    try {
      await addTeamName(kind, name);
      window.dispatchEvent(new Event("bs-team-changed"));
    } catch (e) {
      status.prepend(node("span", e.message));
    } finally {
      finish();
      adding = false;
    }
  }
  async function read() {
    if (loading) return;
    loading = true;
    host.inert = true;
    const finish = beginActivity(host, "Loading templates…");
    try {
      const latest = await getWorkflow();
      store = templateStore(host, latest, report);
      sessions.clear();
      select(
        store.templates.find((item) => item.id === t?.id) ??
          store.templates.find((item) => !item.archived) ??
          store.templates[0],
      );
      draw();
      store.status();
    } catch (e) {
      status.replaceChildren(
        node("span", e.message),
        window.BSUI.button("Try again", reload, { small: true }),
      );
    } finally {
      finish();
      loading = false;
      host.inert = false;
    }
  }
  async function reload() {
    if (
      !store?.dirty ||
      (await window.BSConfirmation.open({
        title: "Reload templates?",
        message: "Discard unsaved template edits and load the latest version?",
        confirmLabel: "Reload templates",
      }))
    )
      await read();
  }
  const locate = () => {
    if (section.root.hidden || location.hash !== "#" + section.root.id) return;
    section.root.open = true;
    requestAnimationFrame(() => section.root.scrollIntoView());
  };
  section.root.ontoggle = () => {
    if (section.root.open && !section.root.hidden && !store) void read();
    if (!section.root.open && store?.dirty) void store.flush();
  };
  window.addEventListener("hashchange", locate);
  window.addEventListener("feature-visibility-changed", () => {
    section.root.hidden = !batchesAvailable();
    if (store && !section.root.hidden) {
      draw();
      store.status();
    }
  });
  window.addEventListener("beforeunload", (event) => {
    if (store?.dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  window.addEventListener("bs-team-changed", async () => {
    if (!store) return;
    try {
      const team = await getTeam();
      store.refreshTeam(team);
      if (t && host.querySelector(".tpl-pane")) {
        suggestions(host, store);
        syncTemplates(host, t, ed);
        for (const key of ["vendor", "owner"]) {
          const input = host.querySelector('[data-key="' + key + '"]');
          if (input && input !== document.activeElement)
            input.value = key === "vendor" ? t.vendor : current().owner;
        }
      }
    } catch (error) {
      status.textContent = error.message;
    }
  });
  locate();

  function remember() {
    ed.undo.push({ template: structuredClone(t), opened: ed.opened });
    if (ed.undo.length > 40) ed.undo.shift();
    ed.removed = null;
  }
  function changed(focus, highlight = false) {
    draw(focus, highlight);
    store.change(t, true);
  }
  function create(item, opened) {
    if (item.name) {
      const used = new Set(
        store.templates.map((previous) => previous.name.trim().toLowerCase()),
      );
      const base = item.name.slice(0, 74);
      let n = 2;
      while (used.has(item.name.toLowerCase())) item.name = base + " " + n++;
    }
    store.templates.unshift(item);
    select(item);
    ed.opened = item.steps[opened]?.id;
    draw('[data-key="name"]', true);
    if (item.name) store.change(t, true);
    else store.status();
  }
  function insert(at, original) {
    remember();
    const step = original
      ? { ...original, id: crypto.randomUUID() }
      : newStep();
    t.steps.splice(at, 0, step);
    ed.opened = step.id;
    changed('[data-key="label"]', true);
    notice.textContent = "Added step " + (at + 1);
  }
  function move(from, to, arrow) {
    if (to < 0 || to >= t.steps.length || from === to || from < 0) return;
    remember();
    const s = t.steps.splice(from, 1)[0];
    t.steps.splice(to, 0, s);
    const edge =
      (arrow === "up" && to === 0) ||
      (arrow === "down" && to === t.steps.length - 1);
    changed(
      arrow && !edge
        ? '[data-action="' + arrow + '"]'
        : '[data-row="' + s.id + '"]',
    );
    notice.textContent = stepName(s) + " moved to step " + (to + 1);
  }
  bindTemplateDrag(host, move);

  async function archive() {
    const verb = t.archived ? "Restore" : "Archive";
    if (
      await window.BSConfirmation.open({
        title: verb + " template?",
        message:
          verb + " " + templateName(t) + "? Existing batches keep their steps.",
        confirmLabel: verb,
      })
    ) {
      t.archived = !t.archived;
      ed.removed = null;
      ed.preview = false;
      ed.opened = null;
      changed('[data-action="archive"]');
    }
  }
  function choose(id) {
    select(store.templates.find((item) => item.id === id));
    draw();
    store.status();
  }
  host.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-action]");
    if (!b || b.disabled) return;
    const key = b.dataset.action;
    if (key === "new") return create(newTemplate(), 0);
    if (key === "starter") return create(anodizeStarter(), 1);
    if (key === "choose") return choose(b.dataset.id);
    if (key === "archive") return void archive();
    const i = index(),
      s = current();
    switch (key) {
      case "copy":
        return create(newTemplate(t));
      case "row": {
        const id = b.dataset.row;
        if (ed.preview) ed.sample = t.steps.findIndex((step) => step.id === id);
        else ed.opened = ed.opened === id ? null : id;
        ed.removed = null;
        draw(e.detail === 0 ? '[data-row="' + id + '"]' : null);
        if (ed.preview)
          host
            .querySelector(".tpl-preview")
            .scrollIntoView({ block: "nearest" });
        store.status();
        return;
      }
      case "add":
        return insert(t.steps.length);
      case "after":
        return insert(i + 1);
      case "duplicate":
        return insert(i + 1, s);
      case "up":
        return move(i, i - 1, "up");
      case "down":
        return move(i, i + 1, "down");
      case "remove":
        remember();
        ed.removed = { index: i, title: stepName(s) };
        t.steps.splice(i, 1);
        ed.opened = null;
        notice.textContent = ed.removed.title + " removed. Undo available.";
        return changed(".tpl-removed button");
      case "undo": {
        const undo = ed.undo.pop();
        if (undo) {
          Object.assign(t, undo.template);
          ed.opened = undo.opened;
          ed.removed = null;
          notice.textContent = "Edit undone.";
          changed();
        }
        return;
      }
      case "done":
        ed.opened = null;
        draw('[data-row="' + s.id + '"]');
        store.status();
        return void store.flush();
      case "preview":
        ed.removed = null;
        ed.preview = true;
        ed.sample = Math.max(0, i);
        break;
      case "next":
        ed.sample = Math.min(t.steps.length - 1, ed.sample + 1);
        break;
      case "edit-steps":
        ed.preview = false;
        break;
    }
    draw();
    store.status();
  });
  host.addEventListener("focusin", (e) => {
    if (e.target.dataset.key) delete e.target.dataset.changed;
  });
  host.addEventListener("input", (e) => {
    const f = e.target,
      k = f.dataset.key;
    if (!["name", "vendor", "label", "owner", "note", "place"].includes(k))
      return;
    if (!f.dataset.changed) {
      remember();
      f.dataset.changed = "yes";
    }
    const target = k === "name" || k === "vendor" ? t : current();
    if (k === "owner" || k === "vendor")
      updateAssignment(target, k, f.value, store.team);
    else target[k] = f.value;
    store.change(t);
    syncTemplates(host, t, ed);
  });
  host.addEventListener("change", (e) => {
    const f = e.target,
      key = f.dataset.key;
    if (key === "choose") return choose(f.value);
    if (key === "kind") {
      const s = current();
      remember();
      s.kind = f.value;
      if (!hasDestination(s.kind)) s.place = "";
      changed('[data-key="kind"]');
    }
  });
}
