$ErrorActionPreference='Continue'
New-Item -ItemType Directory -Force C:\t | Out-Null
icacls C:\t /grant "Everyone:(OI)(CI)F" | Out-Null
Copy-Item tools\win-test\hook.js C:\t\hook.js
robocopy dist\win-unpacked C:\t\app /E /NFL /NDL /NJH /NJS | Out-Null
$pw='Ms-Teste-9182!'
net user tester $pw /add; net localgroup Administrators tester /add; net localgroup "Remote Desktop Users" tester /add
Set-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server' fDenyTSConnections 0
Set-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' UserAuthentication 0
Set-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' SecurityLayer 0
Enable-NetFirewallRule -DisplayGroup "Remote Desktop" -ErrorAction SilentlyContinue
Start-Service TermService
'@echo off
set MS_SELFTEST=C:\t\hook.js
echo inicio %date% %time% >> C:\t\app.log
start "" "C:\t\app\MultiSocial.exe"' | Set-Content -Encoding ascii C:\t\ini.cmd
schtasks /create /f /tn msteste /sc onlogon /ru tester /it /rl limited /tr "C:\t\ini.cmd"
New-Item -Force 'HKCU:\Software\Microsoft\Terminal Server Client' | Out-Null
Set-ItemProperty 'HKCU:\Software\Microsoft\Terminal Server Client' AuthenticationLevelOverride 0 -Type DWord
Set-ItemProperty 'HKCU:\Software\Microsoft\Terminal Server Client' RdpLaunchConsentAccepted 1 -Type DWord
cmdkey /generic:TERMSRV/127.0.0.2 /user:tester /pass:$pw

'Add-Type -Namespace W -Name U -MemberDefinition ''[DllImport("user32.dll",SetLastError=true)] public static extern bool ExitWindowsEx(uint f, uint r);''; $r=[W.U]::ExitWindowsEx(0,0); Add-Content C:\t\app.log "ExitWindowsEx $r $(Get-Date -Format o)"' | Set-Content C:\t\sair.ps1
'powershell -NoProfile -ExecutionPolicy Bypass -File C:\t\sair.ps1 >> C:\t\sair.log 2>&1' | Set-Content -Encoding ascii C:\t\sair.cmd
schtasks /create /f /tn mssair /sc once /st 23:59 /ru tester /it /rl limited /tr "C:\t\sair.cmd" | Out-Null
New-Item -ItemType Directory -Force C:\t\nm | Out-Null; Push-Location C:\t\nm; npm init -y | Out-Null; npm i koffi 2>&1 | Select -Last 2; Pop-Location
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
function Shot($n){ try{ $b=[Windows.Forms.SystemInformation]::VirtualScreen; $bm=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($bm); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bm.Size); $bm.Save("C:\t\$n.png") }catch{} }
$prof={ (Get-ChildItem C:\Users -Directory | ?{$_.Name -like 'tester*'} | select -First 1).FullName+'\AppData\Roaming\MultiSocial' }
foreach($c in $env:CENARIOS.Split(',')){
  "`n================ CENARIO $c"
  Remove-Item C:\t\app.log,C:\t\PRONTO,C:\t\key.txt,C:\t\abre -Recurse -Force -ErrorAction SilentlyContinue
  if(Get-ChildItem C:\Users -Directory | ?{$_.Name -like 'tester*'}){ Remove-Item (& $prof) -Recurse -Force -ErrorAction SilentlyContinue }
  $c | Set-Content -Encoding ascii C:\t\cenario.txt
  $m = Start-Process mstsc -ArgumentList '/v:127.0.0.2 /w:1024 /h:700' -PassThru
  for($i=0;$i -lt 40;$i++){ Start-Sleep 3; if(Test-Path C:\t\app.log){break} }
  for($i=0;$i -lt 60;$i++){ if(Test-Path C:\t\PRONTO){break}; Start-Sleep 2 }
  Get-CimInstance Win32_Process -Filter "Name='MultiSocial.exe'" | %{ $r=if($_.CommandLine -match '--guarda'){'GUARDIAO'}elseif($_.CommandLine -match '--type=(\S+)'){$matches[1]}else{'principal'}; "  proc $($_.ProcessId) pai $($_.ParentProcessId) $r memoria=$([int]($_.PrivatePageCount/1MB))MB cpu=$([math]::Round(($_.KernelModeTime+$_.UserModeTime)/1e7,2))s" }
  if($c -match 'matar'){ for($i=0;$i -lt 60;$i++){ Start-Sleep 1; $u=& $prof; if((Test-Path "$u\Vault\ms-custom-a.msv") -and -not (Test-Path "$u\Vault\selando.lock")){"trancou $i s depois de o app morrer";break} } }
  $t0=Get-Date; $gone=$false; if($c -notmatch 'shutdownl'){ schtasks /run /tn mssair | Out-Null }
  for($i=0;$i -lt 75;$i++){ $s=(quser 2>$null | Select-String tester); if(-not $s){$gone=$true;break}; if($i -in 3,7,10,14,20){Shot "$c-$i"}; Start-Sleep 1 }
  "sessao encerrada: $gone em $([int]((Get-Date)-$t0).TotalSeconds) s"
  if(-not $gone){ $id=((quser | Select-String tester) -split '\s+' | ?{$_ -match '^\d+$'} | select -First 1); logoff $id; Start-Sleep 6 }
  Start-Sleep 3; Stop-Process -Id $m.Id -Force -ErrorAction SilentlyContinue
  $u=& $prof
  "abertas: $((Get-ChildItem $u\Partitions -ErrorAction SilentlyContinue | select -Expand Name) -join ' ')"
  "cofre: $((Get-ChildItem $u\Vault -ErrorAction SilentlyContinue | %{ "$($_.Name)=$($_.Length)" }) -join ' ')"
  "sair: $(Get-Content C:\t\sair.log -ErrorAction SilentlyContinue)"
  "--- app.log"; Get-Content C:\t\app.log
  "--- cofre.log"; Get-Content $u\Vault\cofre.log -ErrorAction SilentlyContinue
  node tools\win-test\confere.js "$u"
}
