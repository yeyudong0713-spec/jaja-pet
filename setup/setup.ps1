# The Windows side of installing and removing JaJa. Saved as UTF-8 with BOM: Windows PowerShell 5.1 needs it for the Chinese words.
#   ready   can this computer run the pet at all? then ask a running pet to leave        (exit 3: it did not leave)
#   add     Start menu entry, entry in Settings > Apps, start the pet
#   remove  ask, then take away the program. The pet's own data and what is in its stomach always stay.
param([ValidateSet('ready', 'add', 'remove')][string]$Do = 'remove', [switch]$Quiet)
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot; $pet = Join-Path $app 'jaja-node\pet'; $test = $env:JAJA_SETUP_TEST
if ($test) { $menu = "$test\menu"; $startup = "$test\startup"; $key = 'HKCU:\Software\JaJaSetupTest\JaJa'; $name = 'JaJaPetTest' }
else { $menu = [Environment]::GetFolderPath('Programs'); $startup = [Environment]::GetFolderPath('Startup'); $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\JaJa'; $name = 'JaJaPet' }
$en = $env:JAJA_LANG -eq 'en'   # told by setup.mjs; when it is removed: found out below
function Get-Word([string]$zh, [string]$english) { if ($en) { $english } else { $zh } }
$links = 'JaJa 小宠物', 'JaJa', 'JaJa 腾地方', 'JaJa Make room' | ForEach-Object { Join-Path $menu "$_.lnk" }

# Only an entry that points at this copy is ours to take away.
function Remove-OurLink([string]$file) {
  if (-not [IO.File]::Exists($file)) { return }
  $b = [IO.File]::ReadAllBytes($file)
  if ([Text.Encoding]::Unicode.GetString($b).Contains($app) -or [Text.Encoding]::Unicode.GetString($b, 1, $b.Length - 1).Contains($app)) { [IO.File]::Delete($file) }
}
function Request-Leave {
  $e = $null; if ([Threading.EventWaitHandle]::TryOpenExisting($name + 'Leave', [ref]$e)) { [void]$e.Set(); $e.Dispose() }
  for ($i = 0; $i -lt 60; $i++) { $m = $null; if (-not [Threading.Mutex]::TryOpenExisting($name, [ref]$m)) { return $true }; $m.Dispose(); Start-Sleep -Milliseconds 250 }
  return $false
}
function Show-Box([string]$text, [string]$buttons = 'OK', [string]$icon = 'Information') {
  if ($Quiet) { return 'Yes' }
  Add-Type -AssemblyName System.Windows.Forms
  $top = New-Object Windows.Forms.Form -Property @{ TopMost = $true }
  try { return [string][Windows.Forms.MessageBox]::Show($top, $text, (Get-Word 'JaJa 小宠物' 'JaJa'), $buttons, $icon) } finally { $top.Dispose() }
}

if ($Do -eq 'ready') {
  Add-Type -AssemblyName PresentationFramework
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $pet 'link.cs')))
  if (-not (Request-Leave)) { exit 3 }
  exit 0
}

if ($Do -eq 'add') {
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $pet 'link.cs')))
  $list = [IO.File]::ReadAllText((Join-Path $app 'files.json')) | ConvertFrom-Json
  [void][IO.Directory]::CreateDirectory($menu)
  foreach ($l in $links) { Remove-OurLink $l }
  $title = Get-Word 'JaJa 小宠物' 'JaJa'; $link = Join-Path $menu "$title.lnk"
  [JaJa.Link]::Pet($link, $pet)
  [JaJa.Link]::Page((Join-Path $menu ((Get-Word 'JaJa 腾地方' 'JaJa Make room') + '.lnk')), $pet, "$app\node\node.exe")
  $remove = '"{0}\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "{1}\setup.ps1" remove' -f [Environment]::SystemDirectory, $app
  if (-not (Test-Path $key)) { [void](New-Item $key -Force) }
  $text = @{ DisplayName = $title; DisplayVersion = $list.version; Publisher = 'JaJa'; DisplayIcon = "$pet\jaja.ico"; InstallLocation = $app; InstallDate = (Get-Date -Format yyyyMMdd); UninstallString = $remove; QuietUninstallString = "$remove -Quiet" }
  foreach ($n in $text.Keys) { Set-ItemProperty $key $n $text[$n] }
  $number = @{ EstimatedSize = [int](($list.files | Measure-Object size -Sum).Sum / 1KB); NoModify = 1; NoRepair = 1 }
  foreach ($n in $number.Keys) { Set-ItemProperty $key $n $number[$n] -Type DWord }
  # Through Explorer: the pet then does not depend on the installer's window or folder.
  if (-not $test) { Start-Process explorer.exe -ArgumentList "`"$link`"" }
  exit 0
}

try {
  $list = [IO.File]::ReadAllText((Join-Path $app 'files.json')) | ConvertFrom-Json
  $keep = $null; try { $keep = & "$app\node\node.exe" "$app\setup.mjs" left | ConvertFrom-Json } catch { }
  if ($keep) { $en = $keep.lang -eq 'en' } else { $en = (Get-ItemProperty $key -ErrorAction SilentlyContinue).DisplayName -eq 'JaJa' }
  $ask = Get-Word "要卸载 JaJa 小宠物吗？`r`n`r`n它的样子、名字和相处记录会留着，以后重新装还在。" "Remove JaJa?`r`n`r`nIts looks, its name and your time together stay on this computer, in case you install it again."
  if (-not $keep) { $ask += Get-Word "`r`n`r`n没能看到它肚子里还有没有东西。有的话也会留着，不会删。" "`r`n`r`nCould not see whether something is still in its stomach. If so, it stays and is not deleted." }
  elseif ($keep.items -gt 0) { $ask += Get-Word "`r`n`r`n它肚子里还有 $($keep.items) 样东西（$($keep.size)）没放回原处。这些不会删，但卸载以后要重新装回来才能放回去。想先放回去，就点「否」，再右键它，在「清理」里放回。" "`r`n`r`nStill in its stomach: $($keep.items) item(s), $($keep.size). They are not deleted, but you would have to install JaJa again to put them back. To put them back first, choose No, right-click the pet and look under Clean up." }
  if ($keep.flat -gt 0) { $ask += Get-Word "`r`n`r`n压扁过的 $($keep.flat) 个文件夹会保持现在的大小（省着 $($keep.saved)），没有 JaJa 也照常打开和使用。想先变回原来的大小，就点「否」，再到「腾地方」里点「全部变回原样」。" "`r`n`r`nSqueezed folders: $($keep.flat), saving $($keep.saved). They stay small and open as before, also without JaJa. To bring them back to normal size first, choose No and use Bring everything back on the Make room page." }
  if ((Show-Box $ask 'YesNo' 'Question') -ne 'Yes') { exit 0 }
  if (-not (Request-Leave)) { [void](Show-Box (Get-Word '小宠物还开着，关不掉它，所以没有卸载。请先右键它 → 退出，再试一次。' 'The pet is still running and does not close, so nothing was removed. Right-click it, choose Exit, and try again.') 'OK' 'Warning'); exit 3 }

  # Only what the installer put there. The big one first: as long as it is in use, nothing else is touched.
  $files = @('node\node.exe') + @($list.files | ForEach-Object { $_.p.Replace('/', '\') } | Where-Object { $_ -ne 'node\node.exe' }) + 'files.json'
  $n = 0
  foreach ($f in $files) {
    $p = [IO.Path]::GetFullPath((Join-Path $app $f)); if (-not $p.StartsWith("$app\")) { continue }
    while ([IO.File]::Exists($p)) { try { [IO.File]::Delete($p) } catch { if (++$n -gt 60) { throw }; Start-Sleep -Milliseconds 250 } }
  }
  $dirs = @(Get-ChildItem -LiteralPath $app -Recurse -Directory | ForEach-Object FullName | Sort-Object Length -Descending) + $app
  foreach ($d in $dirs) { if (-not [IO.Directory]::EnumerateFileSystemEntries($d).GetEnumerator().MoveNext()) { [IO.Directory]::Delete($d) } }
  foreach ($l in $links) { Remove-OurLink $l }
  # "Start with Windows" only when it points at this copy.
  Remove-OurLink (Join-Path $startup 'JaJa Pet.lnk')
  if (Test-Path $key) { Remove-Item $key -Recurse }
  $end = Get-Word '已经卸载，谢谢你陪过它。' 'JaJa is gone. Thank you for having it.'
  if ($keep) { $end += (Get-Word "`r`n`r`n它的记录留在这里：" "`r`n`r`nIts records stay here:") + "`r`n$($keep.data)" }
  [void](Show-Box $end)
} catch {
  [void](Show-Box ((Get-Word '卸载没有做完：' 'Removing it was not finished:') + "`r`n`r`n$_") 'OK' 'Warning')
  if ($Quiet) { Write-Error $_ -ErrorAction Continue }
  exit 1
}
