import {commitProjectCommand,CommandConflict,canonicalJSON} from "./project-command.js";
import {entryEvidence} from "./project-part-snapshot.js";
import {revisionSearchLevel} from "../../assets/project-presentation.js";
import {legacyRecordContext} from "../../assets/project-record-context.js";
import {expandProjectSnapshot} from "./project-snapshot-values.js";
import {rows,statement,decode,uuid,ProjectNotFound,addFileLinks,unchangedProject} from "./project-state.js";
const effectiveType="COALESCE(r.type,e.type)";
const activitySearch=`CASE
 WHEN e.type IN ('part_change','part_change_imported') THEN
  COALESCE(json_extract(e.payload,'$.record.what'),'')||' '||COALESCE(json_extract(e.payload,'$.record.why'),'')||' '||
  COALESCE(json_extract(e.payload,'$.record.history[#-1].participantName'),'')||' '||COALESCE(json_extract(e.payload,'$.recordedBy'),json_extract(e.payload,'$.record.history[#-1].recordedByName'),'')||' '||
  COALESCE(json_extract(e.payload,'$.record.history[#-1].note'),'')||' '||
  CASE json_extract(e.payload,'$.action')
    WHEN 'inquiry' THEN COALESCE(json_extract(e.payload,'$.record.history[0].question')||' '||COALESCE(json_extract(e.payload,'$.record.history[0].dimensions'),''),
      (SELECT group_concat(json_extract(q.value,'$.question')||' '||COALESCE(json_extract(q.value,'$.dimensions'),''),' ') FROM json_each(e.payload,'$.record.questions') q),'')
    WHEN 'reply' THEN COALESCE((SELECT COALESCE(json_extract(e.payload,'$.record.history[0].question'),json_extract(q.value,'$.question'))||' '||COALESCE(json_extract(q.value,'$.messages[#-1].note'),'')||' '||
      COALESCE(json_extract(q.value,'$.messages[#-1].work'),'')||' '||COALESCE(json_extract(q.value,'$.messages[#-1].alternative'),'')
      FROM json_each(e.payload,'$.record.questions') q WHERE json_extract(q.value,'$.id')=json_extract(e.payload,'$.record.history[#-1].questionId')),'')
    ELSE '' END
 WHEN e.type IN ('operation_approved','operation_approval_imported','operation_review','operation_review_imported','operation_instructions','operation_instructions_imported') THEN
  COALESCE(json_extract(e.payload,'$.approvedBy'),'')||' '||COALESCE(json_extract(e.payload,'$.reviewedBy'),'')||' '||
  COALESCE(json_extract(e.payload,'$.recordedBy'),'')||' '||COALESCE(json_extract(e.payload,'$.status'),'')||' '||
  COALESCE(json_extract(e.payload,'$.note'),'')||' '||
  COALESCE(json_extract(e.payload,'$.instructionText'),'')
 WHEN e.type IN ('part_released','part_release_imported') THEN COALESCE(json_extract(e.payload,'$.releasedBy'),'')
 WHEN e.type='conversation' THEN
  COALESCE(json_extract(e.payload,'$.participants'),'')||' '||COALESCE(json_extract(e.payload,'$.author'),'')||' '||
  COALESCE(json_extract(e.payload,'$.nextStep'),'')||' '||COALESCE(json_extract(e.payload,'$.date'),'')
 ELSE '' END`;
const searchText=`lower(COALESCE(r.title,e.title)||' '||CASE WHEN r.id IS NULL THEN e.summary ELSE '' END||' '||i.name||' '||i.part_number||' '||COALESCE(json_extract(e.payload,'$.source.part_number'),'')||' '||COALESCE(json_extract(e.payload,'$.entryDetails.whatChanged'),'')||' '||COALESCE(json_extract(e.payload,'$.entryDetails.whyChanged'),'')||' '||COALESCE(json_extract(e.payload,'$.entryDetails.notes'),'')||' '||${activitySearch}||' '||COALESCE(json_extract(e.payload,'$.reason'),'')||' '||COALESCE(json_extract(e.payload,'$.label'),'')||' '||COALESCE((SELECT group_concat(value,' ') FROM json_each(r.fields)),'')||' '||COALESCE(json_extract(e.payload,'$.record_edit.before.title'),'')||' '||COALESCE((SELECT group_concat(value,' ') FROM json_each(e.payload,'$.record_edit.before.fields')),'')||' '||COALESCE((SELECT group_concat(value,' ') FROM json_each(e.payload,'$.record_edit.after.fields')),'')||' '||COALESCE((SELECT group_concat(COALESCE(json_extract(value,'$.label'),'')||' '||COALESCE(json_extract(value,'$.before.value'),'')||' '||COALESCE(json_extract(value,'$.after.value'),''),' ') FROM json_each(e.payload,'$.changes')),''))`;
// Reserve the existing revisions filter for editable draft history.
const releaseEvents=["part_released","part_release_imported","operation_approved","operation_approval_imported","operation_review","operation_review_imported","operation_instructions","operation_instructions_imported"];
const changeEvents=["part_change","part_change_imported"];
const filterTypes={
 revisions:["revision"],releases:releaseEvents,part_changes:changeEvents,conversations:["conversation"],
 instruction_revisions:["instruction_revision"],archives:["archived","removed"],
 activity:[...releaseEvents,...changeEvents,"conversation","cad_model","cad_sent","part_renumbered","component_parent","part_linked","software_source_removed","instruction_revision","record_edited","test","problem","note","change_note","file_replaced","restored","step_retired","step_restored"],
 tests:["test"],problems:["problem"],notes:["note"],
 changes:[...releaseEvents,...changeEvents,"conversation","part_renumbered","component_parent","part_linked","software_source_removed","instruction_revision","record_edited","archived","revision","change_note","file_replaced","removed","restored","step_retired","step_restored"]
};
// Keep release packages out of result lists. Open the event for its evidence.
const listColumns=`e.id,e.project_id,e.item_id,e.type,e.title,e.summary,e.created_at,
 CASE WHEN e.type IN ('part_released','part_release_imported')
   THEN json_object('level',json_extract(e.payload,'$.level'),'source',json_extract(e.payload,'$.source'))
   WHEN e.type IN ('part_change','part_change_imported')
   THEN json_object('changeId',json_extract(e.payload,'$.changeId'),'action',json_extract(e.payload,'$.action'),'source',json_extract(e.payload,'$.source'))
   ELSE e.payload END AS payload`;
function cursorValue(value){
 if(!value)return null;
 try{const parsed=JSON.parse(atob(value.replace(/-/g,"+").replace(/_/g,"/")));if(!uuid(parsed.id)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(parsed.time))throw Error();return parsed;}catch{throw Error("Invalid History cursor. Start from the first page.");}
}
const cursor=row=>btoa(JSON.stringify({time:row.created_at,id:row.id})).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export async function historyPage(db,projectId,params){
 const occurrence=params.get("occurrence")||"";if(occurrence&&!uuid(occurrence))throw Error("Invalid History placement.");
 const type=params.get("type")||"all",scope=params.get("scope")||"",q=(params.get("q")||"").trim().toLowerCase(),limit=Number(params.get("limit")||20),after=cursorValue(params.get("cursor"));
 if(type!=="all"&&!Object.hasOwn(filterTypes,type)||scope&&!uuid(scope)||q.length>180||!Number.isInteger(limit)||limit<1||limit>50)throw Error("Invalid History filter.");
 const conditions=["e.project_id=?"],values=[projectId];
 const instruction=params.get("instruction")||"";if(instruction&&!uuid(instruction))throw Error("Invalid instruction History scope.");
 if(instruction){conditions.push("e.type='instruction_revision' AND json_extract(e.payload,'$.step_id')=?");values.push(instruction);}
 // The Parts editor owns one definition. Project history also includes
 // placement changes to its children. Filter before counting and paging.
 if(params.has("itemOnly")){
  if(params.get("itemOnly")!=="1"||!scope)throw Error("Choose a part for item history.");
  conditions.push("e.item_id=?");values.push(scope);
 }else if(scope){conditions.push("(e.item_id=? OR json_extract(e.payload,'$.parent_item_id')=?)");values.push(scope,scope);}
 if(type!=="all"){conditions.push(effectiveType+" IN("+filterTypes[type].map(()=>"?").join(",")+")");values.push(...filterTypes[type]);}
 if(q){
  const level=revisionSearchLevel(q), ordinary="instr("+searchText+",?)>0";
  if(level===null){conditions.push(ordinary);values.push(q);}
  else{
   conditions.push("("+ordinary+" OR (e.type='revision' AND (json_extract(e.payload,'$.level')=? OR (json_extract(e.payload,'$.level') IS NULL AND lower(e.title)=?))))");
   values.push(q,level,"revision "+level);
  }
 }
 if(occurrence){conditions.push("json_extract(e.payload,'$.occurrence_id')=?");values.push(occurrence);}
 const countConditions=[...conditions],countValues=[...values];
 if(after){conditions.push("(e.created_at<? OR e.created_at=? AND e.id<?)");values.push(after.time,after.time,after.id);}
 const from=`FROM engine_events e JOIN engine_items i ON i.project_id=e.project_id AND i.id=e.item_id LEFT JOIN engine_records r ON r.project_id=e.project_id AND r.id=json_extract(e.payload,'$.record_id')`;
 const result=await db.batch([statement(db,`SELECT ${listColumns},${effectiveType} AS display_type,COALESCE(r.title,e.title) AS display_title,r.event_date,
 COALESCE(json_extract(r.fields,'$.result'),json_extract(r.fields,'$.resolution'),json_extract(r.fields,'$.text'),json_extract(r.fields,'$.changed'),e.summary) AS outcome,
 COALESCE(json_extract(e.payload,'$.source.name'),i.name) AS source_name,COALESCE(json_extract(e.payload,'$.source.part_number'),i.part_number) AS part_number
 ${from} WHERE ${conditions.join(" AND ")} ORDER BY e.created_at DESC,e.id DESC LIMIT ?`,...values,limit+1),statement(db,`SELECT COUNT(*) AS total ${from} WHERE ${countConditions.join(" AND ")}`,...countValues)]);
 const list=result[0].results;
 const selected=list.slice(0,limit).map(decode);return {total:result[1].results[0].total,entries:selected,nextCursor:list.length>limit?cursor(selected.at(-1)):null};
}
export async function eventDetail(db,projectId,id){
 if(!uuid(id))throw new ProjectNotFound("History entry not found.");
 const event=decode(await statement(db,"SELECT * FROM engine_events WHERE project_id=? AND id=?",projectId,id).first());if(!event)throw new ProjectNotFound("History entry not found.");
 if(event.payload.snapshot)event.payload.snapshot=await expandProjectSnapshot(db,projectId,event.payload.snapshot);
 const record=event.payload.record_id?decode(await statement(db,"SELECT * FROM engine_records WHERE project_id=? AND id=?",projectId,event.payload.record_id).first()):null;
 const configIds=[record?.configuration_id,event.payload.configuration_id,event.payload.before,event.payload.after].filter(value=>uuid(value));
 const configurations=[];for(const id of new Set(configIds)){const config=decode(await statement(db,"SELECT * FROM engine_configurations WHERE project_id=? AND id=?",projectId,id).first());if(config)configurations.push(config);}
 const attachments=await rows(db,"SELECT f.* FROM engine_file_links l JOIN engine_files f ON f.project_id=l.project_id AND f.id=l.file_id WHERE l.project_id=? AND l.active=1 AND (l.event_id=? OR l.record_id=?) ORDER BY f.id,l.id",projectId,id,record?.id||"");
 const captured=record?configurations.find(config=>config.id===record.configuration_id)?.snapshot:null;
 const recordContext=event.payload.record_context||legacyRecordContext(captured);
 return {event,record,configurations,attachments,recordContext};
}

export async function editRevisionEntry(db,input,project,id,data){
 if(!uuid(id))throw new ProjectNotFound("Saved revision not found.");
 const event=decode(await statement(db,"SELECT * FROM engine_events WHERE project_id=? AND id=? AND type='revision'",project.id,id).first());
 if(!event)throw new ProjectNotFound("Saved revision not found.");
 if((event.payload.entryRevision??null)!==(data.entryRevision??null))
  throw new CommandConflict("This revision entry was edited. Reopen it to review the current notes before saving.");
 const {details,photos}=await entryEvidence(db,project,data),photoFiles=photos.map(({id,name})=>({id,name}));
 const previous=event.payload.entryDetails||{};
 const normalizedPrevious={whatChanged:previous.whatChanged||"",whyChanged:previous.whyChanged||"",notes:previous.notes||"",photos:previous.photos||[],photoNames:previous.photoNames||{}};
 if(canonicalJSON(details)===canonicalJSON(normalizedPrevious))
  return {...await unchangedProject(db,project,input),entryDetails:details,entryRevision:event.payload.entryRevision??null,photoFiles};
 const links=await rows(db,"SELECT * FROM engine_file_links WHERE project_id=? AND event_id=? AND active=1",project.id,id);
 return commitProjectCommand(db,input,w=>{
  w.editRevisionEntry(id,details);
  for(const link of links){
   if(normalizedPrevious.photos.includes(link.file_id)&&!details.photos.includes(link.file_id))
    w.update("engine_file_links",{active:0},{project_id:project.id,id:link.id,active:1});
  }
  addFileLinks(w,project.id,{event_id:id},photos.filter(file=>!links.some(link=>link.file_id===file.id)));
  return {eventId:id,entryDetails:details,entryRevision:w.revision,photoFiles};
 });
}
