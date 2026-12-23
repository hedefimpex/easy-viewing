param([switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'Helper.cs') -ReferencedAssemblies System.Windows.Forms
if ($SelfTest) { 'COMPILED'; exit 0 }
[EasyViewingHelper]::Run()
