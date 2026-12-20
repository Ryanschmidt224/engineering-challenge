# Part changes

Open the original part in **Parts → Revisions / History**. The current release and working draft appear together. Choose **New entry** to ask a question, request a change or log a conversation. Choose the person whose action you are recording. The signed-in administrator and the named participant are recorded separately. These are in-app queues. They do not send email or expand access for a task-only or vendor login. The person filter changes what is shown within the administrator's account.

## Ask a question

Use **Change inquiry** to enter one proposed change, question and optional details. Click **Add image**, drop an image or paste a screenshot before choosing people in **Send to**. Everyone selected gets the same message and images. Each person can answer separately. Existing inquiries keep their original questions and images.

Open **My Work → Questions** and select the person. **For me** shows questions to answer. **Sent** tracks one row per inquiry and shows how many people answered. The focused view shows one question. Expand **View full inquiry** to see the discussion.

Answer **No impact expected**, **Changes expected** or **Need more information**. A proposed alternative and estimates are optional. Corrections preserve earlier replies. An inquiry can be closed without collecting every reply. Converting it to a change carries its discussion and attachments forward. An inquiry never authorizes a change or delays work. Use the summary action to record an important discussion in the change log.

## Make a decision

Choose **Request change**. Check **Change already made** to document work already performed. Both cases require an owner decision. Choose when each action is due. The owner and assigned people are included automatically. **My Work → Change requests** lists decisions, work and notifications. **Sent** shows the requests you made. A converted inquiry moves here with its original discussion. A notification's viewed status is local to that browser. **My Work → Responsibilities** can filter parts by open requests and inquiries.

The part owner accepts the request into the draft, asks for details or declines with a reason. The administrator is the fallback when no active part owner is assigned. Transfer ownership in Responsibilities to move pending decisions. A decline leaves the issued revision unchanged. Resubmit to continue the same record.

Record concerns separately. The part owner reviews a concern, with escalation to the project owner or administrator if necessary. Both adjusting the plan and proceeding require a reason. Adjusting the plan reopens work and requires fresh checklist answers.

## Confirm the release

Use **Edit page → Revisions / History → Release for manufacture** on the original. Resolve unanswered formal requests, open concerns and actions due before release. For each applicable row select **Yes** for updated, **No** for reviewed without an update, or **In process** to defer. Blank and in-process rows hold release. Check related items individually or accept all as unaffected and override exceptions. Open linked requests for affected parts. Free-text tools and fixtures link automatically only when a unique part number matches. Check dependencies outside the site separately.

**Save checklist** stores answers and impact decisions. Edited release summaries and files selected in the dialog are submitted at release. Confirm the revision on behalf of its owner and release it once. The [issued design](PART_RELEASES.md) keeps the checklist and operation flags. Without a pending formal change the ordinary release process is unchanged.

An action due before manufacture can wait through engineering release. Complete it from My Work or the part. An operation action holds the corresponding review. A part-wide action holds new production. Use [Revision Reviews](PART_RELEASES.md#review-a-manufacturing-operation) for operation approvals and decisions on active orders. Existing orders keep their saved routes.

## Find an earlier decision

Open changes show who acts next. The summary action keeps a conversation with the original thread, even after conversion. Releases and discussions groups closed work by issued revision and keeps discussions without a release together. Open the activity log for individual events or draft checkpoints for earlier working copies.

## Recovery

The original part holds sequenced change events. Issuing the design, closing its accepted changes and advancing the draft share one revision-checked transaction. Whole-site recovery restores active work. A project import keeps historical evidence and attachments read-only. The release workflow uses the existing schema. Use a Worker with change support to preserve release and production checks after restoring data.
