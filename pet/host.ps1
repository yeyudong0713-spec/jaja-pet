# Starts the pet: compiles host.cs in memory (Windows' own compiler, nothing is written next to it) and runs it.
# Kept ASCII only so it reads the same under any code page.
$ErrorActionPreference = 'Stop'
try {
  $libs = 'PresentationFramework', 'PresentationCore', 'WindowsBase', 'System.Xaml', 'System.Windows.Forms', 'System.Drawing', 'System.Web.Extensions', 'System.Core'
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'host.cs')) + [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'link.cs'))) -ReferencedAssemblies $libs
  $sandbox = $env:JAJA_SANDBOX; if (-not $sandbox) { $sandbox = [NullString]::Value }
  [JaJa.Pet]::Run($PSScriptRoot, $sandbox)
} catch {
  $log = Join-Path $env:LOCALAPPDATA 'JaJa\pet\errors.txt'; if ($env:JAJA_SANDBOX) { $log = Join-Path $env:JAJA_SANDBOX 'errors.txt' }
  try { [void][IO.Directory]::CreateDirectory((Split-Path $log)); [IO.File]::AppendAllText($log, "$([DateTime]::Now) start: $_ $($_.InvocationInfo.PositionMessage)`r`n") } catch { }
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show("JaJa could not start:`r`n`r`n$_`r`n`r`n$log", 'JaJa')
}
