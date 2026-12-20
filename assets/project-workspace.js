import { renderDevelopment } from "./project-development.js";
import { libraryReference, savedItemPanel } from "./project-library-panel.js";
import { partVariants } from "./part-variants.js";
import {
  attentionEntryControl,
  attentionSummary,
  flagField,
  mountAttentionSummary,
  revealProjectAttention,
} from "./project-attention.js";
import { buildTestLogSection } from "./project-build-test-log.js";
import { codePartSections } from "./project-code-part.js";
import { manufacturingSection } from "./manufacturing/index.js";
import { hasManufacturingDraft } from "./manufacturing/session.js";
import { beginActivity } from "./activity-feedback.js";
import { initPartPageMode, readControl } from "./part-page-mode.js";
import { projectHome } from "./project-home.js";
import { hasManufacturerFields } from "./project-sourcing.js";
import { projectLabel } from "./project-identity.js";
import { directoryHref, standaloneSource } from "./part-links.js";
import { unplacedContext } from "./part-context.js";
import { systemLabel, itemTypeLabel } from "./system-labels.js";
import { projectCadLinks } from "./project-cad-links.js";
import { projectStatusChoices } from "./project-item-model.js";
import { loadWebsiteSettings } from "./website-settings-client.js";
import { summaryAssembly } from "./project-root-view.js";
import { containerName } from "./project-presentation.js";
import { initSiteHeader, markItemsActive } from "./site-header.js";
import { createProjectClient } from "./project-client.js";
import { node, field } from "./workshop-ui.js";
import { projectSettings } from "./project-settings-editor.js";
import { initSplitPanes } from "./split-panes.js";
import {
  buildFor,
  editItem,
  duplicatePart,
  editRecord,
} from "./project-editors.js";
import { workInstructions as instructionView } from "./instructions/index.js";
import {
  information,
  configurationView,
  recordVersionView,
} from "./project-information.js";
import { createHistoryView, latestHistory } from "./project-history-view.js";
import { draftIdentity } from "./part-release-status.js";
import { showRelease } from "./part-release-view.js";
import { appendReleaseHistory } from "./part-releases.js";
import { appendPartChanges } from "./change-part.js";
import { partRevisions } from "./project-part-history.js";
import {
  archivePlacement,
  renderProjectTree,
  updateTreeStatusMark,
} from "./project-tree-view.js";
import { projectTree } from "./project-tree-model.js";
import { renderProjectBOM } from "./project-bom-view.js";
import { partPicture, photosFor, projectPicture } from "./project-media.js";
import {
  workshopPartEditor,
  workshopSourceView,
} from "./project-workshop-editor.js";
import { projectCatalog } from "./project-catalog.js";
import { projectSummary } from "./project-summary.js";
import { downloadProjectHTML } from "./project-html-export.js";
import { initProjectSignin } from "./project-signin.js";
const button = (...args) => window.BSUI.button(...args);
export function initProjectWorkspace(root = document) {
  const environment = root.querySelector("[data-project-environment]");
  if (environment)
    environment.textContent = [
      "buildingschmidt.com",
      "www.buildingschmidt.com",
    ].includes(location.hostname)
      ? "Private notebook"
      : "Private preview";
  initSiteHeader();
  let needsSignin = false,
    signIn;
  const client = createProjectClient({
      fetcher: async (...args) => {
        const response = await fetch(...args);
        if (response.status === 401) {
          needsSignin = true;
          notify("Your session has expired. Your draft is retained.");
        }
        return response;
      },
    }),
    content = root.querySelector("[data-project-content]"),
    heading = root.querySelector("[data-page-title]"),
    pageActions = root.querySelector("[data-page-actions]"),
    notice = root.querySelector("[data-notice]"),
    dialog = root.querySelector("[data-project-editor]"),
    historyMemos = new Map(),
    collapsedTree = new Set(),
    summaryPhotoState = new Map();
  let projectId = null,
    itemId = null,
    partId = null,
    partsView = false,
    occurrenceId = null,
    renderSequence = 0,
    mountedState = null,
    bomSession = null,
    disposePanes = null;
  const notify = (text, extra = null) => {
    notice.replaceChildren(...(text ? [node("span", text)] : []));
    if (extra) notice.append(extra);
    if (needsSignin) notice.append(button("Log in again", () => signIn()));
  };
  signIn = initProjectSignin({
    onSignIn: () => {
      needsSignin = false;
      if (dialog.open)
        notify("Signed in. Your draft is retained. Save again when ready.");
      else void refresh();
    },
    onSignOut: () => {
      needsSignin = true;
      dialog.close();
      void navigate();
    },
  });
  const ctx = () => ({
    client,
    projectId,
    itemId,
    partId,
    partsView,
    occurrenceId,
    dialog,
    notify,
    refresh,
    navigate,
    signIn: () => signIn(),
    openHistory,
    openArchive: () => openHistory("", null, "archive"),
  });
  async function navigate(
    id = null,
    item = null,
    view = "part",
    occurrence = null,
    { attention = null } = {},
  ) {
    const url = new URL(location.href);
    const list = url.searchParams.get("list");
    const keepPart = partsView && id === projectId && item === itemId && item;
    url.search = "";
    if (keepPart) {
      if (partId) url.searchParams.set("partId", partId);
      url.searchParams.set("from", "parts");
      if (list) url.searchParams.set("list", list);
      occurrence ??= occurrenceId;
    }
    if (!keepPart || !partId) {
      if (id) url.searchParams.set("project", id);
      if (item) url.searchParams.set("item", item);
      if (occurrence) url.searchParams.set("occurrence", occurrence);
    }
    if (view !== "part") url.searchParams.set("view", view);
    if (attention) {
      url.searchParams.set("attention", attention);
      if (!item) url.searchParams.set("home", "details");
    }
    history.pushState(null, "", url);
    return refresh({ preview: true });
  }
  const historyKey = () => (partsView ? projectId + "/" + itemId : projectId);
  async function openHistory(
    scope = undefined,
    selected = undefined,
    mode = "history",
  ) {
    if (partsView) scope = itemId;
    const memo = historyMemos.get(historyKey()) || {
      mode: "history",
      scope: "",
      type: "all",
      q: "",
      entries: [],
      cursor: null,
      selected: null,
      scroll: 0,
    };
    if (
      (scope !== undefined && scope !== memo.scope) ||
      (mode !== undefined && mode !== memo.mode)
    ) {
      memo.entries = [];
      memo.cursor = null;
      memo.scroll = 0;
      memo.pageScroll = 0;
      memo.selected = null;
      memo.detailOpen = false;
    }
    if (scope !== undefined) memo.scope = scope;
    if (mode !== undefined) memo.mode = mode;
    if (selected !== undefined) {
      memo.selected = selected;
      memo.detailOpen = !!selected;
      if (selected) {
        memo.type = "all";
        memo.q = "";
      }
    }
    historyMemos.set(historyKey(), memo);
    return navigate(projectId, memo.scope || null, "history");
  }
  async function action(
    path,
    data = {},
    message = "Saved.",
    method = "POST",
    after = null,
  ) {
    const finishActivity = beginActivity(content, "Saving project…");
    try {
      await client.write(projectId, path, method, data);
      if ((await refresh()) === false) {
        notify(
          "Saved, but the page could not refresh. Retry the same action to reload it.",
        );
        return;
      }
      client.acknowledge(projectId);
      notify(message, after);
    } catch (error) {
      notify(error.message);
    } finally {
      finishActivity();
    }
  }
  function revisionsHistory() {
    return window.BSUI.section({
      title: "Revisions / History",
      role: "revisions-history",
    });
  }
  async function renderPart(
    container,
    id,
    { placement = null, summary = false, historyPanel = null } = {},
  ) {
    const sequence = renderSequence,
      state = client.state,
      item = state.items.find((row) => row.id === id),
      occ =
        state.occurrences.find(
          (row) =>
            row.item_id === id &&
            (placement || occurrenceId
              ? row.id === (placement || occurrenceId)
              : row.removed_at === null),
        ) ||
        (partsView &&
        partId &&
        item &&
        !state.occurrences.some((row) => row.item_id === id)
          ? unplacedContext(id)
          : null);
    if (!item || !occ) {
      container.append(
        node(
          "p",
          partsView
            ? "This item is unavailable. Return to All items to find the current record."
            : "Choose an item from the feature tree, or find removed work in History.",
        ),
      );
      return;
    }
    const context = { ...ctx(), itemId: item.id, occurrenceId: occ.id };
    const reference = libraryReference(context, item);
    // A retired placement remains a historical snapshot. Its shared
    // definition can still be edited from Parts after the last use is gone.
    if (occ.removed_at !== null && !(partsView && reference.source?.detached)) {
      container.append(...savedItemPanel(context, item, reference));
      return;
    }
    const buildControls = node("div", "", "project-build-controls");
    const attentionHeading = node("div", "", "project-part-attention-heading");
    if (!summary && !partsView) {
      buildControls.dataset.attentionTarget = "placement:" + occ.id;
      buildControls.tabIndex = -1;
      let buildBusy = false;
      const status = field(
        "Status",
        occ.build_status,
        (value) => updateBuild({ build_status: value }),
        { options: projectStatusChoices },
      );
      const statusSelect = readControl(status.querySelector("select"));
      buildControls.append(status);
      const attentionArea = node("div", "", "project-placement-attention");
      attentionArea.dataset.pageEdit = "";
      function renderAttention() {
        const attention = attentionEntryControl(
          {
            ...context,
            refresh: async () => true,
          },
          {
            title: "Build status",
            note: occ.attention_note || "",
            active: !!occ.attention,
            maxLength: 2500,
            target: buildControls.dataset.attentionTarget,
            save: (note, token) =>
              updateBuild(
                {
                  attention: Boolean(note),
                  attention_note: note || occ.attention_note,
                },
                token,
              ),
          },
        );
        attentionArea.replaceChildren(attention);
        attentionHeading.replaceChildren();
        const flag = attentionSummary(context, containerName(item));
        if (flag) attentionHeading.append(flag);
      }
      renderAttention();
      async function updateBuild(patch, expectedRevision) {
        if (buildBusy) return false;
        buildBusy = true;
        const controls = buildControls.querySelectorAll(
          "input,select,textarea,button",
        );
        for (const control of controls) control.disabled = true;
        const quantityChanged = Object.hasOwn(patch, "quantity");
        const statusChanged = Object.hasOwn(patch, "build_status");
        const finish = quantityChanged
          ? null
          : beginActivity(
              buildControls,
              statusChanged ? "Saving status…" : "Saving attention…",
            );
        try {
          const currentState = client.state;
          const current = currentState.occurrences.find(
            (row) => row.id === occ.id,
          );
          const build = { ...buildFor(current), ...patch };
          const path = "/occurrences/" + occ.id;
          const previousRevision = currentState.project.revision;
          if (quantityChanged) {
            await action(path, { build }, "Build information saved.", "PATCH");
            return true;
          }
          const { revision } = await client.write(
            context.projectId,
            path,
            "PATCH",
            { build },
            expectedRevision ?? previousRevision,
          );
          const saved = {
            build_status: build.build_status,
            attention: Number(build.attention),
            attention_note: build.attention_note,
          };
          Object.assign(occ, saved);
          if (
            client.state === currentState &&
            currentState.project.revision === revision
          ) {
            Object.assign(current, saved);
            if (statusChanged) {
              const mark = content.querySelector(
                '[data-occurrence-id="' +
                  CSS.escape(occ.id) +
                  '"] .ui-status-mark',
              );
              updateTreeStatusMark(mark, occ.build_status);
            } else {
              replaceTree();
              renderAttention();
            }
            buildControls.dispatchEvent(
              new CustomEvent("placement-build-saved", {
                detail: { previousRevision, revision },
              }),
            );
          }
          client.acknowledge(context.projectId);
          notify(statusChanged ? "Status saved." : "Attention saved.");
          return true;
        } catch (error) {
          statusSelect.value = occ.build_status;
          if (expectedRevision !== undefined) throw error;
          notify(error.message);
          return false;
        } finally {
          finish?.();
          buildBusy = false;
          for (const control of controls) control.disabled = false;
        }
      }
      if (item.kind !== "code") {
        const quantity = field("Quantity", occ.quantity, () => {}, {
          type: "number",
        });
        quantity.dataset.pageEdit = "";
        quantity.querySelector("input").onchange = (event) =>
          updateBuild({
            quantity:
              event.target.value === "" ? null : Number(event.target.value),
          });
        buildControls.append(quantity);
      }
      buildControls.append(attentionArea);
    }
    if (!summary && reference.pin) {
      buildControls.prepend(attentionHeading);
      const read = node("div", "", "project-build-read");
      read.append(
        node(
          "p",
          systemLabel(occ.build_status) +
            (item.kind === "code" ? "" : " · " + occ.quantity + " " + occ.unit),
        ),
      );
      buildControls.append(read);
      container.append(
        ...savedItemPanel(context, item, reference, buildControls),
      );
      if (item.kind === "part")
        container.append(
          manufacturingSection(
            context,
            item,
            occ,
            state.selections.find((row) => row.id === item.id),
          ),
        );
      container.append(buildTestLogSection(context));
      initPartPageMode(container, pageActions, context);
      return;
    }
    if (!summary && item.kind === "code") {
      pageActions.append(reference.usage);
      buildControls.prepend(attentionHeading);
      container.append(...codePartSections(context, item, buildControls));
      const legacy = window.BSUI.section({
        title: "Earlier part details",
        role: "code-legacy",
      });
      if (
        item.fields.description ||
        item.fields.acceptance ||
        item.fields.specs?.length
      )
        legacy.body.append(
          configurationView({ snapshot: { item } }, "Saved details", {
            includeBuild: false,
            includeCadLinks: false,
          }),
        );
      if (photosFor(state, item.id).length)
        legacy.body.append(partPicture(context, item));
      if (item.fields.cad_links?.length || item.fields.cad_note)
        legacy.body.append(projectCadLinks(context, item));
      if (
        state.steps.some((step) => step.item_id === item.id && !step.retired_at)
      )
        legacy.body.append(
          instructionView(context, item, (recordId) =>
            revealProjectAttention(container, "build-test:" + recordId),
          ).root,
        );
      container.append(buildTestLogSection(context));
      if (legacy.body.children.length) container.append(legacy.root);
      initPartPageMode(container, pageActions, context);
      return appendPartHistory(container, item, context, {
        summary,
        historyPanel,
        sequence,
      });
    }
    const readBuild = node("div", "", "project-build-read");
    if (summary)
      readBuild.append(node("p", "Status: " + systemLabel(occ.build_status)));
    readBuild.append(node("p", "Quantity: " + occ.quantity + " " + occ.unit));
    if (summary) {
      readBuild.dataset.attentionTarget = "placement:" + occ.id;
      readBuild.tabIndex = -1;
      const flag = attentionSummary(context, containerName(item));
      if (flag) attentionHeading.append(flag);
    }
    const panels = summary
      ? container
      : node("div", "", "project-part-panels project-stack");
    if (!summary) {
      const picture = partPicture(context, item);
      const overview = node("section", "", "project-part-overview"),
        identity = node("div", "", "project-part-identity");
      const nameLine = node("div", "", "project-part-name");
      nameLine.append(
        node("h2", containerName(item), "project-part-title"),
        draftIdentity(context, item),
      );
      nameLine.append(reference.usage);
      identity.append(nameLine);
      if (item.short_name && item.short_name !== item.name)
        identity.append(node("p", item.name, "project-part-subtitle"));
      const headerBody = node("div", "", "project-part-header-body");
      headerBody.append(identity);
      identity.prepend(attentionHeading);
      overview.append(headerBody);
      container.append(overview);
      if (!partsView) {
        const placementTree = projectTree(state.items, state.occurrences),
          shared = state.occurrences.filter(
            (row) => row.item_id === item.id && placementTree.active(row),
          );
        identity.append(
          node(
            "p",
            state.project.name +
              " / " +
              placementTree
                .path(occ)
                .map((row) => row.name)
                .join(" / "),
            "muted",
          ),
        );
        if (shared.length > 1)
          identity.append(
            node(
              "p",
              "This part has " +
                shared.length +
                " active placements. Engineering details are shared; quantity and status belong to this location.",
            ),
          );
        buildControls.append(readBuild);
        headerBody.append(buildControls);
      }
      panels.append(picture);
      container.append(panels);
    } else container.append(attentionHeading, readBuild);
    const details = window.BSUI.section({
        title: "Part details",
        role: "details",
        open: summary,
      }),
      duplicate = button("Duplicate part", () =>
        duplicatePart(context, item, occ),
      );
    details.root.classList.add("project-part-details");
    const flagDetail = (key, label, row) => {
      row.body.classList.add("project-field-with-flag");
      flagField(context, "details", key, label, row.root, row.body);
    };
    mountAttentionSummary(context, details);
    const selected = state.selections.some((row) => row.id === item.id),
      copy = node("a", "Copy to Workshop", "ui-button");
    copy.dataset.pageEdit = "";
    copy.title = "Create an independent Workshop product from this part.";
    copy.href =
      "workshop.html?" +
      new URLSearchParams({
        copyEngineProject: projectId,
        copyPart: item.id,
        returnProject: location.pathname + location.search,
      });
    const remove = button("Remove from project", () =>
      archivePlacement(context, item, remove),
    );
    if (!reference.pin)
      window.BSUI.sectionActions(details.body, {
        primary: button("Edit part details", () =>
          editItem(context, item, occ),
        ),
        secondary: [
          ...(!partsView && !summary ? [remove] : []),
          ...(!partsView && !item.is_assembly ? [duplicate] : []),
          ...(selected
            ? [
                button("Change Workshop selection", () =>
                  workshopPartEditor(context, { item }),
                ),
              ]
            : item.kind === "part" && !item.is_assembly
              ? [copy]
              : []),
          ...(reference.membership ? [reference.membership] : []),
        ],
      });
    details.body.append(
      information(
        "Part identity",
        [
          ["Item type", itemTypeLabel(item), "item-type"],
          ["Part Name (Generic)", containerName(item), "generic-name"],
          ["Part number", item.part_number, "part-number"],
          ["Purpose (optional)", item.fields.purpose, "purpose"],
        ],
        flagDetail,
      ),
      configurationView(
        {
          snapshot: {
            item,
            occurrence: { ...occ, root: { name: state.project.name } },
          },
        },
        "Part details",
        {
          includeBuild: false,
          includeContainer: false,
          includeCadLinks: false,
          flag: flagDetail,
          includeManufacturer: hasManufacturerFields(
            item,
            state.selections.find((row) => row.id === item.id),
          ),
        },
      ),
    );
    if (!summary) partVariants(context, item, details, reference);
    panels.append(details.root);
    const source = workshopSourceView(context, item);

    if (!summary)
      container.append(
        manufacturingSection(
          context,
          item,
          occ,
          state.selections.find((row) => row.id === item.id),
        ),
      );
    const instructions = instructionView(context, item, (recordId) =>
        revealProjectAttention(container, "build-test:" + recordId),
      ),
      log = buildTestLogSection(context, instructions.draftFromLog);
    container.append(instructions.root, log);
    if (!summary) container.append(projectCadLinks(context, item));
    if (source) container.append(source);
    if (!summary) initPartPageMode(container, pageActions, context);
    return appendPartHistory(container, item, context, {
      summary,
      historyPanel,
      sequence,
    });
  }
  async function appendPartHistory(
    container,
    item,
    context,
    { summary, historyPanel, sequence },
  ) {
    const history = window.BSUI.section({
      title: summary ? "Assembly history" : "History",
      role: "item-history",
    });
    window.BSUI.sectionActions(history.body, {
      primary: button("Add entry", () => editRecord(context)),
      secondary: [
        readControl(button("View all history", () => openHistory(item.id))),
      ],
    });
    const panel = historyPanel || revisionsHistory();
    appendPartChanges(context, item, panel);
    appendReleaseHistory(context, item, panel);
    panel.body.append(history.root);
    if (!historyPanel) container.append(panel.root);
    panel.body.append(
      await partRevisions(context, item, {
        title: summary ? "Assembly revisions" : "Revisions",
        lazy: true,
      }),
    );
    const loadHistory = async () => {
      try {
        const count = await latestHistory(context, history.body);
        if (sequence === renderSequence) history.setCount(count);
        return true;
      } catch (error) {
        if (sequence === renderSequence) notify(error.message);
        return false;
      }
    };
    {
      let loaded = false,
        busy = false;
      history.root.addEventListener("toggle", async () => {
        if (!history.root.open || loaded || busy) return;
        busy = true;
        loaded = await loadHistory();
        busy = false;
      });
    }
  }
  function releaseWorkspace() {
    disposePanes?.();
    disposePanes = null;
    mountedState = null;
  }
  async function projectList() {
    markItemsActive(false);
    releaseWorkspace();
    const pendingDirectory = Promise.all([
      client.request(""),
      loadWebsiteSettings(),
    ]);
    pendingDirectory.catch(() => {});
    const create = button(
      "New project",
      () => projectSettings(ctx(), { create: true }),
      { variant: "primary" },
    );
    heading.textContent = "Projects";
    pageActions.replaceChildren();
    const area = node("div", "", "project-stack");
    content.replaceChildren(area);
    const sequence = renderSequence,
      loading = node("div", "", "ui-directory-toolbar");
    create.disabled = true;
    loading.append(create, node("p", "Loading projects…", "muted"));
    area.append(loading);
    const [{ projects }] = await pendingDirectory;
    if (sequence !== renderSequence) return;
    create.disabled = false;
    area.replaceChildren(projectCatalog(ctx(), projects, create));
  }
  function replaceTree() {
    const previous = content.querySelector(".project-tree");
    if (!previous || previous.dataset.projectId !== projectId) return;
    const scroll = previous.scrollTop,
      view = new URL(location.href).searchParams.get("view") || "part",
      next = workspaceTree(view);
    previous.replaceWith(next);
    next.scrollTop = scroll;
  }
  function workspaceTree(view) {
    return renderProjectTree(ctx(), {
      selectedOccurrence: occurrenceId,
      summarySelected: !itemId && view === "part",
      collapsed: collapsedTree,
    });
  }
  function sidebarButton() {
    const toggle = button(
      "Feature tree & pages",
      () => {
        const open = toggle.getAttribute("aria-expanded") === "true";
        toggle.setAttribute("aria-expanded", String(!open));
      },
      { className: "project-sidebar-button" },
    );
    toggle.setAttribute("aria-expanded", "false");
    toggle.append(node("span"));
    return toggle;
  }
  async function showWorkspace(state, sequence, url) {
    partsView =
      !!state.librarySpace ||
      url.searchParams.has("partId") ||
      (!!itemId && url.searchParams.get("from") === "parts");
    markItemsActive(partsView);
    if (partsView && itemId) {
      const source = standaloneSource(state, itemId, url);
      if (source === null) return;
      partId = source?.partId || null;
      if (source?.occurrenceId) occurrenceId = source.occurrenceId;
    }
    if (itemId && !occurrenceId)
      occurrenceId =
        state.occurrences.find(
          (row) => row.item_id === itemId && row.removed_at === null,
        )?.id || null;
    heading.textContent = partsView
      ? "Parts"
      : projectLabel(state.project) +
        (state.project.archived_at ? " · Archived" : "");
    if (partsView) {
      releaseWorkspace();
      const item = state.items.find((row) => row.id === itemId);
      document.title =
        (item ? item.part_number + " — " + item.name : "Parts") +
        " — Building Schmidt";
      const main = node("div", "", "project-main project-stack");
      const allItems = node("a", "All items", "ui-button");
      allItems.href = directoryHref(url.searchParams);
      pageActions.replaceChildren(allItems);
      content.replaceChildren(main);
      if (item && url.searchParams.has("release"))
        return showRelease(
          ctx(),
          item,
          main,
          pageActions,
          url.searchParams.get("release"),
        );
      if (url.searchParams.get("view") === "history") {
        const memo = historyMemos.get(historyKey()) || {
          mode: "history",
          scope: itemId || "",
          type: "all",
          q: "",
          entries: [],
          cursor: null,
          selected: null,
        };
        historyMemos.set(historyKey(), memo);
        if (itemId)
          pageActions.append(
            button("Back to item", () => navigate(projectId, itemId)),
          );
        main.append(createHistoryView(ctx(), memo));
      } else if (itemId) await renderPart(main, itemId);
      else location.replace("/items.html");
      return;
    }
    const exportLink = node("a", "Export project", "ui-button");
    exportLink.href = "/api/project-engine/projects/" + projectId + "/export";
    const exportHTML = button("Export readable HTML", async () => {
      const id = projectId;
      exportHTML.disabled = true;
      try {
        await downloadProjectHTML(id);
        notify(
          "Readable HTML exported. Keep a .bsproject export for recovery.",
        );
      } catch (error) {
        notify(error.message);
      } finally {
        exportHTML.disabled = false;
      }
    });
    const view = url.searchParams.get("view") || "part",
      pages = node("nav", "", "project-navigation ui-navigation-list");
    pages.setAttribute("aria-label", "Project pages");
    const summary = button("Project details", () => navigate(projectId)),
      bom = button("Open BOM", () => navigate(projectId, null, "bom")),
      historyButton = button("Project history", () => openHistory()),
      settings = button("Project settings", () =>
        navigate(projectId, null, "settings"),
      );
    for (const [control, selected] of [
      [summary, !itemId && view === "part"],
      [bom, view === "bom" || view === "parts"],
      [historyButton, view === "history"],
      [settings, view === "settings"],
    ])
      if (selected) control.setAttribute("aria-current", "page");
    pages.append(summary, bom, historyButton, settings);
    pageActions.replaceChildren(
      button("All projects", () => navigate()),
      ...(["history", "bom", "parts", "settings"].includes(view)
        ? [button("Back to build", () => navigate(projectId))]
        : []),
    );
    const previousTree = content.querySelector(".project-tree"),
      sameProject = previousTree?.dataset.projectId === projectId,
      toggle = sameProject
        ? content.querySelector(".project-sidebar-button")
        : sidebarButton(),
      main = node("div", "", "project-main project-stack");
    if (previousTree && mountedState === state) {
      // The tree handlers belong to this snapshot. Keep the mounted rows,
      // their scroll position and the splitter when only the selection changed.
      previousTree.bsSelectCurrent(occurrenceId, !itemId && view === "part");
      content.querySelector(".project-navigation").replaceWith(pages);
      content.querySelector(".project-main").replaceWith(main);
    } else {
      const treeScroll = sameProject ? previousTree.scrollTop : 0;
      releaseWorkspace();
      const panes = node("div", "", "project-panes"),
        sidebar = node("aside", "", "project-sidebar"),
        tree = workspaceTree(view);
      sidebar.append(tree, pages);
      panes.append(toggle, sidebar, main);
      content.replaceChildren(panes);
      mountedState = state;
      disposePanes = initSplitPanes(panes, {
        key: "project-workspace",
        panes: [
          { key: "tree", selector: ".project-sidebar", name: "feature tree" },
        ],
      });
      toggle.setAttribute("aria-controls", sidebar.id);
      tree.scrollTop = treeScroll;
    }
    toggle.lastElementChild.textContent =
      (view === "part" &&
        itemId &&
        state.items.find((item) => item.id === itemId)?.part_number) ||
      pages.querySelector("[aria-current]")?.textContent ||
      "";
    if (view === "history") {
      const memo = historyMemos.get(projectId) || {
        mode: "history",
        scope: itemId || "",
        type: "all",
        q: "",
        entries: [],
        cursor: null,
        selected: null,
        scroll: 0,
      };
      historyMemos.set(projectId, memo);
      main.append(createHistoryView(ctx(), memo));
      return;
    }
    if (["development", "development-tests"].includes(view)) {
      await renderDevelopment(ctx(), main, view === "development-tests");
      return;
    }
    if (view === "settings") {
      projectSettings(ctx(), { mount: main });
      const exports = node("section", "", "project-stack");
      exports.append(
        node("h3", "Export project"),
        node(
          "p",
          "Download a project backup for recovery, or readable HTML for viewing outside the website.",
          "muted",
        ),
      );
      const actions = node("div", "", "ui-actions");
      actions.append(exportLink, exportHTML);
      exports.append(actions);
      main.append(exports);
      return;
    }
    // Old Parts Management links open the same table with non-materials included.
    if (view === "bom" || view === "parts") {
      const scope = view === "bom" ? occurrenceId : null;
      const key = [projectId, view, scope].join("/");
      if (bomSession?.key !== key)
        bomSession = { key, scope: view === "parts" ? "all" : "bom" };
      renderProjectBOM(ctx(), main, scope, bomSession);
      return;
    }
    if (itemId) await renderPart(main, itemId);
    else {
      await projectHome(ctx(), main, pageActions, (area) =>
        renderProjectDetails(area, state, sequence),
      );
    }
  }
  async function renderProjectDetails(main, state, sequence) {
    const rootAssembly = summaryAssembly(
        projectTree(state.items, state.occurrences),
      ),
      photos = window.BSUI.section({
        title: "Project photos",
        role: "summary-photos",
        open: summaryPhotoState.get(projectId) ?? true,
      }),
      picture = projectPicture(ctx(), {
        assembly: rootAssembly?.item,
        gallery: true,
      });
    const photoProjectId = projectId;
    photos.root.addEventListener("toggle", () =>
      summaryPhotoState.set(photoProjectId, photos.root.open),
    );
    photos.root.classList.add("project-summary-overview");
    photos.body.append(picture);
    mountAttentionSummary(ctx(), photos, { prepare: picture.bsRevealPhoto });
    main.append(photos.root, projectSummary(ctx()), projectCadLinks(ctx()));
    const historyPanel = revisionsHistory();
    if (rootAssembly) {
      const assembly = window.BSUI.section({
        title: "Top assembly · " + rootAssembly.item.part_number,
        role: "summary-assembly",
        open: true,
      });
      main.append(assembly.root);
      await renderPart(assembly.body, rootAssembly.item.id, {
        placement: rootAssembly.occurrence.id,
        summary: true,
        historyPanel,
      });
    }
    const history = window.BSUI.section({
        title: "Project history",
        role: "project-history",
      }),
      archived = state.occurrences.filter((row) => row.removed_at !== null),
      folder = window.BSUI.section({
        title: "Archive",
        role: "archive-folder",
        count:
          archived.length + state.steps.filter((row) => row.retired_at).length,
      });
    folder.body.append(
      button("Open Archive", () => openHistory("", null, "archive")),
    );
    history.body.append(folder.root);
    historyPanel.body.append(history.root);
    main.append(historyPanel.root);
  }

  function revealLinkedRecord(state, url) {
    const recordId = url.searchParams.get("record"),
      record = state.records.find(
        (row) => row.id === recordId && row.item_id === itemId,
      );
    if (!record) return;
    let entry = content.querySelector(
      '[data-record-id="' + CSS.escape(recordId) + '"]',
    );
    if (!entry) {
      const section = window.BSUI.section({
          title: record.title || "Linked record",
          role: "linked-record",
          open: true,
        }),
        files = state.file_links
          .filter((link) => link.record_id === record.id && link.active)
          .map((link) => link.file_id);
      section.body.append(
        recordVersionView(
          ctx(),
          { ...record, fileIds: files },
          "Record",
          state.files,
          { onEdit: () => editRecord(ctx(), { record }) },
        ),
      );
      (content.querySelector(".project-main") || content).prepend(section.root);
      entry = section.root;
    }
    for (
      let parent = entry;
      parent && parent !== content;
      parent = parent.parentElement
    )
      if (parent.tagName === "DETAILS") parent.open = true;
    entry.scrollIntoView({ block: "nearest" });
  }
  async function refresh({ preview = false } = {}) {
    const sequence = ++renderSequence,
      url = new URL(location.href);
    if (!["bom", "parts"].includes(url.searchParams.get("view")))
      bomSession = null;
    partId = url.searchParams.get("partId");
    projectId = partId === null ? url.searchParams.get("project") : null;
    itemId = partId === null ? url.searchParams.get("item") : null;
    partsView =
      partId !== null || (!!itemId && url.searchParams.get("from") === "parts");
    document.title = (partsView ? "Parts" : "Projects") + " — Building Schmidt";
    if (partsView) {
      markItemsActive(true);
      heading.textContent = "Parts";
    }
    occurrenceId = partId === null ? url.searchParams.get("occurrence") : null;
    // A selection or browser navigation returns the phone to the content.
    // Keep the tree open for in-place actions such as moving a row.
    const toggle = content.querySelector(".project-sidebar-button");
    if (preview && toggle?.getAttribute("aria-expanded") === "true") {
      toggle.setAttribute("aria-expanded", "false");
      if (toggle.offsetWidth) {
        toggle.focus({ preventScroll: true });
        toggle.scrollIntoView({ block: "nearest" });
      }
    }
    const finishActivity = beginActivity(
      content.parentElement,
      partsView ? "Loading item…" : "Loading projects…",
    );
    try {
      if (partId !== null) {
        const target = await client.resolvePart(partId);
        if (sequence !== renderSequence) return;
        ({ projectId, itemId, occurrenceId } = target);
      }
      if (!projectId) {
        await projectList();
        return;
      }
      const sameProject = mountedState?.project.id === projectId,
        cached =
          preview &&
          sameProject &&
          !needsSignin &&
          client.cachedProject(projectId);
      if (cached) notify("Refreshing project…");
      const [state] = await Promise.all([
        client.load(projectId, { revalidate: !!cached }),
        cached && showWorkspace(cached, sequence, url),
        // Settings also refresh on save, focus, visibility and cross-tab edits.
        !sameProject && loadWebsiteSettings(),
      ]);
      if (sequence !== renderSequence || state !== client.state) return;
      if (notice.textContent === "Refreshing project…") notify("");
      if (state !== cached) await showWorkspace(state, sequence, url);
      if (partsView && url.searchParams.has("release")) return;
      revealLinkedRecord(state, url);
      revealProjectAttention(content, url.searchParams.get("attention"));
    } catch (error) {
      if (sequence !== renderSequence) return false;
      notify(
        error.status === 401
          ? "Sign in with your owner account to open Projects."
          : error.message,
      );
      releaseWorkspace();
      content.replaceChildren(
        node(
          "p",
          error.status === 401
            ? "Sign in through Account on this page."
            : partsView
              ? "This part could not be loaded."
              : "Projects could not be loaded.",
        ),
        button(
          error.status === 401 ? "Sign in" : "Try again",
          error.status === 401 ? () => signIn() : () => refresh(),
        ),
      );
      return false;
    } finally {
      finishActivity();
    }
  }
  addEventListener("popstate", () => void refresh({ preview: true }));
  addEventListener("beforeunload", (event) => {
    if (dialog.open || hasManufacturingDraft(client)) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  void refresh();
}
