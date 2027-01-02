import { prepareComponentParent } from "./component-parent.js";
import {projectTree} from "../../assets/project-tree-model.js";
import {formalPending} from "./change-index.js";
import {latestRelease} from "./part-releases.js";
import {checkSoftwareSources} from "../../assets/project-code-model.js";
import {developmentPlan} from "./project-development.js";
import {normalizeOverview} from "../../assets/project-overview-model.js";
import {customPrefixError,checkManualNumber} from "../../assets/project-numbering.js";
import {configuredOwner} from "./website-settings.js";
import {numberPlan} from "./project-part-numbers.js";
import {legacyRecordContext} from "../../assets/project-record-context.js";
import {loadProjectTree,parentPlacement,changePlacementLife,lifePreview} from "./project-placements.js";
import {captureProjectPart,entryEvidence} from "./project-part-snapshot.js";
import {commitProjectCommand,canonicalJSON,CommandConflict} from "./project-command.js";
import {normalizeCustomItem,normalizeOccurrence,allocatePartNumber,diffProjectItems} from "../../assets/project-item-model.js";
import {normalizeProjectRecord,MAX_RECORD_FILES} from "../../assets/project-record-model.js";
import {stepRow,instructionState} from "./project-instruction-commands.js";
import {recordTree,recordParentAllowed} from "../../assets/project-instruction-model.js";
export {createStep,stepRow,editStep,reorderSteps,changeStepLife,reorderRecords} from "./project-instruction-commands.js";
import {rows,statement,decode,uuid,text,itemContext,itemDetails,buildDetails,storedItem,storedBuild,buildContext,configurationPlan,currentEngineeringFile,readyFiles,addFileLinks,addEvent,originalPath,ProjectNotFound} from "./project-state.js";
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
function photoRecordFiles(record,files){if(record.fields.category==="photos"&&files.some(file=>!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(file.content_type)))throw Error("Photos entries accept images only. Use a Note for other files.");}
export async function unchanged(db,project,input){
 const current=await statement(db,"SELECT revision FROM engine_projects WHERE id=? AND owner_id=?",project.id,input.actorId).first();
 if(current?.revision!==input.expectedRevision)throw new CommandConflict();return {ok:true,noop:true,revision:current.revision};
}
const linkedDefinition="EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?)";
const sharedSource="EXISTS(SELECT 1 FROM engine_item_links WHERE source_project_id=? AND source_item_id=?)";
// Keep the category with the backed-up overview. A settings save from an
// older client must leave the existing category and other overview fields alone.
function withCategory(raw,category){
 if(category===undefined)return raw;
 const saved=normalizeOverview(raw);
 if(category===(saved.category||""))return raw;
 return JSON.stringify(normalizeOverview({...saved,category}));
}
async function reservePrefix(db,input,prefix){
 const existing=await rows(db,"SELECT id,prefix FROM engine_projects WHERE owner_id=?",input.actorId);
 const error=customPrefixError(prefix,existing,input.projectId);
 if(error)throw Error(error);
 return w=>w.require("NOT EXISTS(SELECT 1 FROM engine_projects WHERE owner_id=? AND id<>? AND trim(prefix)=? COLLATE NOCASE)",input.actorId,input.projectId,prefix);
}
export async function createProject(db,input,data,env){
 const name=text(data.name,180,"Project name",true),prefix=text(data.prefix,10,"Number prefix"),digits=data.digits===undefined?3:data.digits,owner=await configuredOwner(db,env,input.actorId,data),owner_name=owner.name;
 if(!Number.isInteger(digits)||digits<1||digits>8)throw Error("Choose between 1 and 8 numbering digits.");
 if(input.expectedRevision!==null)throw Error("A new project requires expectedRevision: null.");
 const automatic=data.automaticPrefix===undefined?data.prefix===undefined:data.automaticPrefix;
 if(typeof automatic!=="boolean"||automatic&&data.prefix!==undefined)throw Error("Choose automatic numbering or a custom prefix.");
 if(data.automaticPrefix!==undefined&&![3,4].includes(digits))throw Error("Choose a standard or extended format.");
 // Existing clients and development tests may explicitly reuse a legacy series.
 const guard=data.automaticPrefix===false?await reservePrefix(db,input,prefix):null;
 const extended=digits===4&&(automatic||data.automaticPrefix===false||data.developmentTest&&data.extendedNumbering===true);
 const initial=extended?JSON.stringify(normalizeOverview({extendedNumbering:true})):"{}";
 const plan=await developmentPlan(db,input,withCategory(initial,data.category),data.developmentTest,data.projectDetails),overview=plan.overview;
 return commitProjectCommand(db,input,w=>{
  // A tab that opened before conversion cannot create a new top-level build.
  // The private library is provisioned by its separate creation command.
  w.require("NOT EXISTS(SELECT 1 FROM engine_parts_owners WHERE owner_id=?)",input.actorId);
  guard?.(w);owner.guard(w);plan.guard(w);
  w.insert("engine_projects",{id:input.projectId,owner_id:input.actorId,name,prefix,digits,owner_name,overview,revision:w.revision,created_at:w.createdAt});
  if(automatic)w.setProjectPrefix();
  return {projectId:input.projectId};
 });
}
export async function editProject(db,input,project,data,env){
 const name=data.name===undefined?project.name:text(data.name,180,"Project name",true),prefix=data.prefix===undefined?project.prefix:text(data.prefix,10,"Number prefix"),digits=data.digits===undefined?project.digits:data.digits,owner=await configuredOwner(db,env,input.actorId,data,project.owner_name),owner_name=owner.name;
 if(!Number.isInteger(digits)||digits<1||digits>8)throw Error("Choose between 1 and 8 numbering digits.");
 const guard=prefix!==project.prefix?await reservePrefix(db,input,prefix):null;
 const plan=await developmentPlan(db,input,withCategory(project.overview,data.category),data.developmentTest,data.projectDetails),overview=plan.overview;
 if(overview===project.overview&&name===project.name&&prefix===project.prefix&&digits===project.digits&&owner_name===project.owner_name)return unchanged(db,project,input);
 return commitProjectCommand(db,input,w=>{guard?.(w);owner.guard(w);plan.guard(w);w.update("engine_projects",{name,prefix,digits,owner_name,overview},{id:project.id,owner_id:input.actorId});return {projectId:project.id};});
}
export async function createItem(db,input,project,data,{from=null,selectionPlan=null,variantGuard=null,numbering=project,listing=null,releaseVersion=null}={}){
 const tree=await loadProjectTree(db,project.id);
 const promote=await prepareComponentParent(db,tree,project,data);
 const parent_id=parentPlacement(tree,data.parentId);
 if(tree.placements.size>=1000)throw Error("This preview supports at most 1,000 placements.");
 if(from?.item.is_assembly)throw Error("Use Add existing part placement to copy a subassembly with its composition.");
 const automatic=data.assignNumber===undefined||data.assignNumber===true;
 if(data.assignNumber!==undefined&&typeof data.assignNumber!=="boolean")throw Error("Choose automatic numbering or provide a part number.");
 if(!automatic&&data.numberSeries!==undefined)throw Error("Choose automatic numbering or enter a manual number.");
 if(data.numberSeries==="main"&&parent_id!==null)throw Error("A main assembly must start at the project root.");
 const original=from?itemDetails(from.item):null,numbers=await numberPlan(db,project,releaseVersion);
 const draft=data.details??original;
 const details=normalizeCustomItem({
  ...draft,
  ...(original?{kind:original.kind,source:original.source,is_tool:original.is_tool,is_assembly:false}:{}),
  part_number:automatic
   ?allocatePartNumber(numbering,numbers.existing.map(row=>row.part_number),!original&&!!draft?.is_assembly,data.numberSeries)
   :draft?.part_number,
 });
 checkSoftwareSources(details.fields.code);
 if(details.fields.assemblyConfig||details.fields.assemblyBuild)throw Error("Use Configurations on an assembly to create a build.");
 if(details.fields.variant&&!variantGuard){
  if(!from)throw Error("Use the original part to create a configuration or modification.");
  delete details.fields.variant;
 }
 const build=normalizeOccurrence(data.build),itemId=crypto.randomUUID(),occurrenceId=crypto.randomUUID();
 numbers.checkNumber(details.part_number,null,details.is_assembly);
 if(!automatic)checkManualNumber(numbering,details,parent_id);
 if(!from&&!selectionPlan&&data.confirmDuplicateName!==true)numbers.checkName(details.name);
 const item={id:itemId,...details},occurrence={id:occurrenceId,parent_id,...build},file=from?await currentEngineeringFile(db,project.id,from.item.id):null;
 if(parent_id)projectTree([...tree.definitions.values(),item],[...tree.placements.values(),{...occurrence,item_id:itemId}]);
 const copiedSelection=from?decode(await statement(db,"SELECT * FROM engine_selections WHERE project_id=? AND id=?",project.id,from.item.id).first()):null;
 const selection=selectionPlan?.selection||copiedSelection;
 const configuration=await configurationPlan(db,project,item,occurrence,file,{selection:selection?{...selection,id:itemId,project_id:project.id}:null});
 return commitProjectCommand(db,input,w=>{
  promote?.(w);numbers.guard(w);variantGuard?.(w);
  w.insert("engine_items",{id:itemId,project_id:project.id,...storedItem(details),created_at:w.createdAt});
  w.insert("engine_occurrences",{id:occurrenceId,project_id:project.id,item_id:itemId,...storedBuild(build),parent_id,sort_order:tree.placements.size});
  if(file)addFileLinks(w,project.id,{item_id:itemId},[file],"engineering");
  if(selectionPlan)selectionPlan.write(w,itemId);else if(copiedSelection)w.insert("engine_selections",{...copiedSelection,id:itemId,snapshot:JSON.stringify(copiedSelection.snapshot),requirements:JSON.stringify(copiedSelection.requirements)});
  const membership=listing?listing.write(w,itemId,details):{};
  configuration.write(w);if(selectionPlan)addFileLinks(w,project.id,{configuration_id:configuration.id},selectionPlan.files);return {itemId,occurrenceId,configurationId:configuration.id,...membership};
 });
}
export async function editItem(db,input,project,itemId,data,{revision=false,variantGuard=null}={}){
 if(revision&&await formalPending(db,project.id,itemId))throw new CommandConflict("Resolve the open changes and use the release checklist to advance this draft.");
 if(revision&&await latestRelease(db,project.id,itemId))throw new CommandConflict("Use Release revision to advance a released part. Save this change in the working draft first.");
 const context=await itemContext(db,project.id,itemId,{occurrenceId:data.occurrenceId,requireOccurrence:true}),before=itemDetails(context.item),oldBuild=buildDetails(context.occurrence);
 const after=normalizeCustomItem(data.details===undefined?before:data.details),build=normalizeOccurrence(data.build===undefined?oldBuild:data.build);
 checkSoftwareSources(after.fields.code,before.fields.code);
 // General part edits can omit server-managed configuration metadata.
 // They must never detach a published member or silently reassign its ID.
 for(const key of ["assemblyConfig","assemblyBuild"]){
  if(after.fields[key]&&!same(before.fields[key]||null,after.fields[key]))throw new CommandConflict("Use the assembly configuration editor to change the design.");
  if(before.fields[key]){
   if(after.part_number!==before.part_number)throw new CommandConflict("Keep this assembly number. Publish a new configuration to use a different number.");
   after.fields[key]=before.fields[key];
  }
 }
 if(!variantGuard){
  if(after.fields.variant&&!same(before.fields.variant||null,after.fields.variant))throw new CommandConflict("Use the configuration editor to change the part relationship.");
  if(before.fields.variant){
   if(after.is_tool||after.kind!=="part")throw Error("Keep this configuration as a part.");
   after.fields.variant=before.fields.variant;
  }
 }
 const buildChanged=!same(oldBuild,build);
 if(buildChanged&&(!context.occurrence.id||context.occurrence.removed_at||project.archived_at))
  throw new CommandConflict("Choose an active project placement to change quantity or status.");
 const changes=diffProjectItems(before,after,oldBuild,build);
 if(!!after.is_assembly!==!!before.is_assembly)throw Error("Part and subassembly identities cannot be converted after creation.");
 const renumbered=after.part_number!==before.part_number;
 if(renumbered&&await latestRelease(db,project.id,itemId))throw new CommandConflict("A released part keeps its number. Duplicate it to make a different part.");
 if(!changes.length&&!revision)return unchanged(db,project,input);
 const editDefinition=revision||!same(before,after);
 if(editDefinition){
  const link=await statement(db,`SELECT ${linkedDefinition} AS linked,${sharedSource} AS shared`,project.id,itemId,project.id,itemId).first();
  if(link.linked)throw new CommandConflict("Edit this linked part in its source project. You can change its build information here.");
  if(renumbered&&link.shared)throw new CommandConflict("This part is used in another project. Its number must stay the same while it is linked.");
 }
 // Existing duplicates remain editable. Only a new assignment needs a claim.
 const numbers=renumbered?await numberPlan(db,project):null;
 numbers?.checkNumber(after.part_number,itemId);
 if(renumbered)checkManualNumber(project,after,context.occurrence.parent_id);
 const evidence=revision?await entryEvidence(db,project,data):null,capture=revision?await captureProjectPart(db,project,context.item,context.occurrence):null,snapshot=capture?.snapshot,level=context.item.revision_level||1;
 const support=revision?await readyFiles(db,project.id,data.fileIds===undefined?[]:data.fileIds):[];
 const file=await currentEngineeringFile(db,project.id,itemId);
 const prior=await configurationPlan(db,project,context.item,context.occurrence,file);
 let next=await configurationPlan(db,project,{...context.item,...after,...(revision?{revision_level:level+1}:{})},{...context.occurrence,...build},file,{cache:prior.cache});
 if(same(prior.snapshot,next.snapshot))next=prior;
 return commitProjectCommand(db,input,w=>{
  variantGuard?.(w);
  if(editDefinition)w.require("NOT "+linkedDefinition,project.id,itemId);
  if(renumbered){w.require("NOT "+sharedSource,project.id,itemId);numbers.guard(w);}
  if(capture)capture.write(w);
  if((revision||renumbered)&&prior.id!==next.id)prior.write(w);
  if(editDefinition)w.update("engine_items",{...storedItem(after,context.item),...(revision?{revision_level:level+1}:{})},{project_id:project.id,id:itemId});
  if(buildChanged)w.update("engine_occurrences",storedBuild(build),{project_id:project.id,id:context.occurrence.id,removed_at:null});
  next.write(w);
  let eventId=null;
  if(renumbered&&!revision)eventId=addEvent(w,project.id,itemId,"part_renumbered","Part number changed",{before:prior.id,after:next.id,changes:changes.filter(change=>change.key==="part_number"),source:{id:itemId,name:before.name,part_number:before.part_number}},before.part_number+" → "+after.part_number);
  if(revision){eventId=addEvent(w,project.id,itemId,"revision","Revision "+level,{before:prior.id,after:next.id,level,snapshot,entryDetails:evidence.details,changes,build_context:{before:buildContext(project,context.occurrence,context.item,prior.cache?.tree),after:buildContext(project,{...context.occurrence,...build},{...context.item,revision_level:level+1},prior.cache?.tree)},source:{id:itemId,name:before.name,part_number:before.part_number}},evidence.details.whatChanged);addFileLinks(w,project.id,{event_id:eventId},[...new Map([...support,...evidence.photos].map(file=>[file.id,file])).values()]);}
  return {itemId,configurationId:next.id,eventId};
 });
}
export async function createRecord(db,input,project,itemId,data){
 const {item,occurrence}=await itemContext(db,project.id,itemId,{occurrenceId:data.occurrenceId,requireOccurrence:true}),record=normalizeProjectRecord(data.record);
 const step=data.stepId?await stepRow(db,project.id,data.stepId):null;
 if(step&&(step.item_id!==itemId||!(await instructionState(db,project.id,itemId)).active(step)))throw Error("Choose an active step on this item.");
 const files=await readyFiles(db,project.id,record.fileIds,MAX_RECORD_FILES),id=crypto.randomUUID();
 photoRecordFiles(record,files);
 const parent_record_id=data.parentRecordId??null;
 if(parent_record_id!==null){const existing=await rows(db,"SELECT id,project_id,item_id,step_id,parent_record_id FROM engine_records WHERE project_id=? AND item_id=?",project.id,itemId);if(!recordParentAllowed(existing,null,parent_record_id))throw Error("Entries can only be nested one level. Choose a top-level parent entry.");recordTree([...existing,{id,project_id:project.id,item_id:itemId,step_id:step?.id||null,parent_record_id}]);}
 const stepPhotos=step?await readyFiles(db,project.id,step.photo_ids||[],20):[];
 const file=await currentEngineeringFile(db,project.id,itemId),configuration=await configurationPlan(db,project,item,occurrence,file),sort_order=(await statement(db,"SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM engine_records WHERE project_id=? AND item_id=? AND step_id IS ? AND parent_record_id IS ?",project.id,itemId,step?.id||null,parent_record_id).first()).next;
 return commitProjectCommand(db,input,w=>{
  configuration.write(w);
  if(step)w.require("EXISTS(SELECT 1 FROM engine_steps WHERE project_id=? AND id=? AND item_id=? AND retired_at IS NULL)",project.id,step.id,itemId);
  w.insert("engine_records",{id,project_id:project.id,item_id:itemId,step_id:step?.id||null,parent_record_id,configuration_id:configuration.id,type:record.type,title:record.title,fields:JSON.stringify(record.fields),event_date:record.event_date,step_snapshot:step?JSON.stringify({id:step.id,title:step.title,body:step.body,detailed_note:step.detailed_note,photo_ids:step.photo_ids,revision_level:step.revision_level,parent_id:step.parent_id}):null,sort_order,created_at:w.createdAt,updated_at:w.createdAt});
  addFileLinks(w,project.id,{record_id:id},files);
  const eventId=addEvent(w,project.id,itemId,record.type,record.title,{record_id:id,configuration_id:configuration.id,occurrence_id:occurrence.id,record_context:buildContext(project,occurrence,item,configuration.cache?.tree),source:{id:itemId,name:item.name,part_number:item.part_number,step_title:step?.title||null}},Object.values(record.fields).filter(value=>typeof value==="string").join(" · ").slice(0,300));
  addFileLinks(w,project.id,{event_id:eventId},stepPhotos);
  return {recordId:id,eventId,configurationId:configuration.id};
 });
}
export async function editRecord(db,input,project,id,data){
 const old=decode(await statement(db,"SELECT * FROM engine_records WHERE project_id=? AND id=?",project.id,id).first());if(!old)throw new ProjectNotFound("Record not found.");
 await itemContext(db,project.id,old.item_id);
 if(old.step_id&&!(await instructionState(db,project.id,old.item_id)).active(await stepRow(db,project.id,old.step_id)))throw Error("Restore this instruction and its parent groups before editing its records.");
 const record=normalizeProjectRecord(data.record);
 const oldLinks=await rows(db,"SELECT * FROM engine_file_links WHERE project_id=? AND record_id=? AND active=1",project.id,id),files=await readyFiles(db,project.id,record.fileIds,MAX_RECORD_FILES);
 photoRecordFiles(record,files);
 const oldValue={type:old.type,title:old.title,fields:old.fields,event_date:old.event_date,fileIds:oldLinks.map(link=>link.file_id).sort()},nextValue={...record,fileIds:[...record.fileIds].sort()};
 const parent_record_id=data.parentRecordId===undefined?old.parent_record_id:data.parentRecordId;
 const sort_order=parent_record_id===old.parent_record_id?old.sort_order:(await statement(db,"SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM engine_records WHERE project_id=? AND item_id=? AND step_id IS ? AND parent_record_id IS ?",project.id,old.item_id,old.step_id,parent_record_id).first()).next;
 let structure=null;
 if(parent_record_id!==old.parent_record_id){const existing=await rows(db,"SELECT id,project_id,item_id,step_id,parent_record_id,title FROM engine_records WHERE project_id=? AND item_id=?",project.id,old.item_id);if(!recordParentAllowed(existing,old,parent_record_id))throw Error("Entries can only be nested one level. Move child entries out before nesting their parent.");recordTree(existing.map(row=>row.id===id?{...row,parent_record_id}:row));structure={before:{parent_record_id:old.parent_record_id,parent_title:existing.find(row=>row.id===old.parent_record_id)?.title||null,sort_order:old.sort_order},after:{parent_record_id,parent_title:existing.find(row=>row.id===parent_record_id)?.title||null,sort_order}};}
 if(same(oldValue,nextValue)&&parent_record_id===old.parent_record_id)return unchanged(db,project,input);
 const creation=decode(await statement(db,"SELECT * FROM engine_events WHERE project_id=? AND json_extract(payload,'$.record_id')=? ORDER BY created_at,id LIMIT 1",project.id,id).first());
 const configuration=decode(await statement(db,"SELECT * FROM engine_configurations WHERE project_id=? AND id=?",project.id,old.configuration_id).first());
 const recordContext=creation?.payload.record_context||legacyRecordContext(configuration?.snapshot);
 const retained=await readyFiles(db,project.id,oldValue.fileIds,MAX_RECORD_FILES),auditFiles=[...new Map([...retained,...files].map(file=>[file.id,file])).values()];
 return commitProjectCommand(db,input,w=>{
  w.update("engine_records",{type:record.type,title:record.title,fields:JSON.stringify(record.fields),event_date:record.event_date,parent_record_id,sort_order,updated_at:w.createdAt},{project_id:project.id,id});
  for(const link of oldLinks)if(!record.fileIds.includes(link.file_id))w.update("engine_file_links",{active:0},{project_id:project.id,id:link.id});
  addFileLinks(w,project.id,{record_id:id},files.filter(file=>!oldLinks.some(link=>link.file_id===file.id)));
  // Use edited_record_id so creation-event/Knowledge mappings stay unique.
  const eventId=addEvent(w,project.id,old.item_id,"record_edited","Record edited: "+record.title,{edited_record_id:id,record_event_id:creation?.id||null,configuration_id:old.configuration_id,record_context:recordContext,step_snapshot:old.step_snapshot,actor_id:input.actorId,record_edit:{before:oldValue,after:nextValue},...(structure?{record_structure:structure}:{}),source:creation?.payload.source||{id:old.item_id}},record.title);
  addFileLinks(w,project.id,{event_id:eventId},auditFiles);
  return {recordId:id,eventId,configurationId:old.configuration_id};
 });
}
export async function restorePreview(db,project,itemId,occurrenceId=null){
 const context=await itemContext(db,project.id,itemId,{active:false,occurrenceId,requireOccurrence:true});return lifePreview(db,project,context.occurrence.id,true);
}
export async function changeItemLife(db,input,project,itemId,restore,data={}){
 const context=await itemContext(db,project.id,itemId,{active:false,occurrenceId:data.occurrenceId,requireOccurrence:true});return changePlacementLife(db,input,project,context.occurrence.id,restore,data);
}
