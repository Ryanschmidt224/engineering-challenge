import { requestWorkshop } from "./workshop-ui.js";

// These are view models, never library definitions. In particular, don't give
// a draft a production partId or a stock identity just to get a working link.
export function designRows(space, past, library, controls) {
  const active = past || space;
  const receipts = new Map(
    space.releases.flatMap((r) => r.parts.map((x) => [x.version, x])),
  );
  const released = new Set(past ? past.released : receipts.keys());
  return active.items.flatMap((p) => {
    const published = !p.ref && released.has(p.version);
    if (!library && (p.ref || published)) return [];
    const record = library?.get(
      p.ref || (published && receipts.get(p.version)?.partId),
    );
    const details = p.details || {};
    const draft = !published && !p.ref;
    const id = "development:" + space.id;
    const url = new URLSearchParams({
      view: "development",
      design: space.id,
      draft: p.id,
    });
    if (past) url.set("dev", past.dev);
    const design = new URLSearchParams(url);
    design.delete("draft");
    const parent = !space.collection && !p.root;
    const number = details.part_number;
    const development = {
      draft,
      id: p.id,
      space: space.name,
      design: space.id,
      qty: parent ? p.qty : null,
      material: p.material,
      notes: p.notes,
      revision: draft
        ? "X" + (p.devRevision || 1)
        : published
          ? "A"
          : record
            ? null
            : "—",
      href: "/items.html?" + url,
      ...controls?.(p, published),
    };
    return [
      {
        development,
        projectId: id,
        itemId: p.id,
        part_number: number
          ? number + (draft ? "-Dev" : "")
          : record?.part_number || p.id,
        name: p.name || "Reserved",
        short_name: details.short_name,
        kind: details.kind || record?.kind || "part",
        is_tool: details.is_tool || record?.is_tool,
        is_assembly: !!(
          p.assembly ||
          details.is_assembly ||
          record?.is_assembly ||
          (p.root && active.items.length > 1)
        ),
        revision_level: draft
          ? p.devRevision || 1
          : published
            ? 1
            : record?.revision_level,
        uses: parent
          ? [
              {
                projectId: id,
                projectName: space.name,
                quantity: p.qty,
                unit: "pcs",
                development: "/items.html?" + design,
              },
            ]
          : [],
        owner: record?.owner,
        mfg: record?.mfg,
        balances: record?.balances,
        stock: record?.stock,
        bin: record?.bin,
        manufacturer: record?.manufacturer,
        mpn: record?.mpn,
        coverAttachmentId: record?.coverAttachmentId,
      },
    ];
  });
}
export async function readDrafts(account) {
  const data = await requestWorkshop("/api/development");
  if (account && account !== data.owner)
    throw Error("Sign-in changed. Reload Parts.");
  return data.spaces.flatMap((space) => designRows(space));
}
