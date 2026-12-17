# Building Schmidt CAD Helper for Windows

Use Windows 10 or 11 with .NET Framework 4.8 and a synced Dropbox folder on a local fixed drive. The executable is unsigned. Download it from Website Settings, extract it, run BuildingSchmidtCAD.exe and choose your Dropbox folder. It registers the buildingschmidt protocol for the current Windows user and installs under %LOCALAPPDATA%\BuildingSchmidt\CAD Helper. Run the extracted executable again to change the folder or remove the registration and installed copy.

In CAD files, add a local file or edit a Dropbox link. Choose the file or folder and paste the copied relative path into Local path. Save the link. Use the same Dropbox root on each PC, even if the drive or user name differs. The relative path is visible to people with access to that record. Keep a Dropbox web link for other devices. After moving a file, edit the saved path.

Any site may request a protocol launch. Check the full path in the confirmation before opening a trusted file. File types are restricted in Paths.cs. Windows opens the default app for that extension. The helper rejects paths outside the chosen root and redirected paths. The picker replaces clipboard text only after you choose a valid item. The helper makes no network requests. Dropbox itself handles sync.

## Build and test

From this directory in a Windows Developer Command Prompt with .NET Framework 4.8 references, run the following commands.

```bat
csc /nologo /target:winexe /platform:anycpu /optimize+ /out:BuildingSchmidtCAD.exe *.cs
start /wait "" BuildingSchmidtCAD.exe --self-test
echo %errorlevel%
```

Exit code zero indicates success. The Windows test reads the registration, constructs both pickers, checks clipboard API availability, and resolves a temporary file and folder. It does not change registration, display dialogs or launch a CAD application.

For the portable build, use the SDK 10.0.405 Roslyn compiler with its bundled reference assemblies. Set SDK to the versioned SDK directory and run from the repository root.

```sh
dotnet "$SDK/Roslyn/bincore/csc.dll" -nologo -noconfig -nostdlib -deterministic -optimize+ -target:winexe -platform:anycpu -r:"$SDK/ref/netstandard.dll" -r:"$SDK/ref/mscorlib.dll" -out:BuildingSchmidtCAD.exe windows/CadHelper/*.cs
zip -j -X -FS assets/BuildingSchmidtCAD-1.0.zip BuildingSchmidtCAD.exe
```

For a release, update the package version in the website, helper and tests. Exercise setup, picker, opening a trusted CAD file and folder, and removal on a test PC.
