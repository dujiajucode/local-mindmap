$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$productName = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $project 'package.json') | ConvertFrom-Json).productName
$node = (Get-Command node.exe).Source
$launcher = Join-Path $project 'scripts\launch.mjs'
$icon = (Resolve-Path -LiteralPath (Join-Path $project 'desktop\smm-file.ico')).Path
$classes = 'HKCU:\Software\Classes'
$program = Join-Path $classes 'LocalMindMap.Smm'
$defaultIcon = Join-Path $program 'DefaultIcon'
$association = Join-Path $classes '.smm\OpenWithProgids'
$openCommand = Join-Path $program 'shell\open\command'

foreach ($key in @($program, $defaultIcon, (Join-Path $program 'shell'), (Join-Path $program 'shell\open'), $openCommand, (Join-Path $classes '.smm'), $association)) {
    if (-not (Test-Path -LiteralPath $key)) {
        New-Item -Path $key | Out-Null
    }
}
Set-Item -LiteralPath $program -Value $productName
Set-Item -LiteralPath $defaultIcon -Value ('"{0}",0' -f $icon)
Set-Item -LiteralPath $openCommand -Value ('"{0}" "{1}" "%1"' -f $node, $launcher)
New-ItemProperty -LiteralPath $association -Name 'LocalMindMap.Smm' -PropertyType String -Value '' -Force | Out-Null

if (-not ('LocalMindMap.Shell' -as [type])) {
    Add-Type -Namespace LocalMindMap -Name Shell -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void SHChangeNotify(uint eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
'@
}
$associationChanged = 0x08000000
[LocalMindMap.Shell]::SHChangeNotify($associationChanged, 0, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Output "In File Explorer, use Open with on an .smm file and choose $productName as the default."
