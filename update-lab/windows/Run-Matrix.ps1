param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference = "Stop"
$resolved = (Resolve-Path -LiteralPath $Root).Path
$items = Get-ChildItem -LiteralPath $resolved -File -Recurse | Sort-Object FullName
$rows = foreach ($item in $items) {
    [ordered]@{
        RelativePath = $item.FullName.Substring($resolved.Length).TrimStart("\\")
        Bytes = $item.Length
        SHA256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}
$rows | ConvertTo-Json -Depth 4

