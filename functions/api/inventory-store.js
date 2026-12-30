import { requireInventoryTarget } from "./inventory-access.js";
import { reviewDisplacement } from "./schedule-impact.js";
import { guardShipment } from "./rfq-revision.js";
// Every item, purchase order and stock movement belongs to one owner.
// One D1 batch admits a revision and all its rows or none. The command
// receipt and per-attempt gate also protect retries after connection loss.
import { closedJob, freezeOrder } from "./work-order-history.js";
import {
  attachPartKeys,
  guardPartKeys,
  guardWorkshopOwner,
  linkWorkshopOwners,
  partAliasesQuery,
} from "./inventory-parts.js";
import { ownerWrites, guardOwnerDirectory } from "./inventory-owners.js";
import { draftPurchases, projectedBefore } from "./purchase-replenishment.js";
import { draftOutsideOrders } from "./outside-purchasing.js";
import { workspaceFeatures } from "./workspace-features.js";
import { guardTracking } from "./track-parts.js";
import {
  requireInventoryAction,
  salesActions,
  prepareInventoryAction,
  guardInventoryEffects,
} from "./inventory-features.js";
import { reconcileDemand } from "./replenishment.js";
import { reconcileMaterials } from "./work-materials.js";
import { reconcileLocations } from "./stock-locations.js";
import { decorateWork, guardWork } from "./work-holds.js";
import { stockAliasesQuery } from "./inventory-source.js";
import { routeSync } from "./route-sync.js";
import { canonicalJSON, sha256 } from "./project-command.js";
import { statement, uuid } from "./project-state.js";
const schema = [
  `CREATE TABLE IF NOT EXISTS inventory_heads(
   owner_id TEXT PRIMARY KEY,revision TEXT NOT NULL,next_number INTEGER NOT NULL CHECK(next_number>0))`,
  `CREATE TABLE IF NOT EXISTS inventory_records(
   owner_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('items','orders','movements')),
   id TEXT NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),PRIMARY KEY(owner_id,kind,id))`,
  `CREATE TABLE IF NOT EXISTS inventory_commands(
   owner_id TEXT NOT NULL,operation_id TEXT NOT NULL,attempt_id TEXT NOT NULL,
   request_hash TEXT NOT NULL,result TEXT NOT NULL CHECK(json_valid(result)),created_at TEXT NOT NULL,
   PRIMARY KEY(owner_id,operation_id))`,
];
const initial = "empty-v1";
// Keep the original inventory_records kind constraint intact on deployed
// databases. Routes share the ledger revision and its transaction gate.
const routeSchema = `CREATE TABLE IF NOT EXISTS inventory_routes(
  owner_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('templates','batches')),
  id TEXT NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),PRIMARY KEY(owner_id,kind,id))`;
// A work order is a production run with its own routing snapshot. Store
// these in the existing route ledger so old databases, the part-reference
// guard, backups and the stock transaction share their existing boundaries.
// Dispatch by record type before any legacy batch handler sees a row.
// Typed records keep stock, outbound commitments and their automatic work
// orders in the same transaction, including on pre-upgrade installations.
const routed = new Map([
  ["workOrder", "workOrders"],
  // Plans generate demand but are never executable tasks. A release creates
  // its own numbered job and closes the plan inside the same ledger write.
  ["plannedWorkOrder", "plannedOrders"],
  ["customerOrder", "customerOrders"],
  ["salesQuote", "quotes"],
  ["vendorRequest", "rfqs"],
  ["salesConfiguration", "configurations"],
  ["salesInvoice", "invoices"],
  ["manufacturingOwner", "manufacturingOwners"],
  ["reorderMaterial", "reorderMaterials"],
  ["replenishment", "replenishment"],
]);
const routeKinds = ["templates", "batches", ...routed.values()];
const kinds = ["items", "orders", "movements", ...routeKinds];
// Inspect the ledger and optional aliases together. A read must work before
// either Workshop or Projects is installed, without upgrading either one.
async function inventoryTables(db) {
  const [tables, columns] = await db.batch([
    db.prepare(
      "SELECT name FROM sqlite_master WHERE (type='table' AND name IN ('inventory_heads','inventory_routes')) OR (type IN ('table','view') AND name IN ('engine_item_links','engine_part_keys'))",
    ),
    db.prepare("PRAGMA table_info(workshop_products)"),
  ]);
  const present = new Set(tables.results.map((row) => row.name));
  return {
    installed: present.has("inventory_heads"),
    routes: present.has("inventory_routes"),
    partKeys: present.has("engine_part_keys"),
    aliases:
      present.has("engine_item_links") &&
      columns.results.some((column) => column.name === "library_item_id"),
  };
}
const unavailable = () =>
  Object.assign(
    Error(
      "Inventory changed. Refresh and review the latest counts before trying again.",
    ),
    { status: 409 },
  );
// Search needs identities and display labels only. Project the allowlist
// inside D1 in a single pass per ledger, so even a long work history does not
// pull instructions, file references, prices or supplier invitations into memory.
export async function searchInventory(db, { ownerId, directory }) {
  const [tables, flags] = await Promise.all([
    inventoryTables(db),
    workspaceFeatures(db),
  ]);
  const names = (entries) =>
    entries.filter((entry) => !entry.archived).map(({ name }) => ({ name }));
  const result = {
    items: [],
    orders: [],
    workOrders: [],
    rfqs: [],
    customerOrders: [],
    quotes: [],
    invoices: [],
    team: {
      people: flags.team ? names(directory.people) : [],
      vendors: flags.purchasing ? names(directory.vendors) : [],
    },
  };
  if (!tables.installed) return result;
  const sales = flags.production && flags.inventory;
  const queries = [];
  // All field names and paths below are constants. No search text is sent
  // to the server, and the owner comes only from the authenticated session.
  function project(table, type, groups) {
    const cases = [];
    const kinds = [];
    for (const [kind, fields] of Object.entries(groups)) {
      if (!fields) continue;
      const [keys, extra = ""] = fields;
      const columns = keys
        .split(" ")
        .map((key) => `'${key}',json_extract(payload,'$.${key}')`);
      kinds.push(`'${kind}'`);
      cases.push(
        `WHEN '${kind}' THEN json_object('id',id,${columns.join(",")}${extra})`,
      );
    }
    if (!cases.length) return;
    const route = table === "inventory_routes" ? "AND kind='batches'" : "";
    queries.push(
      statement(
        db,
        `SELECT ${type} AS type, CASE ${type} ${cases.join(" ")} END AS summary
       FROM ${table} WHERE owner_id=? ${route} AND ${type} IN (${kinds.join(",")})
       AND EXISTS (SELECT 1 FROM inventory_heads WHERE owner_id=?) ORDER BY rowid DESC`,
        ownerId,
        ownerId,
      ),
    );
  }
  project("inventory_records", "kind", {
    items: flags.inventory && ["sku name location archived"],
    orders: flags.purchasing && ["number vendor buyer"],
  });
  if (tables.routes)
    project("inventory_routes", "json_extract(payload,'$.recordType')", {
      workOrder: flags.production && ["number partNumber partName"],
      customerOrder: sales && [
        "source salesNumber sequence name reference quoteId quoteLineNo sku description",
      ],
      salesInvoice: sales && ["number quoteId customerOrderId stage"],
      salesQuote: sales && [
        "number revision customer rfq reference description",
        ", 'descriptions', (SELECT group_concat(json_extract(value,'$.description'),' ') FROM json_each(payload,'$.lines'))",
      ],
      vendorRequest: sales &&
        flags.purchasing && [
          "number name sku operation",
          ", 'vendorNames', (SELECT group_concat(json_extract(value,'$.name'),' ') FROM json_each(payload,'$.vendors'))",
        ],
    });
  if (queries.length)
    for (const { results } of await db.batch(queries))
      for (const { type, summary } of results)
        if (summary) result[routed.get(type) || type].push(JSON.parse(summary));
  return result;
}

export async function loadInventory(db, ownerId, view = "all", ownerGuard) {
  return readInventory(
    db,
    ownerId,
    view,
    ownerGuard,
    await inventoryTables(db),
  );
}
async function readInventory(db, ownerId, view, ownerGuard, tables) {
  const data = {
    revision: initial,
    nextNumber: 1001,
    items: [],
    orders: [],
    movements: [],
    templates: [],
    batches: [],
    workOrders: [],
    plannedOrders: [],
    customerOrders: [],
    quotes: [],
    rfqs: [],
    configurations: [],
    invoices: [],
    manufacturingOwners: [],
    reorderMaterials: [],
    replenishment: [],
  };
  if (!tables.installed) return data;
  const filter =
    view === "orders" || view === "tasks"
      ? "AND kind='orders'"
      : ["stock", "workflow", "sales", "sourcing"].includes(view)
        ? "AND kind!='movements'"
        : "";
  const withPartKeys = tables.partKeys;
  const withRoutes =
    ["tasks", "workflow", "all", "stock", "sales", "sourcing"].includes(view) &&
    tables.routes;
  const withAliases = !["orders", "tasks"].includes(view) && tables.aliases;
  const [head, records, ...extra] = await db.batch([
    statement(
      db,
      "SELECT revision,next_number FROM inventory_heads WHERE owner_id=?",
      ownerId,
    ),
    statement(
      db,
      "SELECT kind,payload FROM inventory_records WHERE owner_id=? " +
        filter +
        " ORDER BY rowid",
      ownerId,
    ),
    ...(withRoutes
      ? [
          statement(
            db,
            // Only the quantities, source labels and holds of past builds
            // are needed for stock counts. Do not load their instructions.
            (view === "stock"
              ? "SELECT kind,json_remove(payload,'$.operations','$.templates','$.releaseFiles','$.historyNotes') AS payload FROM inventory_routes WHERE owner_id=? "
              : "SELECT kind,payload FROM inventory_routes WHERE owner_id=? ") +
              (view === "stock"
                ? `AND kind='batches' AND json_extract(payload,'$.recordType') IN ('workOrder','plannedWorkOrder','customerOrder','manufacturingOwner')
                   AND ((coalesce(json_extract(payload,'$.completedAt'),'')='' AND coalesce(json_extract(payload,'$.cancelledAt'),'')='')
                     OR json_extract(payload,'$.recordType')='customerOrder'
                     OR json_type(payload,'$.trace')='object'
                     OR json_type(payload,'$.assembly')='object' AND json_array_length(payload,'$.materialHistory')>0) `
                : view === "tasks"
                  ? "AND kind='batches' AND coalesce(json_extract(payload,'$.recordType'),'') NOT IN ('plannedWorkOrder','customerOrder','manufacturingOwner','reorderMaterial','replenishment','vendorRequest','salesQuote','salesInvoice','salesConfiguration') "
                  : view === "workflow"
                    ? "AND coalesce(json_extract(payload,'$.recordType'),'') NOT IN ('salesQuote','salesInvoice','salesConfiguration','vendorRequest') "
                    : view === "sourcing"
                      ? "AND coalesce(json_extract(payload,'$.recordType'),'') NOT IN ('salesQuote','salesInvoice','salesConfiguration') "
                      : view === "sales"
                        ? "AND coalesce(json_extract(payload,'$.recordType'),'')!='vendorRequest' "
                        : "") +
              "ORDER BY rowid",
            ownerId,
          ),
        ]
      : []),
    ...(withAliases ? [stockAliasesQuery(db, ownerId)] : []),
    ...(withPartKeys ? [partAliasesQuery(db, ownerId)] : []),
  ]);
  const routes = withRoutes ? extra.shift() : null;
  const aliases = withAliases ? extra.shift().results : [];
  if (aliases.length)
    data.stockAliases = Object.fromEntries(
      aliases.map(({ ref, product }) => [ref, product]),
    );
  if (withPartKeys)
    data.partAliases = Object.fromEntries(
      extra.shift().results.map(({ ref, part_id }) => [ref, part_id]),
    );
  const saved = head.results[0];
  if (saved) {
    data.revision = saved.revision;
    data.nextNumber = saved.next_number;
    for (const { kind, payload } of [
      ...records.results,
      ...(routes?.results || []),
    ]) {
      const row = JSON.parse(payload);
      if (view === "stock" && row.recordType === "workOrder")
        row.operations = [];
      const bucket =
        kind === "batches" && routed.has(row.recordType)
          ? routed.get(row.recordType)
          : kind;
      data[bucket].push(row);
    }
  }
  // Direct orders created before revision checks kept the promise only
  // on the accepted quote. Recover it without writing to historical rows.
  const legacy = data.customerOrders.filter(
    (o) =>
      o.quoteId &&
      !o.serviceOnly &&
      !o.configuration &&
      !Object.hasOwn(o, "releaseId") &&
      o.quantity > o.fulfilled + o.cancelled,
  );
  if (legacy.length) {
    const quotes = new Map(data.quotes.map((q) => [q.id, q]));
    const missing = [
      ...new Set(legacy.map((o) => o.quoteId).filter((id) => !quotes.has(id))),
    ];
    if (missing.length) {
      const found = await statement(
        db,
        `SELECT id,payload FROM inventory_routes WHERE owner_id=? AND kind='batches' AND id IN(SELECT value FROM json_each(?))`,
        ownerId,
        JSON.stringify(missing),
      ).all();
      for (const row of found.results)
        quotes.set(row.id, JSON.parse(row.payload));
    }
    for (const order of legacy) {
      const q = quotes.get(order.quoteId);
      const line = q?.lines
        ? q.lines.find((l) => l.lineNo === order.quoteLineNo)
        : q;
      if (line && line.stockId === order.stockId)
        Object.assign(order, {
          releaseId: line.releaseId || "",
          partRevision: line.partRevision || "",
        });
    }
  }
  // A restored database can assign new rowids in primary-key order.
  // Display the original stock timeline without rewriting its evidence.
  data.movements.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  attachPartKeys(data);
  if (withPartKeys)
    await linkWorkshopOwners(db, ownerId, data.manufacturingOwners, ownerGuard);
  if (view === "tasks") await decorateWork(db, ownerId, data);
  return data;
}
export async function commitInventory(db, identity, body, apply) {
  const { ownerId, userId } = identity;
  const { operationId, expectedRevision, reviewSchedule, ...command } = body;
  if (
    !uuid(operationId) ||
    !(expectedRevision === initial || uuid(expectedRevision))
  )
    throw Object.assign(
      Error("Use the current inventory revision and a unique operation ID."),
      { status: 400 },
    );
  const features = await workspaceFeatures(db);
  requireInventoryAction(features, identity, command);
  let tables = await inventoryTables(db);
  const setup = [];
  if (!tables.installed) {
    if (!identity.admin && !identity.personId)
      throw Object.assign(Error("Order unavailable."), { status: 404 });
    setup.push(...schema);
  }
  if (
    [
      "saveTemplate",
      "startBatch",
      "releaseWorkOrder",
      "recordCustomerOrder",
      "saveQuote",
      "rfq",
      "saveConfiguration",
      "setManufacturingOwners",
      "setManufacturingOwner",
      "setReorderMaterial",
    ].includes(command.action) &&
    !tables.routes
  )
    setup.push(routeSchema);
  if (setup.length) {
    await db.batch(setup.map((sql) => db.prepare(sql)));
    tables = await inventoryTables(db);
  }
  const hash = await sha256(
    canonicalJSON({ userId, expectedRevision, command }),
  );
  async function replay() {
    const saved = await statement(
      db,
      "SELECT request_hash,result FROM inventory_commands WHERE owner_id=? AND operation_id=?",
      ownerId,
      operationId,
    ).first();
    if (!saved) return null;
    if (saved.request_hash !== hash) throw unavailable();
    return JSON.parse(saved.result);
  }
  const previous = await replay();
  if (previous) return previous;
  // Only new movements can be appended. Historical rows are never rewritten.
  const ownerGuard = { guard: "", values: [] };
  if (
    command.action === "setManufacturingOwners" ||
    command.action === "setManufacturingOwner"
  )
    await guardOwnerDirectory(db, identity, ownerGuard);
  const data = await readInventory(
    db,
    ownerId,
    // Read the quote ledger only where an action needs its terms or must
    // protect an outstanding acceptance from a duplicate or conflicting edit.
    command.action === "saveItem"
      ? "all"
      : salesActions.has(command.action) ||
          [
            "fulfillCustomerOrder",
            "recordCustomerOrder",
            "archiveItem",
          ].includes(command.action)
        ? "sales"
        : ["rfq", "receive", "cancel", "place"].includes(command.action)
          ? "sourcing"
          : "workflow",
    command.action === "setManufacturingOwners" ? ownerGuard : undefined,
    tables,
  );
  if (data.revision !== expectedRevision) {
    const retry = await replay();
    if (retry) return retry;
    throw unavailable();
  }
  requireInventoryTarget(identity, command, data);
  // An annotation or a correction to an open job does not create demand.
  // Do not retry pending replenishment or generate unrelated vendor drafts.
  // A tentative build can expose a shortage, but saving or cancelling the
  // plan alone should never dispatch work or create a purchase proposal.
  const quietEdit =
    command.action === "rfq" ||
    (salesActions.has(command.action) && command.action !== "convertQuote") ||
    (command.action === "releaseWorkOrder" &&
      command.planned === true &&
      !command.plannedOrderId) ||
    (command.action === "cancelWorkOrder" && !!command.plannedOrderId) ||
    command.action === "recordIntegration" ||
    command.action === "editCustomerOrder" ||
    (command.action === "editWorkOrder" &&
      (command.reopen === true ||
        command.schedule !== undefined ||
        command.operationPriority !== undefined ||
        command.process !== undefined ||
        command.workStatus !== undefined ||
        ((command.notes !== undefined || command.note !== undefined) &&
          Object.keys(command).every((key) =>
            ["action", "workOrderId", "opId", "notes", "note"].includes(key),
          ))));
  const automate =
    !quietEdit &&
    features.inventory &&
    features.automation &&
    command.action !== "startTracking" &&
    command.action !== "recordAssemblyEvent";
  // At conversion, compare against the ledger without this plan. Otherwise
  // the soft-to-firm swap hides its new material demand from automation.
  const beforeRelease =
    command.action === "releaseWorkOrder" && command.plannedOrderId
      ? {
          ...data,
          plannedOrders: data.plannedOrders.filter(
            (plan) => plan.id !== command.plannedOrderId,
          ),
        }
      : data;
  const before = automate ? projectedBefore(beforeRelease) : new Map();
  const snapshot = new Map(
    kinds.flatMap((kind) =>
      data[kind].map((entry) => [kind + entry.id, JSON.stringify(entry)]),
    ),
  );
  const now = new Date().toISOString(),
    revision = crypto.randomUUID(),
    attempt = crypto.randomUUID();
  const revisions = new Map();
  const gate =
    "EXISTS(SELECT 1 FROM inventory_commands WHERE owner_id=? AND operation_id=? AND attempt_id=?)";
  const gateValues = [ownerId, operationId, attempt];
  let result, sync;
  try {
    prepareInventoryAction(features, identity.directory, data, command);
    // An interactive schedule edit runs inside the normal rollback boundary.
    // A warning leaves no receipt, reservation, or supplier proposal behind.
    const checkSchedule =
      reviewSchedule === true &&
      ["releaseWorkOrder", "editWorkOrder", "editCustomerOrder"].includes(
        command.action,
      ) &&
      data.plannedOrders?.some((p) => !p.releasedAt && !p.cancelledAt);
    const priorSchedule = checkSchedule ? structuredClone(data) : null;
    result = {
      ...(await apply(data, command, now, revisions, features)),
      revision,
    };
    const actor = {
      actorName:
        identity.directory?.people?.find((p) => p.id === identity.personId)
          ?.name || "Owner",
    };
    reconcileMaterials(data, command, actor, now);
    reconcileLocations(data, command, actor, now, snapshot);
    attachPartKeys(data);
    if (command.action === "startBatch") {
      const batch = data.batches.find((b) => b.id === result.batchId);
      if (batch?.sourceRevision)
        revisions.set(batch.projectId, batch.sourceRevision);
    }
    await guardWork(db, identity, data, command, result, snapshot, revisions);
    if (automate && features.production) {
      await reconcileDemand(
        db,
        identity,
        data,
        command,
        result,
        now,
        revisions,
        before,
        features,
      );
    }
    if (automate && features.purchasing) {
      await draftPurchases(
        db,
        identity,
        data,
        command,
        result,
        now,
        revisions,
        before,
        snapshot,
        features,
      );
      if (features.production)
        await draftOutsideOrders(
          db,
          identity,
          data,
          command,
          result,
          now,
          revisions,
          snapshot,
          features,
        );
    }
    if (priorSchedule)
      await reviewDisplacement(db, identity, priorSchedule, data, now);
    delete result.outsideApproval;
    // Completion, cancellation and a revision scrap all enter through this
    // gate, including actions submitted by task-only operators. Never change
    // the closed record when a later service note is appended.
    if (result.workOrderId) {
      const job = data.workOrders.find((row) => row.id === result.workOrderId);
      const saved = snapshot.get("workOrders" + result.workOrderId);
      if (job && closedJob(job) && saved && !closedJob(JSON.parse(saved)))
        await freezeOrder(db, ownerId, job, revisions);
    }
    // A revision cancels its prior PO in the same transaction. Reuse the
    // normal cancellation path to release the reservation on an outside step.
    const routeCommand = result.cancelledOrderId
      ? { action: "cancel", orderId: result.cancelledOrderId }
      : command;
    sync = await routeSync(
      db,
      identity,
      data,
      routeCommand,
      now,
      gate,
      gateValues,
      snapshot,
      revisions,
    );
    // A service PO can advance a linked job during route synchronization.
    guardInventoryEffects(features, data, snapshot);
    if (
      routeCommand.action === "cancel" &&
      data.orders.some((o) => o.id === routeCommand.orderId && o.rfqId)
    )
      await guardShipment(db, ownerId, routeCommand.orderId, sync);
    guardPartKeys(sync, ownerId, data, snapshot);
    guardWorkshopOwner(sync, ownerId, command);
    guardTracking(sync, command);
    if (features.revision) {
      sync.guard +=
        " AND (SELECT revision FROM website_settings WHERE id='global')=?";
      sync.values.push(features.revision);
    }
    sync.guard += ownerGuard.guard;
    sync.values.push(...ownerGuard.values);
  } catch (error) {
    if (error.status === 409 || error.status === 404) {
      const retry = await replay();
      if (retry) return retry;
    }
    throw error;
  }
  if (Object.keys(sync.revisions).length)
    result.projectRevisions = sync.revisions;
  const writes = [
    statement(
      db,
      `INSERT INTO inventory_commands(owner_id,operation_id,attempt_id,request_hash,result,created_at)
    SELECT ?,?,?,?,?,? WHERE COALESCE((SELECT revision FROM inventory_heads WHERE owner_id=?),?)=? AND (${sync.guard})
    ON CONFLICT(owner_id,operation_id) DO NOTHING`,
      ownerId,
      operationId,
      attempt,
      hash,
      JSON.stringify(result),
      now,
      ownerId,
      initial,
      expectedRevision,
      ...sync.values,
    ),
    statement(
      db,
      `INSERT INTO inventory_heads(owner_id,revision,next_number) SELECT ?,?,? WHERE ${gate}
    ON CONFLICT(owner_id) DO UPDATE SET revision=excluded.revision,next_number=excluded.next_number`,
      ownerId,
      revision,
      data.nextNumber,
      ...gateValues,
    ),
  ];
  for (const kind of kinds) {
    if (kind === "manufacturingOwners") {
      writes.push(
        ...ownerWrites(db, ownerId, data[kind], snapshot, gate, gateValues),
      );
      continue;
    }
    for (const entry of data[kind]) {
      if (kind === "workOrders") entry.recordType = "workOrder";
      const payload = JSON.stringify(entry);
      if (snapshot.get(kind + entry.id) === payload) continue;
      const upsert =
        kind === "movements"
          ? ""
          : " ON CONFLICT(owner_id,kind,id) DO UPDATE SET payload=excluded.payload";
      writes.push(
        statement(
          db,
          "INSERT INTO " +
            (routeKinds.includes(kind)
              ? "inventory_routes"
              : "inventory_records") +
            "(owner_id,kind,id,payload) SELECT ?,?,?,? WHERE " +
            gate +
            upsert,
          ownerId,
          routeKinds.includes(kind) && kind !== "templates" ? "batches" : kind,
          entry.id,
          payload,
          ...gateValues,
        ),
      );
    }
  }
  const [admission] = await db.batch([...writes, ...sync.writes]);
  if (admission.meta.changes) return result;
  const retry = await replay();
  if (retry) return retry;
  throw unavailable();
}
