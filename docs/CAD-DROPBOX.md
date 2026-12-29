# CAD files

## PDF drawings

Use **Add PDF drawing** on a project, part or subassembly to save a PDF of up to 20 MB. Each upload creates a dated copy, even when the filename is unchanged. Click the filename to download it. Project Details lists drawings from active parts and subassemblies once per item, even when the item appears in several places.

Project backups contain the PDF files. A saved part revision keeps the drawings attached when it was recorded. **Remove PDF** hides the drawing from the current CAD list and keeps the stored file and saved revisions.

## Dropbox links

Native CAD files stay in Dropbox. The website saves a link, the detected Dropbox name, inferred details and optional manual overrides. Project Name follows the current feature-tree label; Dropbox name is an independent filename/folder name. The CAD reading section displays Dropbox name and File type in standard label/value rows. The editor omits the redundant Dropbox part number field and separate-number explanation. Earlier stored inferred numbers remain compatible with existing backups; the project/part number remains on its normal identity screen. Unclear values show Not detected. A Folder has no individual file extension. No CAD revision controls are added.

Details refresh when an existing CAD section or the link editor opens, after a new URL is pasted, and through Refresh. The section refresh changes only its displayed metadata; Save link persists the editor's details using the normal version-checked command. Refresh never overwrites manual part-number/type overrides. A live Dropbox rename updates the name; URL-only inference preserves an already known name. Switching back to Use detected details discards overrides. Failed checks leave saved details available. Project and whole-site backups preserve link details, not Dropbox bytes.

## Optional live Dropbox connection

Without credentials, filename/type inference uses only the pasted URL and cannot discover later renames. The interface says this explicitly. For live checks, configure Cloudflare Worker secrets named `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` for a Dropbox API application supporting app-auth shared-link metadata. Restricted links may require a user-authorized credential instead; `DROPBOX_ACCESS_TOKEN` is supported and takes precedence. A short-lived user token must be renewed outside the website; no account OAuth connection flow is included in this change. Never paste credentials into source code, project fields, issue comments or chat.

The owner-only, same-origin POST endpoint calls only Dropbox's fixed OAuth/token and shared-link metadata API URLs, with bounded timeouts and redirects disabled. It neither downloads CAD files nor changes Dropbox filenames or permissions. Revoked, restricted or unavailable links keep the last saved details and report a check failure. A successful metadata check records its time; URL-only inference never claims a live check succeeded.

## Software shortcuts

In **Software files → Add file or link**, **Upload file** saves directly to the private Building Schmidt record by default. For an external file, choose **Dropbox download** for a shared Dropbox URL or **Internal shortcut** for a file or folder under the same synced root as CAD. Each entry uses one destination. Add separate entries if you need both. **Upload file** stores a file with the item.

Use **Edit → Delete** to remove one entry from the current list. Confirm the name before deleting. Uploaded files stay in project history. Dropbox and local files stay in place. Earlier entries with two destinations remain readable. Choose which destination to keep when editing one of them.

Install or update to Windows helper 1.1 from Website Settings → Dropbox on this PC. The update keeps the registered protocol and existing Dropbox folder. CAD links and the previous helper package remain compatible. Supported IDE project files open in their associated app after confirmation. Source scripts and text open in Notepad; executables and other file types only open the containing folder. Keep projects in synced Dropbox and use a folder shortcut for your usual IDE workflow.
