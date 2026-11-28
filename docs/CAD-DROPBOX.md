# CAD Dropbox links

CAD stays in Dropbox. The website saves a link, inferred details and optional manual overrides. Project Name follows the current feature-tree label. Dropbox part numbers are inferred from filenames containing an identifier with digits; they are not read from SolidWorks custom properties. Unclear values show Not detected. A Folder has no individual file extension. No CAD revision controls are added.

Details refresh when an existing CAD section or the link editor opens, after a new URL is pasted, and through Refresh. The section refresh changes only its displayed metadata; Save link persists the editor's details using the normal version-checked command. Refresh never overwrites manual overrides. Switching back to Use detected details discards overrides. Failed checks leave saved details available. Project and whole-site backups preserve link details, not Dropbox bytes.

## Optional live Dropbox connection

Without credentials, filename/type inference uses only the pasted URL and cannot discover later renames. The interface says this explicitly. For live checks, configure Cloudflare Worker secrets named `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET` for a Dropbox API application supporting app-auth shared-link metadata. Restricted links may require a user-authorized credential instead; `DROPBOX_ACCESS_TOKEN` is supported and takes precedence. A short-lived user token must be renewed outside the website; no account OAuth connection flow is included in this change. Never paste credentials into source code, project fields, issue comments or chat.

The owner-only, same-origin POST endpoint calls only Dropbox's fixed OAuth/token and shared-link metadata API URLs, with bounded timeouts and redirects disabled. It neither downloads CAD files nor changes Dropbox filenames or permissions. Revoked, restricted or unavailable links keep the last saved details and report a check failure. A successful metadata check records its time; URL-only inference never claims a live check succeeded.
