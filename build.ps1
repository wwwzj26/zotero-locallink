param([string]$Output = (Join-Path $PSScriptRoot "dist/Zotero-LocalLink.xpi"))
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = Join-Path $PSScriptRoot "addon"
$destination = [IO.Path]::GetFullPath($Output)
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
$temporary = $destination + ".tmp"
if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
[IO.Compression.ZipFile]::CreateFromDirectory($source, $temporary)
[IO.File]::Move($temporary, $destination, $true)
Write-Output $destination
