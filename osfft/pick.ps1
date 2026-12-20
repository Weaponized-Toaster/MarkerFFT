# Shows Windows' own file window for the GUI and writes the chosen path to $Out.
param([string]$Mode, [string]$Out, [string]$Start, [string]$Name)
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
if ($Mode -eq 'save') {
    $d = New-Object System.Windows.Forms.SaveFileDialog
    $d.Title = 'Save the sequence as'
    $d.Filter = 'OS sequence (*.sequence)|*.sequence|JSON (*.json)|*.json'
    $d.OverwritePrompt = $false
    $d.FileName = $Name
} else {
    $d = New-Object System.Windows.Forms.OpenFileDialog
    $d.Title = 'Choose a song'
    $d.Filter = 'Audio (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.mp4;*.aac;*.opus;*.webm)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.mp4;*.aac;*.opus;*.webm|All files (*.*)|*.*'
}
if ($Start -and (Test-Path -LiteralPath $Start)) { $d.InitialDirectory = $Start }
$path = ''
if ($d.ShowDialog($owner) -eq 'OK') { $path = $d.FileName }
[IO.File]::WriteAllText($Out, $path, (New-Object Text.UTF8Encoding $false))
