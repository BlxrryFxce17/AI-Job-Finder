param([string]$InputPath, [string]$OutputPath)
$ErrorActionPreference = 'Stop'
$office = $null
$document = $null
try {
    $office = New-Object -ComObject Word.Application
    $office.Visible = $false
    $office.DisplayAlerts = 0
    $office.AutomationSecurity = 3
    $office.Options.UpdateLinksAtOpen = $false
    $document = $office.Documents.Open($InputPath, $false, $true, $false)
    $document.ExportAsFixedFormat($OutputPath, 17)
} finally {
    if ($document) { $document.Close(0); [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) }
    if ($office) { $office.Quit(); [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($office) }
}
