import { validId, validateFamilyValues } from "../../assets/family-model.js";
import { dbRows, initializeWorkshop } from "./workshop-db.js";
import { canonicalJSON, CommandConflict, sha256 } from "./project-command.js";
import {
  ownedProjectFilter,
  ProjectNotFound,
  statement,
  text,
  uuid,
} from "./project-state.js";

const changed = () =>
  new CommandConflict(
    "Workshop membership or the item changed. Reload All items and review the listing.",
  );
const activeFamily =
  "EXISTS(SELECT 1 FROM workshop_families WHERE id=? AND revision=? AND archived=0)";

async function newProduct(db, details, setup) {
  if ((details.kind ?? "part") !== "part" || details.is_assembly)
    throw Error("Choose a part or tool to include in Workshop.");
  if (!validId(setup?.familyId)) throw Error("Choose a Workshop family.");
  const family = await statement(
    db,
    "SELECT revision FROM workshop_families WHERE id=? AND archived=0",
    setup.familyId,
  ).first();
  if (!family || setup.expectedFamilyRevision !== family.revision)
    throw new CommandConflict(
      "The Workshop family changed. Refresh families and review the specifications.",
    );
  const fields = await dbRows(
    db,
    "SELECT * FROM workshop_fields WHERE family_id=? AND hidden=0 ORDER BY sort_order,id",
    setup.familyId,
  );
  const values = setup.fieldValues === undefined ? {} : setup.fieldValues;
  validateFamilyValues(fields, values);
  const product = {
    id: crypto.randomUUID(),
    family_id: setup.familyId,
    name: text(details.name, 180, "Item name", true),
    manufacturer: text(
      setup.manufacturer ?? details.fields?.manufacturer,
      180,
      "Manufacturer",
    ),
    mpn: text(
      setup.mpn ?? details.fields?.mpn,
      180,
      "Manufacturer part number",
    ),
    part_source: details.fields?.supply === "made" ? "made" : "purchased",
    field_values: JSON.stringify(values),
  };
  return { product, fields, values, familyRevision: family.revision };
}

// Native details are captured when the numbered item is created. Later
// catalog changes never rewrite a saved engineering revision or project pin.
export async function prepareListing(db, details, setup) {
  await initializeWorkshop(db);
  const { product, fields, values, familyRevision } = await newProduct(
    db,
    details,
    setup,
  );
  return {
    details: {
      ...details,
      fields: {
        ...details.fields,
        manufacturer: product.manufacturer,
        mpn: product.mpn,
        specs: fields.map(({ id, label, unit }) => ({
          field_id: id,
          label,
          unit,
          ...(Object.hasOwn(values, id) ? { value: values[id] } : {}),
        })),
      },
    },
    write(writer, itemId, normalized) {
      writer.require(activeFamily, product.family_id, familyRevision);
      writer.addItemListing(itemId, { ...product, name: normalized.name });
      return {
        productId: product.id,
        familyId: product.family_id,
        listed: true,
      };
    },
  };
}

const original = `SELECT i.name,i.kind,i.fields,p.revision,s.family_id AS selectedFamily,
    s.product_id AS selectedProduct,c.id AS linkedProduct
    FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
    LEFT JOIN engine_selections s ON s.project_id=i.project_id AND s.id=i.id
    LEFT JOIN workshop_products c ON c.library_project_id=i.project_id AND c.library_item_id=i.id
    WHERE ${ownedProjectFilter} AND i.id=? AND i.kind='part' AND i.is_assembly=0
    AND NOT EXISTS(SELECT 1 FROM engine_item_links l WHERE l.project_id=i.project_id AND l.item_id=i.id)
    AND EXISTS(SELECT 1 FROM engine_occurrences o WHERE o.project_id=i.project_id AND o.item_id=i.id AND o.removed_at IS NULL)`;

// Changing the catalog is independent of editing a project. A conditional
// receipt and the product change share one D1 transaction. The per-attempt
// token prevents a delayed retry from undoing a subsequent change.
export async function changeMembership(db, ownerId, body) {
  const { operationId, projectId, itemId, expectedRevision, workshop } = body;
  if (
    !uuid(operationId) ||
    !validId(itemId) ||
    (projectId !== null && (!uuid(projectId) || !uuid(itemId)))
  )
    throw Error("Choose an item from All items.");
  await initializeWorkshop(db);
  const hash = await sha256(canonicalJSON(body));
  async function replay() {
    const receipt = await statement(
      db,
      "SELECT request_hash,result FROM workshop_membership_receipts WHERE owner_id=? AND operation_id=?",
      ownerId,
      operationId,
    ).first();
    if (!receipt) return null;
    if (receipt.request_hash !== hash) throw changed();
    return JSON.parse(receipt.result);
  }
  const prior = await replay();
  if (prior) return prior;
  const target = [projectId, ownerId, itemId];
  const item = projectId
    ? await statement(db, original, ...target).first()
    : null;
  if (projectId && !item) throw new ProjectNotFound();
  const productId = item ? item.linkedProduct || item.selectedProduct : itemId;
  const guards = [],
    bindings = [];
  const require = (condition, ...args) => {
    guards.push(condition);
    bindings.push(...args);
  };
  if (item)
    require(`EXISTS(${original} AND p.revision=?)`, ...target, item.revision);
  let write, product;
  const attempt = crypto.randomUUID();
  const gate =
    "EXISTS(SELECT 1 FROM workshop_membership_receipts WHERE owner_id=? AND operation_id=? AND attempt_id=?)";
  const token = [ownerId, operationId, attempt];
  if (productId) {
    if (typeof workshop !== "boolean") throw changed();
    product = await statement(
      db,
      `SELECT w.id,w.family_id,w.revision,w.library_project_id,w.listed FROM workshop_products w
      JOIN workshop_families f ON f.id=w.family_id
      WHERE w.id=? AND w.archived=0 AND f.archived=0
      AND (w.library_project_id IS NULL OR EXISTS(SELECT 1 FROM engine_projects p WHERE p.id=w.library_project_id AND p.owner_id=? AND p.restore_job_id IS NULL))`,
      productId,
      ownerId,
    ).first();
    if (!product || (!item && product.library_project_id))
      throw new ProjectNotFound();
    if (
      expectedRevision !== product.id + ":" + product.revision ||
      !!product.listed === workshop
    )
      throw changed();
    require("EXISTS(SELECT 1 FROM workshop_products w JOIN workshop_families f ON f.id=w.family_id WHERE w.id=? AND w.revision=? AND w.archived=0 AND f.archived=0)", productId, product.revision);
    write = statement(
      db,
      `UPDATE workshop_products SET listed=?,revision=revision+1 WHERE id=? AND ${gate}`,
      Number(workshop),
      productId,
      ...token,
    );
  } else {
    if (
      !item ||
      item.selectedFamily ||
      expectedRevision !== item.revision ||
      typeof workshop !== "object" ||
      !workshop
    )
      throw changed();
    const plan = await newProduct(
      db,
      { ...item, fields: JSON.parse(item.fields) },
      workshop,
    );
    product = plan.product;
    require(activeFamily, product.family_id, plan.familyRevision);
    require("NOT EXISTS(SELECT 1 FROM workshop_products WHERE library_project_id=? AND library_item_id=?)", projectId, itemId);
    write = statement(
      db,
      `INSERT INTO workshop_products (id,family_id,name,manufacturer,mpn,part_source,field_values,library_project_id,library_item_id)
      SELECT ?,?,?,?,?,?,?,?,? WHERE ${gate}`,
      product.id,
      product.family_id,
      product.name,
      product.manufacturer,
      product.mpn,
      product.part_source,
      product.field_values,
      projectId,
      itemId,
      ...token,
    );
  }
  const result = {
    projectId,
    itemId,
    productId: product.id,
    familyId: product.family_id,
    listed: workshop !== false,
  };
  const admit = statement(
    db,
    `INSERT INTO workshop_membership_receipts(owner_id,operation_id,attempt_id,request_hash,result)
    SELECT ?,?,?,?,? WHERE ${guards.join(" AND ")} ON CONFLICT(owner_id,operation_id) DO NOTHING`,
    ...token,
    hash,
    JSON.stringify(result),
    ...bindings,
  );
  const [accepted] = await db.batch([admit, write]);
  if (accepted.meta.changes) return result;
  const retry = await replay();
  if (retry) return retry;
  throw changed();
}
