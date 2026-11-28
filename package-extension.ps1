# Package only extension runtime files. Load the extension directory for local use.
$workspaceRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$extensionRoot = Join-Path $workspaceRoot 'extension'
$outputDirectory = Join-Path $workspaceRoot 'dist-extension'
$manifest = Get-Content -LiteralPath (Join-Path $extensionRoot 'manifest.json') -Raw | ConvertFrom-Json
$runtimeFiles = @('manifest.json', 'README.md', 'popup.js', 'popup-theme.css', 'workspace.html', 'workspace.js', 'workspace.css')
$runtimeFiles += $manifest.background.service_worker
$runtimeFiles += $manifest.action.default_popup
$runtimeFiles += $manifest.icons.psobject.Properties.Value
foreach ($entry in $manifest.content_scripts) {
    $runtimeFiles += $entry.js
    $runtimeFiles += $entry.css
}
$runtimeFiles = $runtimeFiles | Sort-Object -Unique
Add-Type -AssemblyName System.IO.Compression
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$archivePath = Join-Path $outputDirectory ("jobfinder-copilot-" + $manifest.version + ".zip")
$stream = [IO.File]::Open($archivePath, [IO.FileMode]::Create)
$archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($relativePath in $runtimeFiles) {
        $sourcePath = [IO.Path]::GetFullPath((Join-Path $extensionRoot $relativePath))
        if (!$sourcePath.StartsWith($extensionRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Extension file is outside the source directory."
        }
        $entry = $archive.CreateEntry($relativePath.Replace('\', '/'))
        $entryStream = $entry.Open()
        $sourceStream = [IO.File]::OpenRead($sourcePath)
        try { $sourceStream.CopyTo($entryStream) }
        finally { $sourceStream.Dispose(); $entryStream.Dispose() }
    }
}
finally { $archive.Dispose(); $stream.Dispose() }
Write-Host "Packaged $archivePath"
