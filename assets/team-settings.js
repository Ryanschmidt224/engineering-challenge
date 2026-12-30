import { businessDepartments } from "./department-access.js";
import { featureVisibility } from "./feature-visibility.js";
import { beginActivity } from "./activity-feedback.js";
import { getTeam, updateTeam } from "./team-client.js";
import { node } from "./workshop-ui.js";

const { button, section, sectionActions } = window.BSUI;
const noun = (kind) => (kind === "people" ? "person" : "vendor");

function invitation(dialog, url, email) {
  const actions = node("div"),
    content = node("div"),
    field = node("label", "Invitation link", "bs-confirmation-field"),
    link = node("input", "", "ui-control"),
    status = node("p");
  status.setAttribute("role", "status");
  link.readOnly = true;
  link.autocomplete = "off";
  link.value = url;
  field.append(link);
  content.append(
    node(
      "p",
      "Share this link privately with " +
        email +
        ". It expires in 24 hours. No email was sent.",
    ),
    field,
    status,
  );
  const copy = button(
    "Copy link",
    async () => {
      try {
        await navigator.clipboard.writeText(link.value);
        status.textContent = "Link copied.";
      } catch {
        link.select();
        status.textContent = "Copy the selected link manually.";
      }
    },
    { variant: "primary" },
  );
  actions.append(
    copy,
    button("Done", () => dialog.close()),
  );
  window.BSConfirmation.frame(dialog, {
    title: "Share invitation",
    content,
    actions,
  });
  copy.focus();
  // Don't restore a one-time URL when returning from the back-forward cache.
  const clear = () => {
    link.value = "";
    dialog.close();
  };
  window.addEventListener("pagehide", clear, { once: true });
  dialog.addEventListener(
    "close",
    () => {
      link.value = "";
      window.removeEventListener("pagehide", clear);
    },
    { once: true },
  );
}

function editField(kind, entry, save, fallback, key = "name") {
  const invite = key === "email",
    optional = key === "departments" || key === "position",
    label = {
      name: "Name",
      departments: "Departments",
      position: "Position",
      email: "Email",
    }[key],
    dialog = node("dialog"),
    form = node("form"),
    content = node("div"),
    actions = node("div"),
    title = optional
      ? label + " · " + entry.name
      : invite
        ? entry.access
          ? "Reset access"
          : "Invite person"
        : (entry ? "Rename " : "Add ") + noun(kind),
    field = node("label", label, "bs-confirmation-field"),
    input = node("input", "", "ui-control"),
    error = node("p", "", "team-error"),
    cancel = button("Cancel", () => dialog.close()),
    submit = button(invite ? "Create link" : entry ? "Save" : title, null, {
      variant: "primary",
    });
  if (invite) {
    content.append(
      node(
        "p",
        "Give " +
          entry.name +
          " access to all company records. Department assignments control editing. You'll share the link yourself." +
          (entry.access
            ? " Creating a new link immediately ends their current access and cancels any previous link."
            : ""),
      ),
    );
  }
  input.type = invite ? "email" : "text";
  input.maxLength = invite
    ? 254
    : kind === "vendors"
      ? 180
      : key === "name"
        ? 80
        : 120;
  if (entry && kind === "people" && key === "name") {
    content.append(
      node(
        "p",
        "Rename this person everywhere they have an active assignment. To replace them, transfer their duties instead.",
      ),
    );
  }
  input.autocomplete = "off";
  input.required = !optional;
  if (key === "departments") {
    input.maxLength = 2500;
    input.placeholder = "Mill, Lathe, Shipping";
    input.value = (entry.departments || []).join(", ");
    content.append(
      node(
        "p",
        "Everyone can view company records. Choose the departments this person can edit. Leave blank for read-only access. Separate additional queue names with commas.",
      ),
    );
    const choices = node("div", "", "ui-actions");
    const sync = () => {
      const names = input.value.split(",").map((v) => v.trim().toLowerCase());
      for (const option of choices.querySelectorAll("button")) {
        const checked = names.includes(option.textContent.toLowerCase());
        option.setAttribute("aria-pressed", String(checked));
        option.classList.toggle("ui-button--primary", checked);
      }
    };
    for (const name of businessDepartments.filter((d) => d !== "Management")) {
      const option = button(name, () => {
        const names = input.value
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
        const rest = names.filter(
          (v) => v.toLowerCase() !== name.toLowerCase(),
        );
        input.value = (
          rest.length === names.length ? [...rest, name] : rest
        ).join(", ");
        sync();
      });
      option.type = "button";
      choices.append(option);
    }
    input.addEventListener("input", sync);
    sync();
    content.append(
      choices,
      node(
        "p",
        "Manufacturing covers machining and assembly. Choose them separately for narrower access. Management is a view available to everyone.",
      ),
    );
  } else input.value = entry?.[key] || "";
  field.append(input);
  error.setAttribute("role", "alert");
  content.append(field, error);
  submit.type = "submit";
  actions.append(cancel, submit);
  window.BSConfirmation.frame(dialog, { title, content, actions, form });
  dialog.oncancel = (event) => {
    if (submit.disabled) event.preventDefault();
  };
  dialog.onclose = () => {
    dialog.remove();
    if (document.activeElement === document.body)
      fallback.focus({ preventScroll: true });
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const value = input.value.trim();
    if (!value && !optional) {
      error.textContent = invite ? "Enter an email address." : "Enter a name.";
      input.focus();
      return;
    }
    submit.disabled = cancel.disabled = input.readOnly = true;
    const finish = beginActivity(dialog, "Saving…");
    try {
      const action = optional
        ? key
        : invite
          ? "invite"
          : entry
            ? "rename"
            : "add";
      const url = await save({
        action,
        id: entry?.id,
        [key]:
          key === "departments"
            ? value
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean)
            : value,
      });
      if (invite) invitation(dialog, url, value);
      else dialog.close();
    } catch (reason) {
      error.textContent = reason.message;
    } finally {
      finish();
      submit.disabled = cancel.disabled = input.readOnly = false;
    }
  };
  document.body.append(dialog);
  dialog.showModal();
  input.select();
}

function personStatus(entry, self) {
  if (self) return "You";
  if (!entry.access) return "";
  const status =
    entry.access === "active"
      ? "Active"
      : Date.parse(entry.expiresAt) <= Date.now()
        ? "Link expired"
        : "Invited";
  return status + " · " + entry.email;
}

function archivePerson(item, trigger, entry, people, save, status) {
  const form = node("form", "", "team-handoff"),
    label = node("label", "Transfer duties to"),
    recipient = node("select", "", "ui-control"),
    submit = button("Archive person", null, {
      small: true,
      variant: "primary",
    }),
    cancel = button(
      "Cancel",
      () => {
        form.remove();
        trigger.disabled = false;
        trigger.focus();
      },
      { small: true, variant: "quiet" },
    ),
    error = node("p", "", "team-error");
  error.setAttribute("role", "alert");
  recipient.add(new Option("No assigned duties", ""));
  for (const person of people)
    if (person.id !== entry.id)
      recipient.add(new Option(person.name, person.id));
  recipient.onchange = () => {
    error.textContent = "";
    submit.textContent = recipient.value
      ? "Transfer and archive"
      : "Archive person";
  };
  label.append(recipient);
  submit.type = "submit";
  form.append(
    node(
      "p",
      "Choose who will take over " +
        entry.name +
        "’s active assignments. You can archive someone without a transfer only if they have no duties." +
        (entry.access
          ? " Archiving ends their sign-in access and cancels any invitation."
          : ""),
    ),
    label,
    submit,
    cancel,
    error,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    error.textContent = "";
    submit.disabled = true;
    const finish = beginActivity(form, "Saving…");
    try {
      await save({
        action: "archive",
        id: entry.id,
        ...(recipient.value && { transferTo: recipient.value }),
      });
    } catch (reason) {
      (form.isConnected ? error : status).textContent = reason.message;
    } finally {
      finish();
      submit.disabled = false;
    }
  };
  trigger.disabled = true;
  item.append(form);
  recipient.focus();
}

function teamRow(entry, group, self, save, apply, current) {
  const { id, name, access } = entry,
    { kind, header } = group,
    item = node("div", "", "team-row"),
    detail = node("div", "", "team-name"),
    action = (label, handler) =>
      button(label, handler, { small: true, variant: "quiet" });
  item.setAttribute("role", "group");
  item.setAttribute("aria-label", name);
  detail.append(node("strong", name));
  if (kind === "people" && entry.position)
    detail.append(node("span", entry.position, "muted"));
  item.append(detail);
  if (kind === "people") {
    const link = node(
      "a",
      "View responsibilities",
      "ui-button ui-button--small ui-button--quiet",
    );
    link.setAttribute("aria-label", "View responsibilities for " + name);
    link.href =
      "/tasks.html?" +
      new URLSearchParams({ view: "responsibilities", person: id });
    link.target = "_blank";
    link.rel = "noopener";
    item.append(link);
  }
  if (entry.archived) {
    item.append(action("Restore", () => apply({ action: "restore", id })));
    return item;
  }
  async function confirm(action) {
    const revoke = action === "revoke";
    if (
      await window.BSConfirmation.open({
        title: revoke ? "Revoke access?" : "Archive vendor?",
        message: revoke
          ? name +
            " will lose access to My Work immediately. Their assignments will stay in place."
          : name +
            " will no longer appear in suggestions. New work with this vendor will pause until you change or restore the vendor.",
        confirmLabel: revoke ? "Revoke" : "Archive",
        danger: true,
      })
    )
      await apply({ action, id });
  }
  if (kind === "people") {
    const note = personStatus(entry, self);
    if (entry.departments?.length)
      detail.append(node("span", entry.departments.join(", "), "muted"));
    item.append(
      action("Position", () =>
        editField(kind, entry, save, header, "position"),
      ),
      action("Departments", () =>
        editField(kind, entry, save, header, "departments"),
      ),
    );
    if (note) detail.append(node("span", note, "muted"));
    if (!self) {
      item.append(
        action(access ? "Reset access" : "Invite", () =>
          editField(kind, entry, save, header, "email"),
        ),
      );
      if (access) item.append(action("Revoke", () => confirm("revoke")));
    }
  }
  item.append(action("Rename", () => editField(kind, entry, save, header)));
  if (!self) {
    const archive = action("Archive", () =>
      kind === "people"
        ? archivePerson(item, archive, entry, current, save, group.status)
        : confirm("archive"),
    );
    item.append(archive);
  }
  return item;
}

function renderGroup(group, directory, save) {
  const { kind, body, status, header } = group,
    people = kind === "people",
    entries = directory[kind],
    current = entries.filter((item) => !item.archived),
    archived = entries.filter((item) => item.archived),
    list = node("div");
  group.setCount(current.length);
  body.replaceChildren(
    node(
      "p",
      people
        ? "Use the same people across parts and assemblies. Invite them to see their assignments in My Work."
        : "Manufacturing suggests vendors from this list. Typing a one-off vendor on an operation won’t add it here.",
      "muted",
    ),
    status,
    list,
  );
  async function apply(change) {
    const finish = beginActivity(body, "Saving…");
    try {
      await save(change);
      const target =
        change.action === "setOwner" ? body.querySelector("select") : header;
      target.focus({ preventScroll: true });
    } catch (error) {
      status.textContent = error.message;
      if (change.action === "setOwner" && ownerSelect.isConnected)
        ownerSelect.value = directory.ownerPersonId || "";
    } finally {
      finish();
    }
  }

  const add = button("Add " + noun(kind), () =>
    editField(kind, null, save, header),
  );
  let ownerSelect;
  if (people) {
    const label = node("label", "My name", "team-owner");
    ownerSelect = node("select", "", "ui-control");
    ownerSelect.append(new Option("Unassigned", ""));
    for (const person of current) {
      const option = new Option(person.name, person.id);
      if (person.access) {
        option.disabled = true;
        option.textContent += " (revoke access first)";
      }
      ownerSelect.append(option);
    }
    ownerSelect.value = directory.ownerPersonId || "";
    ownerSelect.onchange = async () => {
      const id = ownerSelect.value || null;
      const previous = current.find((p) => p.id === directory.ownerPersonId);
      if (!previous || !id) return apply({ action: "setOwner", id });
      const target = current.find((p) => p.id === id);
      ownerSelect.value = previous.id;
      if (
        target &&
        (await window.BSConfirmation.open({
          title: "Transfer duties and change My name?",
          message:
            "Move active assignments from " +
            previous.name +
            " to " +
            target.name +
            " and use " +
            target.name +
            " for this account. Their sign-in credentials stay separate.",
          confirmLabel: "Transfer and change",
        }))
      )
        await apply({ action: "setOwner", id, transferTo: id });
    };
    label.append(ownerSelect);
    sectionActions(body, { primary: add, secondary: [label] });
  } else sectionActions(body, { primary: add });

  const row = (entry) =>
    teamRow(
      entry,
      group,
      people && entry.id === directory.ownerPersonId,
      save,
      apply,
      current,
    );
  for (const item of current) list.append(row(item));
  if (archived.length) {
    const saved = node("details");
    saved.append(node("summary", "Archived (" + archived.length + ")"));
    for (const item of archived) saved.append(row(item));
    body.append(saved);
  }
}

export function initTeamSettings(anchor) {
  let directory,
    saving = false,
    generation = 0;
  const groups = ["people", "vendors"].map((kind) => {
    const group = section({
      title: kind === "people" ? "In-house people" : "Outside vendors (OSV)",
      role: "website-" + kind,
      countLabel:
        kind === "people" ? ["person", "people"] : ["vendor", "vendors"],
    });
    const status = node("p", "", "team-error");
    status.setAttribute("role", "alert");
    group.root.id = kind;
    group.root.classList.add("team-settings");
    group.root.ontoggle = () => {
      if (group.root.open) void refresh();
    };
    anchor.before(group.root);
    return { ...group, kind, status };
  });

  function visibility() {
    const { team, purchasing } = featureVisibility();
    for (const { root, kind } of groups) {
      root.hidden = kind === "people" ? !team : !purchasing;
      if (root.hidden) root.open = false;
    }
  }
  window.addEventListener("feature-visibility-changed", visibility);
  visibility();
  function display(latest) {
    directory = latest;
    for (const group of groups) {
      renderGroup(group, latest, (change) => save(group, latest, change));
    }
  }
  async function refresh() {
    if (saving || !groups.some((group) => group.root.open)) return;
    const read = ++generation;
    const finish = beginActivity(anchor, "Loading names…");
    try {
      const latest = await getTeam();
      if (read === generation && directory?.revision !== latest.revision)
        display(latest);
    } catch (error) {
      if (read !== generation) return;
      for (const { body } of groups) {
        body.replaceChildren(
          node("p", error.message, "team-error"),
          button("Try again", refresh),
        );
      }
      directory = null;
    } finally {
      finish();
    }
  }
  async function save(group, snapshot, change) {
    if (saving) throw Error("Please wait for the current change to finish.");
    // Never submit a stale rename or access change using a newer revision.
    if (
      !directory ||
      (snapshot.revision !== directory.revision && change.action !== "add")
    )
      throw Error(
        "The list changed. Close this dialog and review the latest names before trying again.",
      );
    saving = true;
    generation++;
    for (const { body } of groups) body.inert = true;
    group.status.textContent = "";
    let reload = false;
    try {
      const { inviteUrl, revision, ownerPersonId, people, vendors } =
        await updateTeam(directory, {
          kind: group.kind,
          ...change,
        });
      display({ revision, ownerPersonId, people, vendors });
      window.dispatchEvent(new Event("bs-team-changed"));
      return inviteUrl;
    } catch (error) {
      reload = error.status === 409 || error.uncertain;
      throw error;
    } finally {
      saving = false;
      for (const { body } of groups) body.inert = false;
      if (reload) void refresh();
    }
  }
  const locate = () => {
    const target = groups.find(
      (group) => location.hash === "#" + group.kind,
    )?.root;
    if (!target || target.hidden) return;
    target.open = true;
    requestAnimationFrame(() => target.scrollIntoView());
  };
  window.addEventListener("hashchange", locate);
  window.addEventListener("bs-team-changed", refresh);
  window.addEventListener("focus", refresh);
  locate();
}
