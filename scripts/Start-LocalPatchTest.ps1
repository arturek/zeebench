[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string] $HardwareRevision,

    [ValidatePattern('^(?!\.{1,2}$)[a-z0-9._-]+\z')]
    [string[]] $ReleaseId,

    [ValidateRange(1, 65535)]
    [int] $PatchPort = 8789,

    [ValidateRange(1, 65535)]
    [int] $DevPort = 5173,

    [string] $FirmwarePatchRepoPath = (Join-Path $PSScriptRoot '../../zeebench-firmware')
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
$hardware = $HardwareRevision.Trim()
if (!$hardware) { throw 'Enter the actual DSO3D12 hardware revision under test.' }

$ids = if ($ReleaseId -and $ReleaseId.Count -gt 0) {
    $ReleaseId
} else {
    $stagingDir = Join-Path $FirmwarePatchRepoPath 'staging'
    @(Get-ChildItem -LiteralPath $stagingDir -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'candidate.json') -PathType Leaf } |
        Sort-Object Name -Descending |
        ForEach-Object { $_.Name })
}
if (-not $ids -or $ids.Count -eq 0) {
    throw "No staged candidate.json releases found under $(Join-Path $FirmwarePatchRepoPath 'staging')."
}

$origin = ([uri] "https://localhost:$PatchPort").GetLeftPart([UriPartial]::Authority)
$releases = foreach ($id in $ids) {
    $candidate = Join-Path $FirmwarePatchRepoPath "staging/$id/candidate.json"
    $release = Get-Content -LiteralPath $candidate -Raw | ConvertFrom-Json
    if ($release.id -cne $id) { throw "The draft catalog entry does not match release ID $id." }
    $release.hardwareRevisions = @($hardware)
    $release.buildInstructionsUrl = "$origin/releases/$id/BUILD.html"
    $release.noticesUrl = "$origin/releases/$id/NOTICES.html"
    $release
}
$catalog = @{ schemaVersion = 1; patchOrigin = $origin; releases = @($releases) } |
    ConvertTo-Json -Depth 10 -Compress

$modules = Join-Path $appRoot 'node_modules'
if (-not (Test-Path -LiteralPath (Join-Path $modules '.bin/vite.cmd') -PathType Leaf)) {
    throw 'Install the ZeeBench dependencies with npm ci before starting the local test.'
}
$cache = Join-Path $modules '.cache/zeebench'
[void] [IO.Directory]::CreateDirectory($cache)
$config = Join-Path $cache ('local-patch-' + [guid]::NewGuid().ToString('N') + '.mjs')
$releaseModule = (Join-Path $appRoot 'src/firmware/releases.ts').Replace('\', '/') | ConvertTo-Json -Compress
$viteConfig = @"
import appConfig from "../../../vite.config.ts";

const releaseModule = $releaseModule;
const catalog = $catalog;

export default {
  ...appConfig,
  plugins: [
    ...appConfig.plugins,
    {
      name: "zeebench-local-patch-catalog",
      apply: "serve",
      enforce: "pre",
      load(id) {
        if (id.split("?", 1)[0] !== releaseModule) return;
        return "import { validatePatchCatalog } from './catalog.ts';\n"
          + "export const firmwarePatchCatalog = validatePatchCatalog(" + JSON.stringify(catalog) + ");";
      },
    },
  ],
};
"@

Push-Location -LiteralPath $appRoot
try {
    [IO.File]::WriteAllText($config, $viteConfig)
    Write-Host "Testing $($ids -join ', ') at http://127.0.0.1:$DevPort with assets from $origin"
    & npm.cmd run dev -- --port $DevPort --strictPort --config $config
    if ($LASTEXITCODE -ne 0) { throw "ZeeBench dev server exited with code $LASTEXITCODE." }
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $config -PathType Leaf) { Remove-Item -LiteralPath $config }
}
