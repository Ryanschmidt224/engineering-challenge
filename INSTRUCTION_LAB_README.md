# Building Schmidt — disconnected design lab

This is a separate working copy of the website for reviewing the Work instructions / Development log split. It is not a production release. PR179 (cleanup and CAD layout) remains separate and awaiting approval.

## Run

Use the repository's Node runtime (Node 22 with SQLite support, or Node 24).

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173/ . The local test server creates a disposable owner, a USB-C power supply project and two parts, then opens the first part. No Cloudflare account, production login, Dropbox connection or paid AI connection is configured. The new lab controller refuses non-localhost use. Do not deploy this copy.

## Try

- Checklist is the default instruction view: plain rows, completion boxes, and a count. Note entries stay informational. Detailed keeps editing, photos, dragging and collapsing available. Checks save separately in this browser and never change the instruction text or development history. Clear checks starts the checklist again.

- Instructions form one continuous ordered sequence, without Assembly/Verification groups. Open/collapse steps and entries. Use Expand all / Collapse all, or select a step in the left list.
- Enter Edit page to expose mutation controls. Use the grips to reorder steps and entries; hold near an instruction-pane edge to scroll it. Entries can move between steps. One nested entry level is supported. Add entry inserts at the end of the selected step; Add nested entry inserts beneath the entry whose menu you used. The editor does not ask you to choose the parent again, and editing keeps the existing placement. Menu movement remains available.
- Detailed keeps its left-hand step list; clicking it scrolls only the instruction pane. Add step and Add entry work directly from View mode and open editing automatically. A title alone can create a step, which opens with Add entry ready.
- Add an Action, Check / measurement, or Note; attach photos to any entry or step. Double-click a photo to view it.
- Add a Development log entry: What are we trying and why? What happened? What did we learn? What next? An optional prototype label groups related attempts.
- Use Update work instructions from a development entry. This opens an editable draft and a destination selector. Cancel changes nothing. Save reviewed instruction explicitly creates/updates a step and retains the original log entry. Existing step entries/photos are retained when updating a step.
- Existing backend records, when present, are shown separately for review and are not moved, deleted or reclassified automatically. The original Revisions / History stays separate.

## Storage

The new instruction/log design saves only in this browser's localStorage, scoped by project and part number. It is not wired into production project commands or cloud backups. It includes a lab change history and Export lab data JSON. Keep an export if the sample work matters. Image attachments are resized for browser storage; a failed save leaves the editor open.

The rest of the copied website uses disposable local SQLite/R2 fixtures. Its sample project IDs/numbers are stable, but those backend fixture changes reset when the server restarts. Open the root URL after a restart to refresh the disposable session. Instructions/logs persist in the same browser while their project/part number stays the same. Clearing browser storage removes them. Real production persistence, data migration decisions and recovery integration are a subsequent release after the design is approved.

## Checks

```sh
npm run check
npm run test:lab
npm run test:lab-browser
```

The lab browser configuration tests this replacement screen. The original production browser suite targets the old instruction structure and is retained unchanged for the production branch.
