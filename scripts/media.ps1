# Lists what the media panel of Windows shows, or presses one of its buttons for the song with this title.
param([ValidateSet('list','play','pause','next','previous')][string]$Do, [string]$Title)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Wait-Result($operation, [Type]$type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation)); $task.Wait(); $task.Result }
$manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$properties = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$all = foreach ($s in (Wait-Result ($manager::RequestAsync()) $manager).GetSessions()) {
  try { $song = Wait-Result ($s.TryGetMediaPropertiesAsync()) $properties } catch { continue }
  $info = $s.GetPlaybackInfo()
  [pscustomobject]@{ title = $song.Title; artist = $song.Artist; app = $s.SourceAppUserModelId; status = "$($info.PlaybackStatus)"; canPlay = $info.Controls.IsPlayEnabled; session = $s }
}
if ($Do -eq 'list') { ConvertTo-Json -Compress @($all | Select-Object title, artist, app, status, canPlay); exit }
$target = $all | Where-Object { $_.title -eq [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Title)) } | Select-Object -First 1
if (-not $target) { throw 'no such song in the media panel' }
$press = switch ($Do) { 'play' { $target.session.TryPlayAsync() } 'pause' { $target.session.TryPauseAsync() } 'next' { $target.session.TrySkipNextAsync() } 'previous' { $target.session.TrySkipPreviousAsync() } }
Wait-Result $press ([bool])
