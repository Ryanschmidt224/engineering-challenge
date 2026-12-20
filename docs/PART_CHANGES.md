# Part changes

Open an original under **Parts → Revisions / History → Part changes**. Choose the person whose action you are recording. The signed-in administrator and the named participant are recorded separately. These are in-app queues. They do not send email or expand access for a task-only or vendor login. The person filter changes what is shown within the administrator's account.

## Ask a question

Use **Change inquiry** to ask selected people about a proposed change. Give each person their own question and optional dimensions and image. Open **Tasks → My questions** and select the person. The focused view shows one question. Expand **View full inquiry** to see the discussion.

Answer **No impact expected**, **Changes expected** or **Need more information**. A proposed alternative and estimates are optional. Corrections preserve earlier replies. An inquiry can be closed without collecting every reply. Converting it to a change carries its discussion and attachments forward. An inquiry never authorizes a change or delays work. Use the summary action to record an important discussion in the change log.

## Make a decision

Use **Request change** to ask for a decision or **Change initiated** to describe a change and assign work. Choose when each action is due. The owner and assigned people are included automatically. **Tasks → Changes** lists decisions, work and notifications. A notification's viewed status is local to that browser. **My Responsibilities** can filter parts by open requests and inquiries.

The part owner accepts the request into the draft, asks for details or declines with a reason. The administrator is the fallback when no active part owner is assigned. Transfer ownership in My Responsibilities to move pending decisions. A decline leaves the issued revision unchanged. Resubmit to continue the same record.

Record concerns separately. The part owner reviews a concern, with escalation to the project owner or administrator if necessary. Both adjusting the plan and proceeding require a reason. Adjusting the plan reopens work and requires fresh checklist answers.

## Confirm the release

Use **Edit page → Revisions / History → Release for manufacture** on the original. Resolve unanswered formal requests, open concerns and actions due before release. For each applicable row select **Yes** for updated, **No** for reviewed without an update, or **In process** to defer. Blank and in-process rows hold release. Check related items individually or accept all as unaffected and override exceptions. Open linked requests for affected parts. Free-text tools and fixtures link automatically only when a unique part number matches. Check dependencies outside the site separately.

**Save checklist** stores answers and impact decisions. Edited release summaries and files selected in the dialog are submitted at release. Confirm the revision on behalf of its owner and release it once. The [issued design](PART_RELEASES.md) keeps the checklist and operation flags. Without a pending formal change the ordinary release process is unchanged.

An action due before manufacture can wait through engineering release. Complete it from Tasks or the part before starting new work on that revision. Operation instruction approvals are still required separately. Existing orders keep their saved routes.

## Recovery

The original part holds sequenced change events. Issuing the design, closing its accepted changes and advancing the draft share one revision-checked transaction. Whole-site recovery restores active work. A project import keeps historical evidence and attachments read-only. The release workflow uses the existing schema. Use a Worker with change support to preserve release and production checks after restoring data.
