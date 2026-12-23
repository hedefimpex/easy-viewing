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

    # Tarayıcı penceresi: açılır, çubuğun altına yerleşir, tuşlar yakalanır, kapatılır.
    Add-Type -Namespace Test -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr hwnd);
[DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr hwnd, int index);
'@
    $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    function B64([string]$text) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) }
    $edgeArguments = "--no-first-run --user-data-dir=`"$env:TEMP\ev-edge`" --app=data:text/html,deneme"
    $bar = $form.Handle.ToInt64()
    $form.Height = 40
    $helper.StandardInput.WriteLine("WEB $bar $(B64 $edge) $(B64 $edgeArguments) 100 100 800 600")
    Wait-Line "WEBOK $bar"
    foreach ($i in 1..150) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 }
    $page = [Test.Win]::GetForegroundWindow()
    if ($page -eq $form.Handle) { throw 'Tarayıcı penceresi öne gelmedi' }
    if (([Test.Win]::GetWindowLong($page, -20) -band 8) -eq 0) { throw 'Tarayıcı penceresi üstte değil' }
    'OK tarayıcı üstte'
    "pencere: çubuk $($form.Left),$($form.Top) $($form.Width)x$($form.Height)"
    Press 0x20; Wait-Line 'KEY close'
    $helper.StandardInput.WriteLine("UNWEB $bar")
    foreach ($i in 1..150) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 }
    if ([Test.Win]::IsWindow($page)) { throw 'Tarayıcı penceresi kapanmadı' }
    'OK tarayıcı kapandı'
} finally {
    $helper.Kill()
}
