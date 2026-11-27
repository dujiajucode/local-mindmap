$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$node = (Get-Command node.exe).Source
$launcher = Join-Path $project 'scripts\launch.mjs'
$classes = 'HKCU:\Software\Classes'
$program = Join-Path $classes 'LocalMindMap.Smm'
$association = Join-Path $classes '.smm\OpenWithProgids'
$openCommand = Join-Path $program 'shell\open\command'

foreach ($key in @($program, (Join-Path $program 'shell'), (Join-Path $program 'shell\open'), $openCommand, (Join-Path $classes '.smm'), $association)) {
    if (-not (Test-Path -LiteralPath $key)) {
        New-Item -Path $key | Out-Null
    }
}
Set-Item -LiteralPath $program -Value 'Local Mind Map'
Set-Item -LiteralPath $openCommand -Value ('"{0}" "{1}" "%1"' -f $node, $launcher)
New-ItemProperty -LiteralPath $association -Name 'LocalMindMap.Smm' -PropertyType String -Value '' -Force | Out-Null
Write-Output 'In File Explorer, use Open with on an .smm file and choose Local Mind Map as the default.'
