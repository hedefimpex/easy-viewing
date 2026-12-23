# Yardımcıyı gerçek Windows'ta dener: önizleme açıkken basılan tuşlar ana sürece bildirilmeli.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Test -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'

$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = 'powershell.exe'
$start.Arguments = '-NoProfile -STA -ExecutionPolicy Bypass -File "' + (Resolve-Path 'src/main/helper/helper.ps1') + '"'
$start.UseShellExecute = $false
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$helper = [System.Diagnostics.Process]::Start($start)

function Wait-Line([string]$expected) {
    $task = $helper.StandardOutput.ReadLineAsync()
    $deadline = (Get-Date).AddSeconds(30)
    while (-not $task.IsCompleted -and (Get-Date) -lt $deadline) {
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 20
    }
    if (-not $task.IsCompleted) { throw "Beklenen '$expected' gelmedi" }
    if ($task.Result -ne $expected) { throw "Beklenen '$expected', gelen '$($task.Result)'" }
    "OK $expected"
}

function Press([byte]$vk) {
    [Test.Keys]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
    [Test.Keys]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
}

try {
    Wait-Line 'READY'
    $form = New-Object System.Windows.Forms.Form
    $form.TopMost = $true
    $form.Show()
    $form.Activate()
    foreach ($i in 1..50) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 }
    $script:lost = 0
    $form.add_Deactivate({ $script:lost++ })
    $helper.StandardInput.WriteLine("OPEN $($form.Handle.ToInt64())")
    foreach ($i in 1..50) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 }
    if ($script:lost -ne 0) { throw "Önizleme açılırken odak $script:lost kez kayboldu" }
    'OK odak'
    Press 0x20; Wait-Line 'KEY close'
    Press 0x1B; Wait-Line 'KEY close'
    Press 0x4F; Wait-Line 'KEY open'
} finally {
    $helper.Kill()
}
