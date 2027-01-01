import { membershipForm } from "./item-membership.js";
import { catalogOnly } from "./item-directory.js";
import { partLabel } from "./project-presentation.js";
import { itemTypeChoices } from "./system-labels.js";
import { genericPartNameLimit } from "./project-item-model.js";
import { partSourceChoices } from "./project-sourcing.js";
import { manualNumberHint } from "./manual-number-hint.js";
import { projectLibraryChoice } from "./project-library-choice.js";
import { requestResult } from "./request-result.js";
import { node, field, checkbox } from "./workshop-ui.js";

export function newItemForm(
  { edit, endpoint, features, library, workspace, workshop },
  include,
  familyId,
  draft,
) {
  let type = "part",
    chosenType = false,
    name = "",
    generic = "",
    number = "",
    source = include ? "purchased" : "made",
    assignNumber = true;
  function updateLabel() {
    const target = kind.closest("form")?.querySelector('[type="submit"]');
    if (target)
      target.textContent = "Create " + (type === "code" ? "software" : type);
  }
  const kind = field(
      "Type",
      type,
      (value) => {
        type = value;
        updateLabel();
        chosenType = true;
        supply.hidden = type === "code" || type === "document";
        membership.setEligible(!supply.hidden);
      },
      { options: itemTypeChoices },
    ),
    specific = field("Part Name (Specific)", name, (value) => (name = value), {
      required: true,
    }),
    category = field(
      "Part Name (Generic)",
      generic,
      (value) => (generic = value),
    ),
    supply = field("Part source", source, (value) => (source = value), {
      options: partSourceChoices(source, features.purchasing),
    }),
    manual = field("Part number", number, (value) => (number = value)),
    hint = manualNumberHint(manual, endpoint),
    automatic = checkbox("Auto assign part number", true, (value) => {
      assignNumber = value;
      manual.hidden = value;
      manual.querySelector("input").required = !value;
      if (!value) hint.load();
    });
  const membership = membershipForm({
    checked: include,
    familyId,
    onFamily(family) {
      if (chosenType) return;
      type = family.kind === "tool" ? "tool" : "part";
      kind.querySelector("select").value = type;
      updateLabel();
    },
  });
  specific.querySelector("input").maxLength = 180;
  category.querySelector("input").maxLength = genericPartNameLimit;
  manual.querySelector("input").maxLength = draft ? 76 : 80;
  const extra = draft?.controls(manual, automatic) ?? [];
  manual.hidden = true;
  // A lost response must replay the same operation even if the first save
  // has already allocated a number.
  const pending = new Map();
  edit(
    draft?.title ?? "New part",
    "Create part",
    [
      kind,
      specific,
      category,
      supply,
      automatic,
      manual,
      ...extra,
      membership.root,
    ],
    async () => {
      const details = {
        name: name.trim(),
        short_name: generic.trim(),
        ...(assignNumber ? {} : { part_number: number.trim() }),
        kind: type === "tool" ? "part" : type,
        is_tool: type === "tool",
        source: "custom",
        fields:
          type === "code" || type === "document"
            ? {}
            : source === "made"
              ? { supply: "made" }
              : source === "purchased"
                ? { supply: "purchased" }
                : { supply: "purchased", purchase_type: source },
      };
      if (!details.name) throw Error("Part Name (Specific) is required.");
      const listing = membership.value();
      const key = JSON.stringify({ details, assignNumber, listing });
      let body = pending.get(key);
      if (!body) {
        const choice = await projectLibraryChoice(
          draft?.library ?? library(),
          details.name,
        );
        if (!choice) return null;
        if (typeof choice === "object")
          return draft?.reuse ? draft.reuse(choice) : workspace(choice);
        body = {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          details,
          assignNumber,
          ...(listing ? { workshop: listing } : {}),
          ...(choice === "create" ? { confirmDuplicateName: true } : {}),
        };
        pending.set(key, body);
      }
      try {
        if (draft) return await draft.create(body);
        const result = await requestResult(
          endpoint,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              !!(
                value?.itemId &&
                value.projectId &&
                value.occurrenceId &&
                (!listing || (value.productId && value.familyId))
              ),
          },
        );
        return listing ? workshop(result) : workspace(result);
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        if (!assignNumber && problem.status === 409) hint.load(true);
        throw problem;
      }
    },
    draft
      ? (value) => {
          if (typeof value === "string") location.assign(value);
        }
      : undefined,
  );
  updateLabel();
}

export function listingForm({ edit, endpoint, load }, item, checked) {
  const membership = membershipForm({ item, checked }),
    pending = new Map();
  edit(
    "Catalog listing",
    "Save",
    [
      node(
        "legend",
        catalogOnly(item) ? item.name : partLabel(item, item.name),
      ),
      membership.root,
    ],
    async () => {
      const listing = membership.value();
      if (listing === item.workshopListed) return true;
      const key = JSON.stringify(listing);
      if (!pending.has(key)) pending.set(key, crypto.randomUUID());
      const body = {
        operationId: pending.get(key),
        itemId: item.itemId,
        projectId: item.projectId,
        expectedRevision: item.membershipRevision,
        workshop: listing,
      };
      try {
        return await requestResult(
          endpoint,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              value?.itemId === item.itemId &&
              value.projectId === item.projectId &&
              value.listed === !!listing,
          },
        );
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        throw problem;
      }
    },
    load,
  );
}
