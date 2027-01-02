import { contextMenu } from "./context-menu.js";
import { toolbarIcon } from "./item-toolbar-icon.js";
import { requestResult } from "./request-result.js";
import { node } from "./workshop-ui.js";
import { featureVisibility } from "./feature-visibility.js";

// A part can occur on multiple jobs, or have only a Workshop identity.
// Keep these namespaces separate and never count a job as a second part.
const keyOf = (row) =>
  row.partId
    ? "part:" + row.partId
    : row.productId
      ? "product:" + row.productId
      : null;
const partCount = (n) => n + (n === 1 ? " part" : " parts");
const endpoint = "/api/project-engine/responsibilities?view=part-owner-index";

// Use the same guarded transfer and audit history as Responsibilities. Resolve
// IDs once for the whole set. A stale row prevents the entire handoff.
async function assignEngineering(change) {
  if (!change.body) {
    const current = await requestResult(endpoint, { cache: "no-store" });
    const byKey = new Map(current.records.map((r) => [keyOf(r), r]));
    const ids = change.targets.map((target) => {
      const r = byKey.get(keyOf(target));
      if (
        !r ||
        r.ownerId !== target.expectedOwnerId ||
        (!target.partId &&
          r.sourceRevision !==
            target.productId + ":" + target.expectedProductRevision)
      )
        throw Error(
          "Engineering ownership changed. Refresh Parts and review the selection.",
        );
      return r.id;
    });
    change.body = {
      revision: current.revision,
      operationId: crypto.randomUUID(),
      action: "transfer",
      ownerId: change.person.id,
      ids,
    };
  }
  const saved = await requestResult(
    endpoint,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change.body),
    },
    { valid: (r) => Array.isArray(r?.records) },
  );
  const confirmed = new Map(saved.records.map((r) => [r.id, r.ownerId]));
  if (!change.body.ids.every((id) => confirmed.get(id) === change.person.id))
    throw Error("Refresh Parts to check the latest engineering owners.");
}

function selector(name) {
  const select = node("select", "", "ui-control");
  select.setAttribute("aria-label", name);
  return select;
}

// The separate catalog and collection managers still use a toggle.
// The Parts directory enters selection mode from its checkboxes.
export function bulkSelectToggle(run) {
  const toggle = window.BSUI.button("Bulk Select", run, { small: true });
  function show(active) {
    toggle.textContent = active ? "Done" : "Bulk Select";
    toggle.setAttribute("aria-pressed", String(active));
  }
  show(false);
  return { toggle, show };
}

export function createBulkOwners({
  engineering = false,
  trackingReview,
  deleteParts,
  onModeChange,
  onOrganize,
  canOrganize,
  saveManufacturing,
  onSaved,
  onSaving,
}) {
  const { button } = window.BSUI;
  let active = false,
    saving = false,
    tracking = null,
    visibility = featureVisibility(),
    change = null;
  let draftActions;
  const chosen = new Set(),
    filtered = new Map(),
    controls = new Map();
  let people = [];
  const { toggle, show } = bulkSelectToggle(() => {
    if (saving) return;
    setMode(!active);
    onModeChange();
  });
  const bar = node("div", "", "bulk-owners");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Bulk edit owners");
  const all = node("input");
  all.type = "checkbox";
  const label = node("label");
  label.append(all, "Select all filtered");
  // In Parts, keep row checkboxes in place. Enter bulk mode only while
  // something is checked. The separate catalog picker retains its toggle.
  const direct = !!deleteParts;
  const selection = node("div", "", "items-selection");
  const menu = button(
    "",
    () => {
      if (closeMenu) return closeMenu();
      menu.setAttribute("aria-expanded", "true");
      closeMenu = contextMenu(
        menu,
        null,
        [
          { label: "All filtered parts", run: () => select("all") },
          { label: "None", run: () => select("none") },
          { label: "Invert selection", run: () => select("invert") },
        ],
        {
          label: "Select parts",
          onClose() {
            closeMenu = null;
            menu.setAttribute("aria-expanded", "false");
          },
        },
      );
    },
    { variant: "quiet", small: true },
  );
  let closeMenu;
  if (direct) {
    selection.id = "items-selection";
    selection.hidden = true;
    all.setAttribute("aria-label", "Select all filtered parts");
    menu.setAttribute("aria-label", "Select parts");
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-expanded", "false");
    menu.append(toolbarIcon("chevron"));
    selection.append(all, menu);
  }
  const remove = button("Delete", beginDelete, {
    small: true,
    variant: "danger",
  });
  const clear = button("Done", () => select("none"), {
    small: true,
    variant: "quiet",
  });
  const count = node("span", "", "bulk-count");
  count.setAttribute("role", "status");
  const role = selector("Owner field");
  role.add(new Option("Manufacturing owner", "mfg"));
  if (engineering) role.add(new Option("Engineering owner", "owner"));
  const person = selector("New owner");
  const review = button("Review", preview, { small: true, variant: "primary" });
  const track = button(
    "Track inventory",
    () => {
      if (!trackingReview || !visibility.inventory || !chosen.size || saving)
        return;
      edit();
      tracking = trackingReview(
        Array.from(chosen, (key) => filtered.get(key).item),
        (command) => submitTracking(command),
        () => {
          edit();
          track.focus();
        },
      );
      bar.after(tracking);
      reflect();
      tracking.scrollIntoView({ block: "nearest" });
      tracking.querySelector("input, button")?.focus({ preventScroll: true });
    },
    { small: true },
  );
  const organize = [];
  if (onOrganize) {
    for (const [label, kind] of [
      ["Change collections", "memberships"],
      ["Organize", "organize"],
    ]) {
      organize.push(
        button(
          label,
          () => {
            if (saving || !chosen.size) return;
            // The editor stays above the directory while filters and checkboxes
            // can still change. Never apply a review to a different selection.
            const keys = [...chosen];
            const isCurrent = () =>
              active &&
              !saving &&
              !tracking &&
              !change &&
              chosen.size === keys.length &&
              keys.every((key) => chosen.has(key));
            onOrganize(
              keys.map((key) => filtered.get(key).item),
              kind,
              isCurrent,
            );
          },
          { small: true },
        ),
      );
    }
  }
  const reviewLine = node("div", "", "bulk-confirm");
  const summary = node("span");
  summary.setAttribute("aria-live", "polite");
  const transfer = button("Transfer", submit, {
    small: true,
    variant: "primary",
  });
  const cancel = button(
    "Cancel",
    () => {
      edit();
      review.focus();
    },
    { small: true },
  );
  const problem = node("div", "", "bulk-error");
  problem.setAttribute("role", "alert");
  reviewLine.append(summary, transfer, cancel);
  bar.append(
    ...(direct ? [] : [label]),
    count,
    engineering ? role : node("span", "Manufacturing owner"),
    person,
    review,
    track,
    ...organize,
    ...(direct ? [remove, clear] : []),
    reviewLine,
    problem,
  );

  function setMode(next) {
    active = next;
    show(next);
    bar.hidden = !next;
    chosen.clear();
    controls.clear();
    role.value = "mfg";
    person.value = "";
    edit();
  }

  function targets() {
    const list = [];
    for (const key of chosen) {
      const row = filtered.get(key);
      const expectedOwnerId = row[role.value];
      if (expectedOwnerId !== person.value)
        list.push({ ...row.ref, expectedOwnerId });
    }
    return list;
  }
  function reflect() {
    all.checked = chosen.size > 0 && chosen.size === filtered.size;
    all.indeterminate = chosen.size > 0 && chosen.size < filtered.size;
    menu.disabled = all.disabled = saving || !filtered.size;
    remove.hidden = !!change || !!tracking;
    remove.disabled = clear.disabled = saving || !chosen.size;
    for (const [control, key] of controls) {
      if (control.type === "checkbox") {
        control.checked = chosen.has(key);
        control.disabled = saving;
      } else {
        control.disabled = saving || !chosen.has(key);
      }
    }
    if (draftActions) {
      count.textContent = chosen.size + " selected";
      bar.replaceChildren(count, ...draftActions(chosen), clear);
      return;
    }
    const same = chosen.size && person.value && !targets().length;
    count.textContent =
      chosen.size + " selected" + (same ? " · Already assigned" : "");
    person.disabled = saving || !people.length;
    role.disabled = saving;
    toggle.disabled = saving;
    review.disabled = saving || !chosen.size || !person.value || !!same;
    role.hidden = person.hidden = !visibility.team || !!tracking;
    review.hidden = !!change || person.hidden;
    track.hidden =
      !trackingReview || !visibility.inventory || !!tracking || !!change;
    track.disabled = saving || !chosen.size;
    for (const control of organize) {
      control.disabled = saving || !chosen.size;
      control.hidden = !!tracking || !!change || !canOrganize();
    }
    reviewLine.hidden = !change;
    transfer.disabled = cancel.disabled = saving;
    transfer.textContent = saving ? "Saving…" : "Transfer";
  }
  function edit() {
    change = null;
    tracking?.remove();
    tracking = null;
    problem.textContent = "";
    reflect();
  }
  function selectionChanged() {
    const next = chosen.size > 0;
    if (direct && active !== next) {
      active = next;
      bar.hidden = !active;
      if (!active) person.value = "";
      onModeChange();
    } else edit();
  }
  function select(which) {
    if (saving) return;
    for (const key of filtered.keys()) {
      if (which === "all" || (which === "invert" && !chosen.has(key)))
        chosen.add(key);
      else chosen.delete(key);
    }
    selectionChanged();
  }
  all.onchange = () => select(all.checked ? "all" : "none");

  async function beginDelete() {
    if (!direct || saving || !chosen.size) return;
    saving = true;
    edit();
    onSaving?.(true);
    try {
      const result = await deleteParts(
        Array.from(chosen, (key) => filtered.get(key).item),
      );
      if (result) {
        setMode(false);
        await onSaved(result);
      }
    } catch (error) {
      problem.textContent = error.message;
    } finally {
      saving = false;
      reflect();
      onSaving?.(false);
    }
  }
  role.onchange = person.onchange = edit;
  function update(
    items,
    state,
    features = featureVisibility(),
    organizeCollections = false,
  ) {
    if (saving && active) return;
    visibility = features;
    toggle.hidden =
      !visibility.team &&
      !(trackingReview && visibility.inventory) &&
      !organizeCollections &&
      !active;
    bar.setAttribute(
      "aria-label",
      visibility.team
        ? "Bulk edit owners"
        : visibility.inventory
          ? "Bulk inventory"
          : "Bulk collections",
    );
    filtered.clear();
    controls.clear();
    const owners = new Map(
      (state?.manufacturingOwners || []).map((row) => [
        keyOf(row),
        row.personId,
      ]),
    );
    for (const item of items) {
      const key = keyOf(item);
      if (
        !key ||
        item.archived ||
        (!item.partId && !Number.isSafeInteger(item.expectedProductRevision))
      )
        continue;
      filtered.set(key, {
        item,
        ref: item.partId
          ? { partId: item.partId }
          : {
              productId: item.productId,
              expectedProductRevision: item.expectedProductRevision,
            },
        owner: item.owner?.id || null,
        mfg: owners.get(key) || null,
      });
    }
    // All filtered rows are eligible, including pages not yet drawn. No
    // hidden selection survives narrowing a filter or entering a new list.
    for (const key of chosen) if (!filtered.has(key)) chosen.delete(key);
    if (direct && !chosen.size) {
      active = false;
      person.value = "";
      bar.hidden = true;
    }
    people = (state?.team?.people || []).filter((p) => !p.archived);
    const prior = person.value;
    person.replaceChildren(
      new Option(people.length ? "Choose new owner" : "No active people", ""),
      ...people.map((p) => new Option(p.name, p.id)),
    );
    if (people.some((p) => p.id === prior)) person.value = prior;
    edit();
  }
  // Drafts share the Parts selection controls, never the production mutation
  // targets. Each row object belongs to just one design revision.
  function updateDevelopment(rows, actions) {
    draftActions = actions;
    selection.hidden = !actions;
    bar.setAttribute("aria-label", "Selected development parts");
    filtered.clear();
    controls.clear();
    if (actions) for (const { item } of rows) filtered.set(item, item);
    for (const item of chosen) if (!filtered.has(item)) chosen.delete(item);
    active = chosen.size > 0;
    bar.hidden = !active;
    reflect();
  }
  function checkbox(item, text) {
    const key = draftActions ? item : keyOf(item);
    if ((!active && !direct) || !filtered.has(key)) return null;
    const box = node("input", "", "bulk-pick");
    box.type = "checkbox";
    box.setAttribute("aria-label", "Select " + text);
    box.checked = chosen.has(key);
    box.disabled = saving;
    controls.set(box, key);
    box.onchange = () => {
      if (box.checked) chosen.add(key);
      else chosen.delete(key);
      selectionChanged();
    };
    return box;
  }
  function bindOwner(select, item, field) {
    const key = keyOf(item);
    // Display the saved name until Transfer succeeds. A separate display
    // option lets the user choose this row's current owner for the other rows.
    if (select.value) {
      const current = new Option(select.selectedOptions[0].text, "");
      current.disabled = current.hidden = true;
      select.add(current, 0);
      select.selectedIndex = 0;
    }
    select.disabled = saving || !chosen.has(key);
    select.title = "Change this owner for all checked parts";
    controls.set(select, key);
    select.onchange = () => {
      const next = select.value;
      select.selectedIndex = 0;
      if (!active || saving || !chosen.has(key) || !next) return;
      role.value = field;
      person.value = next;
      edit();
      if (!review.disabled) preview();
      bar.scrollIntoView({ block: "nearest" });
    };
  }
  function preview() {
    const receiver = people.find((p) => p.id === person.value);
    const rows = targets();
    if (!receiver || !rows.length || saving) return;
    change = { person: receiver, targets: rows, role: role.value };
    const skipped = chosen.size - rows.length;
    summary.textContent =
      "Set " +
      role.selectedOptions[0].text.toLowerCase() +
      " to " +
      receiver.name +
      " for " +
      partCount(rows.length) +
      "?" +
      (skipped ? " " + skipped + " already assigned." : "") +
      (change.role === "mfg" && visibility.production
        ? (visibility.inventory && visibility.automation
            ? " Pending work may release."
            : "") + " Current operators stay assigned."
        : "");
    reflect();
    transfer.focus({ preventScroll: true });
  }
  function submit() {
    if (change) return save(change);
  }
  function submitTracking(command) {
    if (tracking && visibility.inventory) return save(command);
  }
  async function save(confirmed) {
    if (saving) return;
    saving = true;
    problem.textContent = "";
    reflect();
    onSaving?.(true);
    try {
      let saved = null;
      const isStock = confirmed.action === "startTracking";
      if (isStock) saved = await saveManufacturing(confirmed);
      else if (confirmed.role === "owner") await assignEngineering(confirmed);
      else
        saved = await saveManufacturing({
          action: "setManufacturingOwners",
          personId: confirmed.person.id,
          targets: confirmed.targets,
        });
      const released = saved?.releasedWorkOrderIds?.length || 0;
      const message = isStock
        ? "Started inventory tracking for " +
          partCount(saved.trackedCount) +
          "."
        : (confirmed.role === "owner" ? "Engineering" : "Manufacturing") +
          " owner set to " +
          confirmed.person.name +
          " for " +
          partCount(confirmed.targets.length) +
          "." +
          (released
            ? " Released " +
              released +
              (released === 1 ? " work order." : " work orders.")
            : "");
      setMode(false);
      await onSaved(message, saved);
    } catch (error) {
      problem.textContent = error.message;
    } finally {
      saving = false;
      reflect();
      onSaving?.(false);
      if (!active && toggle.isConnected) toggle.focus({ preventScroll: true });
    }
  }
  setMode(false);
  return {
    toggle,
    selection,
    bar,
    checkbox,
    bindOwner,
    updateDevelopment,
    update,
    reset: () => setMode(false),
    get active() {
      return active;
    },
    get saving() {
      return saving;
    },
  };
}
