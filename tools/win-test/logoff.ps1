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
"--- sessões antes"; quser
$m = Start-Process mstsc -ArgumentList '/v:127.0.0.2 /w:1024 /h:700' -PassThru
for($i=0;$i -lt 60;$i++){ Start-Sleep 3; if(Test-Path C:\t\app.log){break} }
"--- sessões depois"; quser
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
function Shot($n){ try{ $b=[Windows.Forms.SystemInformation]::VirtualScreen; $bm=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($bm); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bm.Size); $bm.Save("C:\t\$n.png") }catch{"captura falhou: $_"} }
Shot 'tela0'
for($i=0;$i -lt 60;$i++){ if(Test-Path C:\t\PRONTO){break}; Start-Sleep 2 }
"PRONTO: $(Test-Path C:\t\PRONTO)"
$t0=Get-Date; $gone=$false
for($i=0;$i -lt 90;$i++){ $s=(quser 2>$null | Select-String tester); if(-not $s){$gone=$true;break}; if($i -in 2,5,9,15){Shot "tela$i"}; Start-Sleep 1 }
"sessão encerrada: $gone em $([int]((Get-Date)-$t0).TotalSeconds) s"
Start-Sleep 3
"--- processos do app"; Get-Process MultiSocial -ErrorAction SilentlyContinue | Select Id,SessionId,StartTime | ft
$u=(Get-ChildItem C:\Users -Directory | ?{$_.Name -like 'tester*'} | select -First 1).FullName+'\AppData\Roaming\MultiSocial'
"--- $u"
"abertas:"; Get-ChildItem $u\Partitions -ErrorAction SilentlyContinue | select -Expand Name
"cofre:"; Get-ChildItem $u\Vault -ErrorAction SilentlyContinue | %{ "$($_.Name) $($_.Length)" }
"--- app.log"; Get-Content C:\t\app.log
"--- cofre.log"; Get-Content $u\Vault\cofre.log -ErrorAction SilentlyContinue
"--- eventos"; Get-WinEvent -FilterHashtable @{LogName='Application';StartTime=(Get-Date).AddMinutes(-15);Level=2} -MaxEvents 8 -ErrorAction SilentlyContinue | %{ $_.TimeCreated.ToString('HH:mm:ss')+' '+$_.ProviderName+' '+($_.Message -replace '\s+',' ').Substring(0,[Math]::Min(220,$_.Message.Length)) }
node tools\win-test\confere.js "$u"
