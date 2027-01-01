# Software

**Knowledge → Software** shows the current release of each application. A visitor can open LabelingSchmidt, download the offline editor or install either Windows application. Only the current Windows installers and portable ZIP belong in `assets/software/`. The deployment checks the file names and contents before copying them.

## Save a master

The owner signs in, opens **Knowledge → Software** and chooses **Save private master** on the matching application. Select the original versioned source ZIP. The site verifies its SHA-256 digest before creating or updating a Software part. Its source appears under **Software files** and the owner can download it directly from Software. Keep the ZIP under 20 MB. The application preserves unrelated files, shortcuts and approved part revisions.

A new software file defaults to **Upload file** in Building Schmidt. Dropbox and internal shortcuts are still available. The program version and the part's revision letter serve different purposes. Uploading source does not approve or release an engineering draft.

## Release Simple Snip

Every new Simple Snip version updates **Knowledge → Software** in the same release. Keep the private master outside Git. The public downloads use Microsoft .NET Desktop Runtime 10 (x64). The full Windows packages include the runtime.

In the private source folder, set the version once in `src/SimpleSnip/SimpleSnip.csproj`. Run `python3 release.py /path/to/engineering-challenge /private/new-release "What changed"` with a new output folder. The command runs the Page Scroll tests, checks the Windows installer against the portable app and prepares the website release automatically. An ordinary debug build leaves the website untouched.

If the release was built elsewhere, use its original private source ZIP. It contains the two verified website packages, a change note and the source. Run this once from a clean site checkout with Python 3 and Node.js installed, substituting the version being published.

```sh
npm run release:software -- /private/SimpleSnip_1.56_Source.zip
```

The importer reads the package as data. It checks the version and copies only the named MSI and portable ZIP to `assets/software/`. It replaces the previous public pair and appends their checksums, the master fingerprint and notes to `software/releases.json`. The ledger key and article anchor still use SnippingSchmidt so earlier records and links continue to work. A matching private part under an earlier name keeps its identity. Resolve duplicate names in Parts before saving a master.

Run the site checks below, review the release PR, then verify both live downloads against the log after deployment. Never publish a source ZIP or change a part's engineering revision to reflect an app version.

## Release LabelingSchmidt

1. Start from the private master in Building Schmidt. Increase the program version, for example from 1.00 to 1.01. Update the window title, Windows file and installer versions, and the editor title where applicable. Keep the upgrade family stable. Verify upgrade and removal on Windows.
2. Keep the source ZIP outside the public repository. Name it with the application name and the new version followed by `_Source.zip`. Exclude private label templates and printer settings from public downloads.
3. Replace the corresponding installer in `assets/software/` with the new `LabelingSchmidt_1.01_x64.msi`. Use the exact same generic `software/LabelingSchmidt.html` for the browser, offline and MSI builds.
4. Record the release from the repository root. Adapt the version, path and release note to the build.

```sh
npm run release:software -- LabelingSchmidt 1.01 /private/LabelingSchmidt_1.01_Source.zip "Describe the change for users."
npm run build:assets
npm run check
npm run test:browser
```

5. Review the pull request and wait for the checks. The release log is append-only. Commit the current public files and the log, which contains release details and digests. The source ZIP stays outside Git and the deployed web assets.
6. Verify the new downloads on the live site. Save the matching master from the owner account and download it again to confirm the transfer.

## Labels

Click the text on a label to type. Use the move handle to reposition it. The first visible text line supplies the filename. The name at the top can override it. Clear the name to resume automatic naming.

**Print** or **Ctrl+P** previews the black-and-white label at 300 dpi. The Windows app can send the artwork to an installed Zebra GX430t ZPL queue. Choose a printer, check the stock and start with one copy. The app remembers the last queue after Windows accepts a job. Check the first label for placement and scan any codes. A queued job can still be waiting for paper, ribbon or a connection.

Direct printing supports widths from 0.75 to 4 inches. For a different printer, select **System dialog**. The browser and offline editor use this dialog for all printing. Match the paper size, set scale to 100%, and turn off margins, headers and footers. Printing needs no BarTender license or template.

**Save .btw** or **Ctrl+S** creates a BarTender copy. **Save project** or **Ctrl+Shift+S** keeps an editable .label.json file. **Export → Choose folder** sets a local destination for PNG and .btw files. A duplicate filename gets a number. The browser may ask again for write permission. **Reset** returns to Windows Save As or browser downloads.

Experimental .btw export requires a compatible BarTender 11.8 text template on 3.9 × 2 inch stock. The template can retain printer settings and personal information. Use a trusted file, choose whether to remember it on this device and verify the result in Designer. Use PNG for artwork and codes when sharing outside the editor.
