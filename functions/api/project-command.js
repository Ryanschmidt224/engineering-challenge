// One atomic D1 command. Every dependent statement checks this *attempt's*
// admission receipt, never changes() or a receipt from an earlier retry.
import {checkAssemblyEdits} from "./assembly-integrity.js";
import {backupColumns} from "./project-backup-schema.js";
import {PROJECT_ENGINE_SCHEMA_VERSION} from "./project-engine-migrations.js";
import {openRestoreOperation} from "./project-restore-guards.js";
const insertable=new Set(["engine_library_spaces","engine_item_links","engine_projects","engine_items","engine_occurrences","engine_configurations","engine_events","engine_steps","engine_records","engine_files","engine_file_links","engine_selections","engine_archive_groups","engine_snapshot_values","engine_media","engine_project_deletions","engine_instruction_deletions"]);
const mutable=new Set(["engine_projects","engine_items","engine_occurrences","engine_steps","engine_records","engine_files","engine_file_links","engine_selections","engine_media"]);
const key=value=>{if(!/^[a-z_][a-z0-9_]*$/.test(value))throw Error("Invalid SQL identifier");return value;};
const uuid=value=>typeof value==="string"&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value);
export class CommandConflict extends Error {constructor(message="This project changed. Keep your draft, reload the current version and review before saving."){super(message);this.status=409;}}
export function canonicalJSON(value){
 if(value===null||typeof value!=="object"){
  if(value===undefined||typeof value==="number"&&!Number.isFinite(value)||!["string","number","boolean","object"].includes(typeof value))throw Error("Use JSON values only.");
  return JSON.stringify(value);
 }
 if(Array.isArray(value))return "["+value.map(canonicalJSON).join(",")+"]";
 return "{"+Object.keys(value).sort().map(name=>JSON.stringify(name)+":"+canonicalJSON(value[name])).join(",")+"}";
}
export async function sha256(value){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))].map(byte=>byte.toString(16).padStart(2,"0")).join("");}
function commandIdentity(input){
 const {projectId,actorId,operationId,expectedRevision,payload,restoreJobId=null}=input;
 if(!uuid(projectId)||!uuid(operationId)||typeof actorId!=="string"||!actorId||actorId.length>180||expectedRevision!==null&&!uuid(expectedRevision))throw Error("A project ID, owner, operation ID and loaded revision are required.");
 if(restoreJobId!==null&&(!uuid(restoreJobId)||expectedRevision!==null))throw Error("Invalid recovery admission.");
 return {projectId,actorId,operationId,expectedRevision,payload,restoreJobId};
}
// Standalone creation has no client project token. Its server-selected storage
// revision still gates admission, but must not alter the hash of a retry.
const commandHash=({projectId,actorId,expectedRevision,payload})=>sha256(canonicalJSON({projectId,actorId,expectedRevision:payload?.path==="/api/project-engine/library"?null:expectedRevision,payload}));
export async function replayProjectCommand(db,input){
 const identity=commandIdentity(input),{projectId,actorId,operationId}=identity;
 const existing=await db.prepare("SELECT request_hash,result FROM engine_operations WHERE project_id=? AND actor_id=? AND operation_id=?").bind(projectId,actorId,operationId).first();
 if(!existing)return null;
 if(existing.request_hash!==await commandHash(identity))throw new CommandConflict("This operation ID was already used with different content. Your draft has not been saved.");
 return {result:JSON.parse(existing.result)};
}
export async function commitProjectCommand(db,input,build){
 const identity=commandIdentity(input),{projectId,actorId,operationId,expectedRevision,restoreJobId}=identity;
 const requestHash=await commandHash(identity);
 const previous=await replayProjectCommand(db,input);if(previous)return previous.result;
 const attemptId=crypto.randomUUID(),revision=crypto.randomUUID(),createdAt=new Date().toISOString();
 const gate="EXISTS(SELECT 1 FROM engine_operations WHERE project_id=? AND actor_id=? AND operation_id=? AND attempt_id=?)";
 const gateValues=[projectId,actorId,operationId,attemptId],writes=[],guards=[],edits=[];
 let projectInserted=false;
 const statement=(sql,values)=>db.prepare(sql).bind(...values);
 const match=where=>{const keys=Object.keys(where);if(!keys.length)throw Error("A guarded write requires an explicit target.");return {sql:keys.map(name=>key(name)+(where[name]===null?" IS NULL":"=?")).join(" AND "),values:keys.filter(name=>where[name]!==null).map(name=>where[name])};};
 const writer={
  revision,createdAt,
  require(sql,...values){guards.push({sql,values});},
  insert(table,row){
   if(!insertable.has(table))throw Error("Unsupported insert table.");
   const scoped=table==="engine_projects"?row.id===projectId&&row.owner_id===actorId:row.project_id===projectId;
   if(!scoped)throw Error("A command cannot write another project's rows.");
   if(table==="engine_projects"){if(expectedRevision!==null||projectInserted||row.revision!==revision)throw Error("Invalid project creation.");projectInserted=true;}
   if(table==="engine_occurrences"&&row.parent_id)edits.push(row);
   const keys=Object.keys(row).map(key);
   writes.push(statement(`INSERT INTO ${table}(${keys.join(",")}) SELECT ${keys.map(()=>"?").join(",")} WHERE ${gate}`,[...keys.map(name=>row[name]),...gateValues]));
  },
  setProjectArchived(archived){
   if(expectedRevision===null||typeof archived!=="boolean")throw Error("Choose an existing project.");
   writes.push(statement(`INSERT INTO engine_project_archives(project_id,archived_at) SELECT ?,? WHERE ${gate}
    ON CONFLICT(project_id) DO UPDATE SET archived_at=excluded.archived_at`,[projectId,archived?createdAt:null,...gateValues]));
  },
  setProjectPrefix(){
   if(!projectInserted||expectedRevision!==null)throw Error("Only a new project can derive its initial prefix.");
   // The existing AFTER INSERT trigger reserves the P number. Derive the
   // prefix in the same batch without predicting which number is next.
   writes.push(statement(`UPDATE engine_projects SET prefix=(SELECT 'P'||project_number||'-' FROM engine_project_numbers WHERE project_id=?)
    WHERE id=? AND owner_id=? AND ${gate}`,[projectId,projectId,actorId,...gateValues]));
  },
  addItemListing(itemId,product){
   if(!uuid(itemId)||!uuid(product.id))throw Error("Invalid Workshop item identity.");
   const {id,family_id,name,manufacturer,mpn,part_source,field_values}=product;
   writes.push(statement(`INSERT INTO workshop_products(id,family_id,name,manufacturer,mpn,part_source,field_values,library_project_id,library_item_id)
    SELECT ?,?,?,?,?,?,?,?,? WHERE ${gate}`,[id,family_id,name,manufacturer,mpn,part_source,field_values,projectId,itemId,...gateValues]));
  },
  reorderSteps(itemId,ids,parentId=null){
   if(!uuid(itemId)||parentId!==null&&!uuid(parentId)||!Array.isArray(ids)||ids.some(id=>!uuid(id))||new Set(ids).size!==ids.length)throw Error("Provide the complete ordered step IDs.");
   const serialized=JSON.stringify(ids);
   guards.push({sql:"(SELECT COUNT(*) FROM engine_steps WHERE project_id=? AND item_id=? AND parent_id IS ? AND retired_at IS NULL)=? AND (SELECT COUNT(*) FROM engine_steps WHERE project_id=? AND item_id=? AND parent_id IS ? AND retired_at IS NULL AND id IN(SELECT value FROM json_each(?)))=?",values:[projectId,itemId,parentId,ids.length,projectId,itemId,parentId,serialized,ids.length]});
   writes.push(statement(`UPDATE engine_steps SET sort_order=(SELECT key FROM json_each(?) WHERE value=engine_steps.id) WHERE project_id=? AND item_id=? AND parent_id IS ? AND retired_at IS NULL AND ${gate}`,[serialized,projectId,itemId,parentId,...gateValues]));
  },
  completeRestore(jobId){
   if(restoreJobId!==jobId||projectInserted)throw Error("A recovery must finalize its own pending project.");projectInserted=true;
   for(const [name,layout]of Object.entries(backupColumns)){
    const different=layout.split(" ").map(column=>`e.${column} IS NOT json_extract(s.data,'$.${column}')`).join(" OR ");
    guards.push({sql:`(SELECT COUNT(*) FROM engine_${name} WHERE project_id=?)=(SELECT COUNT(*) FROM engine_restore_rows WHERE job_id=? AND table_name='${name}') AND NOT EXISTS(SELECT 1 FROM engine_restore_rows s LEFT JOIN engine_${name} e ON e.project_id=? AND e.id=s.row_id WHERE s.job_id=? AND s.table_name='${name}' AND (e.id IS NULL OR ${different}))`,values:[projectId,jobId,projectId,jobId]});
   }
   writes.push(statement(`UPDATE engine_projects SET restore_job_id=NULL,revision=? WHERE id=? AND owner_id=? AND restore_job_id=? AND ${gate}`,[revision,projectId,actorId,jobId,...gateValues]));
   writes.push(statement(`UPDATE engine_restore_jobs SET state='complete' WHERE id=? AND project_id=? AND actor_id=? AND state='ready' AND ${gate}`,[jobId,projectId,actorId,...gateValues]));
  },
  archiveOccurrences(members,{restore,groupId}){
   if(!members.length||members.length>100||members.some(row=>!uuid(row.id)||row.project_id!==projectId))throw Error("Invalid archive placement group.");
   // An archive moves a branch as a unit. Its internal BOM stays intact.
   const group=new Set(members.map(m=>m.id));
   for(const member of members)if(!group.has(member.parent_id))edits.push({id:member.id,removed:true});
   const serialized=JSON.stringify(members.map(row=>({id:row.id,removed_at:row.removed_at,archive_group_id:row.archive_group_id||null,path:row.path})));
   guards.push({sql:"(SELECT COUNT(*) FROM engine_occurrences o JOIN json_each(?) j ON o.id=json_extract(j.value,'$.id') WHERE o.project_id=? AND o.removed_at IS json_extract(j.value,'$.removed_at') AND o.archive_group_id IS json_extract(j.value,'$.archive_group_id'))=?",values:[serialized,projectId,members.length]});
   writes.push(statement(`UPDATE engine_occurrences SET removed_at=?,archive_group_id=?,removed_path=CASE WHEN ? THEN removed_path ELSE (SELECT json_extract(value,'$.path') FROM json_each(?) WHERE json_extract(value,'$.id')=engine_occurrences.id) END WHERE project_id=? AND id IN(SELECT json_extract(value,'$.id') FROM json_each(?)) AND ${gate}`,[restore?null:createdAt,restore?null:groupId,restore?1:0,serialized,projectId,serialized,...gateValues]));
  },
  moveOccurrences(positions){
   if(!positions.length||new Set(positions.map(row=>row.id)).size!==positions.length||
      positions.some(({id,parentId,sortOrder})=>!uuid(id)||parentId!==null&&!uuid(parentId)||!Number.isSafeInteger(sortOrder)||sortOrder<0))
    throw Error("Use active placements and a valid destination order.");
   for(const row of positions)edits.push({id:row.id,parent_id:row.parentId});
   const serialized=JSON.stringify(positions);
   guards.push({
    sql:"(SELECT COUNT(*) FROM engine_occurrences o JOIN json_each(?) m ON o.id=json_extract(m.value,'$.id') WHERE o.project_id=? AND o.removed_at IS NULL)=?",
    values:[serialized,projectId,positions.length],
   });
   writes.push(statement(
    `UPDATE engine_occurrences SET parent_id=json_extract(m.value,'$.parentId'),sort_order=json_extract(m.value,'$.sortOrder') FROM json_each(?) m WHERE engine_occurrences.project_id=? AND engine_occurrences.removed_at IS NULL AND engine_occurrences.id=json_extract(m.value,'$.id') AND ${gate}`,
    [serialized,projectId,...gateValues]
   ));
  },
  reorderOccurrences(parentId,ids){
   if(parentId!==null&&!uuid(parentId)||!Array.isArray(ids)||ids.some(id=>!uuid(id))||new Set(ids).size!==ids.length)throw Error("Provide the complete ordered placement IDs.");
   const serialized=JSON.stringify(ids);
   guards.push({sql:"(SELECT COUNT(*) FROM engine_occurrences WHERE project_id=? AND parent_id IS ? AND removed_at IS NULL)=? AND (SELECT COUNT(*) FROM engine_occurrences WHERE project_id=? AND parent_id IS ? AND removed_at IS NULL AND id IN(SELECT value FROM json_each(?)))=?",values:[projectId,parentId,ids.length,projectId,parentId,serialized,ids.length]});
   writes.push(statement(`UPDATE engine_occurrences SET sort_order=(SELECT key FROM json_each(?) WHERE value=engine_occurrences.id) WHERE project_id=? AND parent_id IS ? AND removed_at IS NULL AND ${gate}`,[serialized,projectId,parentId,...gateValues]));
  },
  // Retire numbers in the same admission batch as deletion. A retry cannot
  // append twice, and a concurrent draft save must reload its revision.
  retireNumbers(rows){
   writes.push(statement(`INSERT INTO development_workspaces(owner,revision,payload)
    SELECT ?,1,json_object('number',0,'jobNumber',0,'spaces',json('[]'),'retired',json(?)) WHERE ${gate}
    ON CONFLICT(owner) DO UPDATE SET revision=revision+1,payload=json_set(payload,'$.retired',json(
     (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(development_workspaces.payload,'$.retired')
     UNION ALL SELECT value FROM json_each(excluded.payload,'$.retired')))))`,[actorId,JSON.stringify(rows),...gateValues]));
  },
  deleteUnusedPlacement(id,itemId,contents){
   edits.push({id,deleted:true});
   if(!uuid(id)||!uuid(itemId))throw Error("Use exact placement and part IDs.");
   guards.push({sql:"EXISTS(SELECT 1 FROM engine_occurrences WHERE project_id=? AND id=? AND item_id=?)",values:[projectId,id,itemId]});
   guards.push({sql:"(SELECT COUNT(*) FROM engine_occurrences WHERE project_id=? AND item_id=?)"+(contents?"=1":">1"),values:[projectId,itemId]});
   // Remove links before their owners and one-member archives before their
   // root placement. Files and Workshop originals are never part of this set.
   const ids=contents||{occurrences:[id]};
   for(const table of ["file_links","media","records","events","steps","snapshot_values","archive_groups","occurrences","configurations","selections","items"]){
    const selected=ids[table];
    if(!selected?.length)continue;
    if(!Array.isArray(selected)||selected.some(value=>!uuid(value)))throw Error("Use exact part content IDs.");
    writes.push(statement(`DELETE FROM engine_${table} WHERE project_id=? AND id IN(SELECT value FROM json_each(?)) AND ${gate}`,[projectId,JSON.stringify(selected),...gateValues]));
   }
  },
  deleteUnusedRecord(id){
   if(!uuid(id))throw Error("Use an exact record ID.");
   guards.push({sql:"EXISTS(SELECT 1 FROM engine_records WHERE project_id=? AND id=?)",values:[projectId,id]});
   writes.push(statement(`DELETE FROM engine_records WHERE project_id=? AND id=? AND ${gate}`,[projectId,id,...gateValues]));
  },
  deleteInstructionContents(ids){
   for(const table of ["file_links","records","events","steps","files"]){
    const selected=ids[table];if(!Array.isArray(selected)||selected.some(id=>!uuid(id)))throw Error("Use exact instruction content IDs.");
    if(selected.length)writes.push(statement(`DELETE FROM engine_${table} WHERE project_id=? AND id IN(SELECT value FROM json_each(?)) AND ${gate}`,[projectId,JSON.stringify(selected),...gateValues]));
   }
  },
  // Keep admission and the update bounded even for projects with hundreds of items.
  renumberItems(changes){
   if(!changes.length||new Set(changes.map(row=>row.itemId)).size!==changes.length||
      changes.some(({itemId,from,to})=>!uuid(itemId)||!from||!to||typeof from!=="string"||typeof to!=="string"||to.length>80))
    throw Error("Review the part numbers before applying this change.");
   for(const {itemId} of changes)edits.push({renumber:itemId});
   const serialized=JSON.stringify(changes.map(({itemId,from,to})=>[itemId,from,to]));
   guards.push({
    sql:`(SELECT COUNT(*) FROM engine_items i JOIN json_each(?) j ON i.id=json_extract(j.value,'$[0]')
      WHERE i.project_id=? AND i.part_number=json_extract(j.value,'$[1]')
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=i.project_id AND item_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=i.project_id AND source_item_id=i.id))=?`,
    values:[serialized,projectId,changes.length],
   });
   writes.push(statement(
    `UPDATE engine_items SET part_number=json_extract(j.value,'$[2]') FROM json_each(?) j
     WHERE engine_items.project_id=? AND engine_items.id=json_extract(j.value,'$[0]') AND ${gate}`,
    [serialized,projectId,...gateValues]
   ));
  },
  editRevisionEntry(id,details){
   if(!uuid(id))throw Error("Use an exact saved revision.");
   guards.push({sql:"EXISTS(SELECT 1 FROM engine_events WHERE project_id=? AND id=? AND type='revision')",values:[projectId,id]});
   writes.push(statement(
    `UPDATE engine_events SET summary=?,payload=json_set(payload,'$.entryDetails',json(?),'$.entryRevision',?) WHERE project_id=? AND id=? AND type='revision' AND ${gate}`,
    [details.whatChanged,JSON.stringify(details),revision,projectId,id,...gateValues]
   ));
  },
  update(table,patch,where){
   if(!mutable.has(table))throw Error("Unsupported update table.");
   if(!where||!uuid(where.id))throw Error("A guarded update requires one exact row ID.");
   if(table==="engine_projects"?(where.id!==projectId||where.owner_id!==actorId):where.project_id!==projectId)throw Error("Unsupported update target.");
   // Identity is immutable. The project header's revision is set centrally.
   if(Object.keys(patch).some(name=>["id","project_id","owner_id","revision"].includes(name)))throw Error("Identity and concurrency tokens cannot be edited.");
   if(table==="engine_occurrences")edits.push({id:where.id,...patch,removed:patch.removed_at!==undefined});
   const target=match(where),keys=Object.keys(patch).map(key);if(!keys.length)throw Error("An update requires fields.");
   guards.push({sql:`EXISTS(SELECT 1 FROM ${table} WHERE ${target.sql})`,values:target.values});
   writes.push(statement(`UPDATE ${table} SET ${keys.map(name=>name+"=?").join(",")} WHERE ${target.sql} AND ${gate}`,[...keys.map(name=>patch[name]),...target.values,...gateValues]));
  }
 };
 const result=await build(writer);
 // The switch command validates entire retiring and restored branches and
 // is allowed to detach an embedded template without losing its original.
 if(expectedRevision!==null&&!input.payload?.path?.endsWith("/switch-part"))
  await checkAssemblyEdits(db,projectId,edits);
 if(expectedRevision===null&&!projectInserted)throw Error("Project creation must insert its header.");
 if(!writes.length)throw Error("Do not create receipts for an unchanged save.");
 const response={...result,revision};
 const admission=restoreJobId
  ?{sql:`EXISTS(SELECT 1 FROM engine_projects p JOIN engine_restore_jobs j ON j.id=p.restore_job_id AND j.project_id=p.id WHERE p.id=? AND p.owner_id=? AND j.id=? AND j.actor_id=? AND j.operation_id=? AND j.state='ready' AND ${openRestoreOperation()})`,values:[projectId,actorId,restoreJobId,actorId,operationId]}
  :expectedRevision===null?{sql:"NOT EXISTS(SELECT 1 FROM engine_projects WHERE id=?)",values:[projectId]}
  :{sql:"EXISTS(SELECT 1 FROM engine_projects WHERE id=? AND owner_id=? AND revision=? AND restore_job_id IS NULL)",values:[projectId,actorId,expectedRevision]};
 const conditions=[{sql:"(SELECT MAX(version) FROM project_engine_migrations)=?",values:[PROJECT_ENGINE_SCHEMA_VERSION]},{sql:"NOT EXISTS(SELECT 1 FROM engine_restore_jobs WHERE project_id=? AND actor_id=? AND operation_id=? AND cleanup_token IS NOT NULL)",values:[projectId,actorId,operationId]},admission,...guards];
 const admit=statement(`INSERT INTO engine_operations(project_id,actor_id,operation_id,request_hash,attempt_id,result,created_at)
 SELECT ?,?,?,?,?,?,? WHERE ${conditions.map(condition=>"("+condition.sql+")").join(" AND ")} ON CONFLICT(project_id,actor_id,operation_id) DO NOTHING`,
 [projectId,actorId,operationId,requestHash,attemptId,JSON.stringify(response),createdAt,...conditions.flatMap(condition=>condition.values)]);
 // A single project-wide token deliberately serializes this single-owner slice.
 // Child/source guards belong in admission, not in a late conditional UPDATE.
 const header=expectedRevision===null?[]:[statement(`UPDATE engine_projects SET revision=? WHERE id=? AND owner_id=? AND ${gate}`,[revision,projectId,actorId,...gateValues])];
 const results=await db.batch([admit,...header,...writes]);
 if(!results[0].meta.changes){const existing=await replayProjectCommand(db,input);if(existing)return existing.result;throw new CommandConflict();}
 return response;
}
