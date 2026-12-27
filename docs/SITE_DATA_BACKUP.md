# One-click whole-site data backup

On Projects, click **Backup all data**. Supported browsers open the system save picker immediately with `BuildingSchmidtDataBackup-YYYY-MM-DD.bsbackup` (Arizona date). The file is streamed directly to the selected destination and committed only after its completion marker and SHA-256 chain verify. Canceling the picker does not start an export. Other browsers use their normal download/save behavior.

The owner-only read-only export includes all application D1 table definitions/rows/indexes/triggers/views from WORKSHOP_DB and every PHOTOS R2 object, including current and legacy projects, Workshop, Info Bits, account data, files, photos and stored backups. It does not call migration/cleanup/delete handlers, create another server-side backup, change retention or call paid AI. Cloudflare-internal tables are excluded. Deployment environment secrets and DNS/account configuration are not application data and are not embedded; source remains versioned in GitHub. The archive records the available deployed version ID.

**My parts and My collections** share one R2 object per saved list profile. The owner retains `directory-layouts/<account>/my-parts.json`. Other profiles use `directory-layouts/<account>/my-parts/<person ID>.json`. Both types of whole-site backup include these objects. Restore them alongside the People directory and part organization under the original account ID. An empty saved list is intentional. Only an owner without a saved list starts with previous pins. No project, inventory or photo records are duplicated.

The save-picker export uses multiple bounded authenticated read requests, behind the same button, to avoid one long Worker request. Data rows and object bytes are streamed in bounded pages/chunks rather than collected into one Worker or browser buffer. Object metadata includes storage keys, HTTP/custom metadata, size and ETag. A rolling SHA-256 chain covers every entry. A final re-read compares database content and object inventory; detected concurrent edits interrupt the export, and the save picker aborts the destination rather than reporting success. This is not a cross-service transactional snapshot: run it while not editing. A browser falling back to native downloads may leave an interrupted partial file; a file without a valid completion marker is not a backup.

Verification/recovery preparation:

```
python scripts/verify-site-backup.py BuildingSchmidtDataBackup-2026-11-25.bsbackup
python scripts/verify-site-backup.py BuildingSchmidtDataBackup-2026-11-25.bsbackup --extract recovery-files
```

The optional extraction creates SQL and object files plus a key/metadata mapping in a new directory. It does not execute SQL, access the network, or overwrite any live website. Whole-site restore is an operator recovery operation into isolated D1/R2 before any production replacement; it is deliberately not a one-click destructive action. Keep the downloaded backup private: it includes private project and account records.

Permanent project deletion remains permanent inside the website, including its automatic backups. It cannot remove independent files previously downloaded to a computer. The backup button never runs automatically before deletion and does not block deletion on a download.

## Offline migration rehearsal

In Website settings → Data backup, choose a verified whole-site copy. If the browser blocks Save As, select **Download in browser** and check that the download finished. This option leaves the backup reminder unchanged. Canceling Save As does not start another download.

From the repository root with dependencies installed, run the candidate code against a trusted archive. Keep the archive and new private destination outside the checkout.

```
node scripts/rehearse-site-backup.mjs /private/site.bsbackup /private/new-rehearsal
```

The command verifies the archive, restores it into empty local D1 and R2 stores, restarts them and checks every restored table and object against the archive. It then runs the project and Workshop migrations before application reads or test writes. A mismatch fails the command. Keep the original archive unchanged and investigate failures in the isolated copy.

After success, inspect `report.json` under `migration`. Each side shows schema versions and counts. Equal versions indicate an already-current schema. Item counts include stored project copies, with shared links counted separately. Placements include archived rows. Balances count stock records across units. The check also compares the underlying IDs, quantities, revision history, file links, object bytes and metadata, movement records, purchase orders and work orders. A zero count means that archive did not exercise that category. No live deployment or hosted restore occurs.

For the synthetic manual and automatic archives, older-schema upgrade and intentional mismatch checks, run `node --test tests/recovery-migration.test.mjs tests/site-backup-recovery-runtime.test.mjs tests/site-backup-verifier.test.mjs tests/project-d1-runtime.test.mjs`.
