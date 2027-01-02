# BuildingSchmidt CAD for Windows PowerShell 5.1 and SOLIDWORKS desktop.
# The job describes documents. Only the operator chooses a destination.
param([string]$JobPath, [switch]$ValidateOnly)
$ErrorActionPreference = "Stop"

function Number-Key([string]$Number) {
    # Keep a single trailing zero for all-zero suffixes, just like the website.
    return ($Number -replace '(?<![0-9])0+(?=[0-9]+$)', '')
}
function Read-CadJob([string]$Path) {
    $source = Get-Item -LiteralPath $Path
    if ($source -isnot [IO.FileInfo] -or $source.Length -gt 2097152 -or $source.Extension -ine ".bscad") {
        throw "Choose a BuildingSchmidt .bscad job."
    }
    $raw = Get-Content -LiteralPath $source.FullName -Raw -Encoding UTF8
    if (!$raw -or !$raw.TrimStart().StartsWith('{')) { throw "Invalid CAD job." }
    $batch = $raw | ConvertFrom-Json
    if ($batch.format -isnot [string] -or $batch.format -cne "BuildingSchmidt-CAD-1" -or
        $batch.documents -isnot [array] -or $batch.documents.Count -lt 1 -or $batch.documents.Count -gt 500 -or
        @($batch.PSObject.Properties).Count -ne 2) { throw "Invalid CAD job." }
    $seen = @{}
    foreach ($record in $batch.documents) {
        if ($record -isnot [PSCustomObject] -or @($record.PSObject.Properties).Count -ne 5) { throw "Invalid document." }
        $number = $record.number
        $name = $record.name
        if ($number -isnot [string] -or $number -cnotmatch '\A[A-Z0-9_-]{1,76}\z' -or $number -match '-Dev$') {
            throw "Invalid number."
        }
        $key = Number-Key $number
        if ($seen.ContainsKey($key)) { throw "Duplicate number." }
        $seen[$key] = $true
        if ($name -isnot [string] -or !$name.Trim() -or $name.Length -gt 100 -or $name -match '[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]') {
            throw "Invalid name."
        }
        if ($record.type -isnot [string] -or $record.type -cnotin @("assembly","part") -or
            $record.revision -isnot [string] -or $record.revision -cnotmatch '\AX[1-9][0-9]{0,8}\z') {
            throw "Invalid document type or revision."
        }
        $extension = if ($record.type -eq "part") { ".SLDPRT" } else { ".SLDASM" }
        $label = ($name -replace '[<>:"/\\|?*]', '_').TrimEnd([char[]]' .')
        $expected = $number + " - " + $label + $extension
        if (!$label -or $record.file -isnot [string] -or ![string]::Equals($record.file, $expected, [StringComparison]::Ordinal)) {
            throw "File name does not match the reservation."
        }
    }
    return $batch
}
if ($ValidateOnly) { $job = Read-CadJob $JobPath; return }

Add-Type -AssemblyName System.Windows.Forms
try {
    if (!$JobPath) {
        $open = New-Object System.Windows.Forms.OpenFileDialog
        $open.Filter = "BuildingSchmidt jobs (*.bscad)|*.bscad"
        if ($open.ShowDialog() -ne "OK") { return }
        $JobPath = $open.FileName
    }
    $job = Read-CadJob $JobPath
    $folder = New-Object System.Windows.Forms.FolderBrowserDialog
    $folder.Description = "Choose the local folder for the new SOLIDWORKS files"
    if ($folder.ShowDialog() -ne "OK") { return }
    $destination = $folder.SelectedPath
    $existing = @{}
    foreach ($entry in (Get-ChildItem -LiteralPath $destination -Force -File)) {
        if ($entry.Extension -in @(".SLDPRT", ".SLDASM")) {
            $number = ($entry.BaseName -split ' - ', 2)[0] -replace '-Dev$', ''
            $existing[(Number-Key $number)] = $true
        }
    }
    $new = @($job.documents | Where-Object { !$existing.ContainsKey((Number-Key $_.number)) })
    $skipped = $job.documents.Count - $new.Count
    if (!$new.Count) { throw "All numbers already exist in this folder. Nothing was overwritten." }
    foreach ($row in $new) {
        $final = [IO.Path]::Combine($destination, $row.file)
        if ($final.Length -ge 250 -or $destination.Length + 40 -ge 250) { throw "Choose a shorter output path." }
        if (Test-Path -LiteralPath $final) { throw "That path is already in use: $final" }
    }
    $list = ($new | Select-Object -First 12 -ExpandProperty file) -join [Environment]::NewLine
    $prompt = "Create $($new.Count) files in $destination with the SOLIDWORKS default templates? $skipped existing numbers skipped." + [Environment]::NewLine + $list
    if ([System.Windows.Forms.MessageBox]::Show($prompt, "BuildingSchmidt CAD", "OKCancel") -ne "OK") { return }
    $sw = New-Object -ComObject SldWorks.Application
    $sw.Visible = $true
    $templates = @{}
    foreach ($type in ($new.type | Sort-Object -Unique)) {
        $kind = if ($type -eq "assembly") { 2 } else { 1 }
        $templates[$type] = $sw.GetDocumentTemplate($kind, "", 0, 0.0, 0.0)
        if (!$templates[$type] -or !(Test-Path -LiteralPath $templates[$type] -PathType Leaf)) { throw "Set a default $type template in SOLIDWORKS." }
    }
    foreach ($row in $new) {
        $final = [IO.Path]::Combine($destination, $row.file)
        # SOLIDWORKS SaveAs may overwrite existing files. Never pass the final
        # target to SaveAs. File.Move fails if a second job wins the race.
        $stage = [IO.Path]::Combine($destination, ([guid]::NewGuid().ToString("N") + [IO.Path]::GetExtension($final)))
        if (Test-Path -LiteralPath $stage) { throw "Please run this job again." }
        $doc = $sw.NewDocument($templates[$row.type], 0, 0.0, 0.0)
        if (!$doc) { throw "Could not create $($row.file)." }
        try {
            $properties = $doc.Extension.CustomPropertyManager("")
            $fields = @{"Part Number"=($row.number + "-Dev"); "Description"=$row.name; "Revision"=$row.revision}
            foreach ($key in $fields.Keys) {
                if ($properties.Add3($key,30,$fields[$key],2) -ne 0) { throw "Could not set $key on $($row.file)." }
            }
            $errors = 0
            $warnings = 0
            $saved = $doc.Extension.SaveAs($stage,0,1,$null,[ref]$errors,[ref]$warnings)
            if (!$saved -or $errors -or !(Test-Path -LiteralPath $stage -PathType Leaf)) { throw "Save failed for $($row.file) (error $errors)." }
        } finally {
            # An empty title would close the user's active document.
            $title = $doc.GetTitle()
            if ($title) { $sw.CloseDoc($title) }
        }
        [IO.File]::Move($stage,$final)
    }
    [void][System.Windows.Forms.MessageBox]::Show("Created $($new.Count) files. Skipped $skipped existing numbers.", "BuildingSchmidt CAD")
} catch {
    [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "BuildingSchmidt CAD")
    exit 1
}
