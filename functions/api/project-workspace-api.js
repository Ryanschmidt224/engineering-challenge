import {projectAccess} from "./project-access.js";
import {departmentDenied} from "./business-access.js";
import {numberHints} from "./project-part-numbers.js";
import {isPartsOwner} from "./part-migration.js";
import {workOrderContext} from "./work-order-context.js";
import {afterProductionDecision} from "./recheck-production.js";
import {revisionQueue} from "./revision-queue.js";
import {changeQueue,partChanges,saveChange} from "./part-changes.js";
import {releasePart,approveOperation,releaseDetail,listReleases} from "./part-releases.js";
import {conversations,logConversation} from "./part-conversations.js";
import {archiveProject} from "./project-archive.js";
import {resolveCompanyPart,guardArchivedGroup} from "./company-parts.js";
import {developmentDirectory} from "./project-development.js";
import {renumberPreview,renumberProject} from "./project-renumber.js";
import {responsibilities} from "./company-responsibilities.js";
import {changeMembership} from "./workshop-membership.js";
import {projectDirectory} from "./project-directory.js";
import {libraryNavigation,libraryDirectory,libraryRevision,createStandalone} from "./item-library.js";
import {saveAssemblyConfigurations} from "./assembly-configurations.js";
import {changeVariant} from "./part-variants.js";
import {switchPart} from "./switch-part.js";
import {linkDuplicate} from "./link-duplicate.js";
import {deleteSoftwareSource} from "./software-source-delete.js";
import {useLibraryItem,placementItem} from "./item-library-use.js";
import {finishInstructionDeletion} from "./project-instruction-delete-cleanup.js";
import {recordDeletePreview,deleteUnusedRecord} from "./project-record-delete.js";
import {placementDeletePreview,deleteUnusedPlacement} from "./project-placement-delete.js";
import {stepDeletePreview,deleteUnusedStep} from "./project-step-delete.js";
import {orderInstructions} from "./project-instruction-order.js";
import {backupReminderResponse} from './backup-reminder.js';
import {websiteSettingsBody,websiteSettingsResponse} from './website-settings.js';
import {saveManufacturing,savePartNotes} from "./project-manufacturing.js";
import {editOverview} from "./project-overview.js";
import {exportProject,restoreProject} from "./project-backup.js";
import {automaticBackupsResponse} from "./project-auto-backups.js";
import {prepareFile,uploadFile,admitFile,downloadFile} from "./project-engine-files.js";
import {initializeProjectEngine} from "./project-engine-migrations.js";
import {inventoryProjectOrphans,validateOrphanInventory} from "./project-orphan-cleanup.js";
import {replayProjectCommand} from "./project-command.js";
import {uuid,statement,decode,ownedProject,expectedProject,itemContext,workspaceState,ProjectNotFound} from "./project-state.js";
import * as commands from "./project-workspace-commands.js";
import {historyPage,eventDetail,editRevisionEntry} from "./project-history.js";
import {placeExisting,editPlacement,lifePreview,changePlacementLife,reorderPlacements,movePlacements,undoPlacementMove} from "./project-placements.js";
import {workshopChoices,createWorkshopItem,selectWorkshopProduct} from "./project-workshop.js";
import {addMedia,editMedia,removeMedia,reorderMedia,selectMainPicture} from "./project-media.js";
import {projectBOM} from "../../assets/project-tree-model.js";
import {deleteProjectStep} from "./project-delete.js";
import {deletionJob} from "./project-delete-status.js";
import {modelReleases,recordCadModel} from "./project-cad-models.js";
import {recordCadSend} from "./project-cad-sends.js";
export const engineJSON=(data,status=200)=>Response.json(data,{status,headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
export async function commandBody(request,max=256000,membership=false){
 const raw=await request.text();if(raw.length>max)throw Object.assign(Error("Request is too large."),{status:413});
 let body;try{body=JSON.parse(raw);}catch{throw Object.assign(Error("Use a JSON request."),{status:400});}
 if(!body||typeof body!=="object"||Array.isArray(body)||!uuid(body.operationId)||body.expectedRevision!==null&&!uuid(body.expectedRevision)&&!(membership&&typeof body.expectedRevision==="string"&&/^[a-zA-Z0-9_-]{1,100}:[1-9][0-9]*$/.test(body.expectedRevision)))throw Object.assign(Error("Provide a UUID operationId and the loaded expectedRevision."),{status:400});
 return body;
}
// A replay is resolved before domain reads (including number allocation). The
// route and target are fingerprinted so another action cannot reuse a receipt.
export async function handleProjectWorkspace(request,env,owner,ctx,initialPreset,access){
 const url=new URL(request.url),base="/api/project-engine/projects",library=url.pathname==="/api/project-engine/library",reminder=url.pathname==="/api/project-engine/backup-reminder",settings=url.pathname==="/api/project-engine/settings",maintenance=url.pathname==="/api/project-engine/maintenance/orphans",path=library||settings||reminder||maintenance?[]:url.pathname.slice(base.length).split("/").filter(Boolean),method=request.method,db=env.WORKSHOP_DB;
 const reviews=url.pathname==="/api/project-engine/reviews";
 const changes=url.pathname==="/api/project-engine/changes";
 const company=url.pathname==="/api/project-engine/responsibilities";
 const partId=/^\/api\/project-engine\/parts\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
 if(!partId&&!reviews&&!changes&&!company&&!library&&!settings&&!reminder&&!maintenance&&(!url.pathname.startsWith(base)||url.pathname!==base&&url.pathname[base.length]!=="/"))return engineJSON({error:"Not found"},404);
 // Send only display capabilities with the record. Writes always recheck
 // the current directory rather than trusting this cached presentation.
 const editing=access&&!access.admin?{editing:{personId:access.personId,engineering:access.can("Engineering"),machining:access.can("Machining"),assembly:access.can("Assembly")}}:{};
 let body;
 try{
  if(partId){
   if(method!=="GET")return engineJSON({error:"Method not allowed"},405);
   await initializeProjectEngine(db,initialPreset);
   return engineJSON(await resolveCompanyPart(db,owner.id,partId));
  }
  if(changes||reviews){
   if(method!=="GET")return engineJSON({error:"Method not allowed"},405);
   await initializeProjectEngine(db,initialPreset);
   return engineJSON(reviews?await revisionQueue(env,owner.id,access?.personId):await changeQueue(env,owner));
  }
  if(company){
   await initializeProjectEngine(db,initialPreset);
   return engineJSON({...await responsibilities(request,env,owner.id,access?.personId),accountName:owner.displayName||"",...(await isPartsOwner(db,owner.id)&&{partsOnly:true})});
  }
  const importing=method==="POST"&&path.length===2&&["import","import-copy"].includes(path[1]);
  if(library&&!["GET","POST","PATCH"].includes(method))return engineJSON({error:"Method not allowed"},405);
  if(reminder?!["GET","POST"].includes(method):settings? !["GET","PATCH"].includes(method):maintenance?method!=="GET":!["GET","POST","PATCH","PUT"].includes(method))return engineJSON({error:"Method not allowed"},405);
  if(maintenance)validateOrphanInventory(url.searchParams);
  if(settings&&method==="PATCH")body=await websiteSettingsBody(request);
  if(!settings&&!reminder&&!importing&&!["GET","PUT"].includes(method))body=await commandBody(request,256000,library&&method==="PATCH");
  if(access&&!projectAccess(access,method,url,body))return departmentDenied();
  if(access&&!access.admin&&body&&path[1]==="items"&&["changes","releases","approvals"].includes(path[3]))body.participantId=access.personId;
  if(path.length&&!uuid(path[0]))throw new ProjectNotFound();
  // Reading a file never creates or migrates a project. Authorize and find it in one query.
  if(method==="GET"&&path.length===3&&path[1]==="files")return await downloadFile(env,path[0],owner.id,path[2],url,ctx);
  await initializeProjectEngine(db,initialPreset);
  if(library&&method==="GET"&&url.searchParams.get("numberHints")==="1")return engineJSON(await numberHints(db,owner.id));
  if(library&&method==="GET"&&url.searchParams.get("navigation")==="1")return engineJSON(await libraryNavigation(db,owner.id));
  if(library&&method==="PATCH")return engineJSON(await changeMembership(db,owner.id,body));
  if(library)return engineJSON(method==="GET"?{...await libraryDirectory(db,owner.id),...editing}:await createStandalone(db,owner.id,body,env));
  if(reminder)return engineJSON(await backupReminderResponse(db,request));
  if(settings){
   const [data,converted]=await Promise.all([websiteSettingsResponse(db,body,env,owner.id),isPartsOwner(db,owner.id)]);
   // The ownership model is read-only account state, not a site preference.
   return engineJSON(converted?{...data,partsOnly:true}:data);
  }
  if(maintenance)return engineJSON(await inventoryProjectOrphans(db,env.PHOTOS,owner.id,url.searchParams));
  if(!path.length){if(method!=="GET")return engineJSON({error:"Method not allowed"},405);if(await isPartsOwner(db,owner.id))return engineJSON({projects:[],partsOnly:true});return engineJSON({projects:await projectDirectory(db,owner.id)});}
  const projectId=path[0];
  // Former build IDs still address engineering data. A stale editor must
  // never turn a retained storage container back into a live project.
  if (method!=="GET" && isWorkspaceChange(path,method,body) && await isPartsOwner(db,owner.id))
   return engineJSON({error:"This account uses Parts. Reopen the part or choose a collection.",code:"PARTS_ONLY"},409);
  if(method==="GET"&&path.length===2&&path[1]==="state"&&url.searchParams.has("workOrderItem"))return engineJSON(await workOrderContext(db,owner.id,projectId,url.searchParams.get("workOrderItem")));
  if(importing){if(await deletionJob(db,projectId))throw new ProjectNotFound("This project ID was permanently deleted. Restore a backup as a new project instead.");return engineJSON(await restoreProject(request,env,owner,projectId,{asCopy:path[1]==="import-copy"}));}
  let input;
  if(body){
   const {operationId,expectedRevision,...data}=body;
   input={projectId,actorId:owner.id,operationId,expectedRevision,payload:{method,path:url.pathname,data,...(access&&!access.admin&&{userId:access.userId})}};
   if(path.length===2&&path[1]==="delete"&&method==="POST")return engineJSON(await deleteProjectStep(env,owner,input,data));
   if(await deletionJob(db,projectId))throw new ProjectNotFound("This project is being permanently deleted.");
   const replay=await replayProjectCommand(db,input);if(replay){if(path.length===4&&path[1]==="steps"&&path[3]==="delete"&&method==="POST")await finishInstructionDeletion(env,projectId,owner.id,operationId);return engineJSON(replay.result);}
   body=data;
   if(path.length===1&&method==="POST")return engineJSON(await commands.createProject(db,input,body,env));
  }
  const project=await ownedProject(db,projectId,owner.id);
  if(input)expectedProject(project,input);
  const [,area,id,action]=path;
  if(area==="archive"&&path.length===2&&method==="POST")return engineJSON(await archiveProject(db,input,project,body));
  if(project.archived_at&&method!=="GET")guardArchivedGroup(area,id,action);
  if(area==="items"&&uuid(id)){
   if(path.length===4&&method==="POST"){
    if(action==="changes")return engineJSON(await afterProductionDecision(await saveChange(env,input,project,id,body,owner),env,owner.id,projectId,id));
    if(action==="releases")return engineJSON(await afterProductionDecision(await releasePart(db,input,project,id,body,owner,env),env,owner.id,projectId,id));
    if(action==="approvals")return engineJSON(await afterProductionDecision(await approveOperation(db,input,project,id,body,owner,env),env,owner.id,projectId,id));
    if(action==="conversations")return engineJSON(await logConversation(db,input,project,id,body,owner));
   }
   if(method==="GET"){
    if(path.length===4&&action==="changes")return engineJSON(await partChanges(env,project,id,owner));
    if(path.length===4&&action==="releases")return engineJSON(await listReleases(db,projectId,id,env,owner.id));
    if(path.length===5&&action==="releases")return engineJSON(await releaseDetail(db,projectId,id,path[4],env,owner.id,owner));
    if(path.length===4&&action==="conversations")return engineJSON(await conversations(db,project,id,url.searchParams));
   }
  }
  if(area==="renumber"&&path.length===2){
   if(method==="GET")return engineJSON(await renumberPreview(db,project));
   if(method==="POST")return engineJSON(await renumberProject(db,input,project,body));
   return engineJSON({error:"Method not allowed"},405);
  }
  if(method==="PUT"&&area==="files"&&path.length===4&&action==="bytes")return engineJSON(await uploadFile(request,env,owner,project,id));
  if(method==="GET"){
   if(area==="items"&&action==="cad-models"&&path.length===4)return engineJSON({releases:await modelReleases(db,owner.id,projectId,id)});
   if(area==="development"&&path.length===2)return engineJSON({projects:await developmentDirectory(db,owner.id,projectId)});
   if(area==="records"&&path.length===4&&action==="delete-preview")return engineJSON(await recordDeletePreview(db,project,id));
   if(area==="occurrences"&&path.length===4&&action==="delete-preview")return engineJSON(await placementDeletePreview(db,project,id));
   if(area==="steps"&&path.length===4&&action==="delete-preview")return engineJSON(await stepDeletePreview(db,project,id));
   if(area==="catalog"&&path.length===2)return engineJSON(await workshopChoices(db,url.searchParams,owner.id));
   if(area==="bom"&&path.length===2){const state=await workspaceState(db,project);return engineJSON({rows:projectBOM(state.items,state.occurrences,url.searchParams.get("occurrence")||null)});}
   if(area==="occurrences"&&path.length===4&&["archive-preview","restore-preview"].includes(action))return engineJSON(await lifePreview(db,project,id,action==="restore-preview"));
   if(area==="export"&&path.length===2)return await exportProject(env,project);
   if(area==="automatic-backups"&&path.length===2)return await automaticBackupsResponse(env,project,url.searchParams.get("id"));
   if(path.length===2&&area==="state"){
    if(url.searchParams.has("placementItem"))return engineJSON(await placementItem(db,project,url.searchParams.get("placementItem")));
    // Only compare after checking current ownership and deletion status.
    const cached=request.headers.get("x-loaded-library-revision");
    if(request.headers.get("x-loaded-project-revision")===project.revision&&(!cached||cached===await libraryRevision(db,owner.id))&& (cached||!await isPartsOwner(db,owner.id)))return engineJSON({unchanged:true});
    const [state,directory]=await Promise.all([workspaceState(db,project),libraryDirectory(db,owner.id,project.id)]);
    return engineJSON({...state,...editing,libraryItems:directory.items,libraryLinks:directory.libraryLinks,manufacturingNotes:directory.manufacturingNotes,librarySpace:directory.librarySpace,...(directory.partsOnly&&{partsOnly:true}),libraryRevision:directory.libraryRevision});
   }
   if(area==="history"&&path.length===2)return engineJSON(await historyPage(db,projectId,url.searchParams));
   if(area==="history"&&path.length===3)return engineJSON(await eventDetail(db,projectId,id));
   if(area==="configurations"&&path.length===3&&uuid(id)){
    const row=decode(await statement(db,"SELECT * FROM engine_configurations WHERE project_id=? AND id=?",projectId,id).first());if(!row)throw new ProjectNotFound("Configuration not found.");return engineJSON(row);
   }
   if(area==="items"&&path.length===4&&action==="restore-preview")return engineJSON(await commands.restorePreview(db,project,id,url.searchParams.get("occurrence")));
  }else{
   if(area==="history"&&path.length===3&&method==="PATCH")return engineJSON(await editRevisionEntry(db,input,project,id,body));
   if(area==="overview"&&path.length===2&&method==="PATCH")return engineJSON(await editOverview(db,input,project,body));
   const engineeringTarget=area==="items"&&action==="selection"?id:area==="files"&&action==="admit"&&body.role==="engineering"?body.itemId:null;
   if(engineeringTarget&&uuid(engineeringTarget)&&await statement(db,"SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",projectId,engineeringTarget).first())return engineJSON({error:"Open the original item to update engineering files or change the Workshop selection."},409);
   if(method==="POST"&&path.length===2&&["library-items","switch-part","link-duplicate"].includes(area)&&Object.hasOwn(body,"sourcePartId")){
    const source=await resolveCompanyPart(db,owner.id,body.sourcePartId);
    if((body.sourceProjectId!==undefined&&body.sourceProjectId!==source.projectId)||(body.sourceItemId!==undefined&&body.sourceItemId!==source.itemId))throw new ProjectNotFound("This part is unavailable.");
    body={...body,sourceProjectId:source.projectId,sourceItemId:source.itemId};
   }
   if(area==="switch-part"&&path.length===2&&method==="POST")return engineJSON(await switchPart(db,input,project,body));
   if(area==="link-duplicate"&&path.length===2&&method==="POST")return engineJSON(await linkDuplicate(db,input,project,body));
   if(area==="items"&&path.length===4&&method==="POST"&&action==="assembly-configurations")return engineJSON(await saveAssemblyConfigurations(db,input,project,id,body));
   if(area==="items"&&path.length===4&&method==="POST"&&action==="variants")return engineJSON(await changeVariant(db,input,project,id,body,env));
   if(area==="library-items"&&path.length===2&&method==="POST")return engineJSON(await useLibraryItem(db,input,project,body));
   if(area==="workshop-items"&&path.length===2&&method==="POST")return engineJSON(await createWorkshopItem(env,input,project,body));
   if(area==="occurrences"){
    if(path.length===3&&method==="POST"&&id==="move")return engineJSON(await movePlacements(db,input,project,body));
    if(path.length===3&&method==="POST"&&id==="undo-move")return engineJSON(await undoPlacementMove(db,input,project,body));
    if(path.length===4&&method==="POST"&&action==="delete")return engineJSON(await deleteUnusedPlacement(db,input,project,id,body));
    if(path.length===4&&method==="POST"&&action==="reorder")return engineJSON(await reorderPlacements(db,input,project,id,body));
    if(path.length===3&&method==="PATCH")return engineJSON(await editPlacement(db,input,project,id,body));
    if(path.length===4&&method==="POST"&&["archive","restore"].includes(action))return engineJSON(await changePlacementLife(db,input,project,id,action==="restore",body));
   }
   if(area==="files"&&method==="POST"){
    if(path.length===3&&id==="prepare")return engineJSON(await prepareFile(db,input,project,body));
    if(path.length===4&&action==="admit")return engineJSON(await admitFile(db,env,input,project,id,body));
   }
   if(path.length===1&&method==="PATCH")return engineJSON(await commands.editProject(db,input,project,body,env));
   if(area==="items"){
    if(path.length===4&&method==="PATCH"&&action==="manufacturing-notes")return engineJSON(await savePartNotes(db,input,project,id,body,access?.user));
    if(path.length===4&&method==="PATCH"&&action==="manufacturing")return engineJSON(await saveManufacturing(db,input,project,id,body,env,access?.user));
    if(path.length===2&&method==="POST")return engineJSON(await commands.createItem(db,input,project,body));
    if(path.length===3&&method==="PATCH")return engineJSON(await commands.editItem(db,input,project,id,body));
    if(path.length===4&&method==="POST"){
     if(action==="delete-source")return engineJSON(await deleteSoftwareSource(db,input,project,id,body));
     if(action==="placements")return engineJSON(await placeExisting(db,input,project,id,body));
     if(action==="selection")return engineJSON(await selectWorkshopProduct(env,input,project,id,body));
     if(action==="revisions")return engineJSON(await commands.editItem(db,input,project,id,body,{revision:true}));
     if(action==="duplicate")return engineJSON(await commands.createItem(db,input,project,body,{from:await itemContext(db,projectId,id)}));
     if(["archive","restore"].includes(action))return engineJSON(await commands.changeItemLife(db,input,project,id,action==="restore",body));
     if(action==="instruction-order")return engineJSON(await orderInstructions(db,input,project,id,body));
     if(action==="steps")return engineJSON(await commands.createStep(db,input,project,id,body));
     if(action==="cad-models")return engineJSON(await recordCadModel(db,input,project,id,body,owner));
     if(action==="cad-sends")return engineJSON(await recordCadSend(db,input,project,id,body));
     if(action==="records")return engineJSON(await commands.createRecord(db,input,project,id,body));
    }
    if(path.length===5&&method==="POST"&&action==="steps"&&path[4]==="reorder")return engineJSON(await commands.reorderSteps(db,input,project,id,body));
   }
   if(area==="steps"){
    if(path.length===4&&method==="POST"&&action==="delete")return engineJSON(await deleteUnusedStep(env,input,project,id,body));
    if(path.length===4&&method==="POST"&&action==="revisions")return engineJSON(await commands.editStep(db,input,project,id,body,{revision:true}));
    if(path.length===4&&method==="POST"&&action==="reorder-records")return engineJSON(await commands.reorderRecords(db,input,project,id,body));
    if(path.length===3&&method==="PATCH")return engineJSON(await commands.editStep(db,input,project,id,body));
    if(path.length===4&&method==="POST"&&["retire","restore"].includes(action))return engineJSON(await commands.changeStepLife(db,input,project,id,action==="restore",body));
   }
   if(area==="records"&&path.length===4&&method==="POST"&&action==="delete")return engineJSON(await deleteUnusedRecord(db,input,project,id,body));
   if(area==="records"&&path.length===3&&method==="PATCH")return engineJSON(await commands.editRecord(db,input,project,id,body));
   if(area==="media"){
    if(path.length===2&&method==="POST")return engineJSON(await addMedia(db,input,project,body,env.PHOTOS));
    if(path.length===3&&method==="POST"&&id==="main-picture")return engineJSON(await selectMainPicture(db,input,project,body));
    if(path.length===3&&method==="POST"&&id==="reorder")return engineJSON(await reorderMedia(db,input,project,body));
    if(path.length===3&&method==="PATCH")return engineJSON(await editMedia(db,input,project,id,body));
    if(path.length===4&&method==="POST"&&action==="remove")return engineJSON(await removeMedia(db,input,project,id,body));
   }
  }
  return engineJSON({error:"Not found"},404);
 }catch(error){
  if(/SHARED_PART_NUMBER/.test(error.message))return engineJSON({error:"A shared part must keep its number while it is linked to other projects."},409);
  if(/PROJECT_DELETING/.test(error.message))return engineJSON({error:"This project is being permanently deleted. Return to Projects to continue its deletion."},409);
  if(/INSTRUCTION_FILE_DELETED/.test(error.message))return engineJSON({error:"This file was permanently deleted with an instruction. Choose a new upload."},409);
  if(error.status)return engineJSON({error:error.message},error.status);
  // D1/internal failures never disclose queries, bindings or file keys.
  if(/D1_|SQLITE|constraint|FOREIGN KEY|database|no such|syntax error/i.test(error.message)){console.error("Project workspace command failed",error);return engineJSON({error:"The save failed. Your draft is retained; retry the same save."},500);}
  return engineJSON({error:error.message},400);
 }
}


// Parentless entries in a converted container are independent originals.
// New ones always enter through the company library, never through an old
// create-project form or the root of a retained tree.
function isWorkspaceChange(path,method,data) {
 const [,area,,action]=path;
 if(path.length===1||["import","import-copy","overview","archive","delete","renumber","development"].includes(area))return true;
 if(method!=="POST")return false;
 if(["items","library-items","workshop-items"].includes(area)&&path.length===2)return !data?.parentId;
 if(area==="items"&&action==="placements")return !data?.parentId;
 return false;
}
