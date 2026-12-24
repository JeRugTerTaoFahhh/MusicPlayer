param([string]$Out)
# Makes short tones as MP3, FLAC and M4A with Windows' own encoders.
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.Transcoding.MediaTranscoder,Windows.Media.Transcoding,ContentType=WindowsRuntime]
[void][Windows.Media.MediaProperties.MediaEncodingProfile,Windows.Media.MediaProperties,ContentType=WindowsRuntime]
[void][Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$ext=[System.WindowsRuntimeSystemExtensions].GetMethods()
$op=$ext|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'}|select -First 1
$ap=$ext|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1'}|select -First 1
function Wait-Op($o,$t){$k=$op.MakeGenericMethod($t).Invoke($null,@($o));$k.Wait();$k.Result}
function New-Wav($path,$seconds,$hz){$rate=44100;$n=$rate*$seconds;$ms=New-Object IO.MemoryStream;$w=New-Object IO.BinaryWriter $ms
 $w.Write([Text.Encoding]::ASCII.GetBytes('RIFF'));$w.Write([int](36+$n*2));$w.Write([Text.Encoding]::ASCII.GetBytes('WAVEfmt '));$w.Write(16);$w.Write([int16]1);$w.Write([int16]1);$w.Write($rate);$w.Write($rate*2);$w.Write([int16]2);$w.Write([int16]16);$w.Write([Text.Encoding]::ASCII.GetBytes('data'));$w.Write([int]($n*2))
 $cycle=New-Object byte[] ($n*2);for($i=0;$i -lt $rate;$i++){$v=[BitConverter]::GetBytes([int16](600*[math]::Sin(2*[math]::PI*$hz*$i/$rate)));$cycle[2*$i]=$v[0];$cycle[2*$i+1]=$v[1]}
 for($s=1;$s -lt $seconds;$s++){[Array]::Copy($cycle,0,$cycle,$s*$rate*2,$rate*2)};$w.Write($cycle);[IO.File]::WriteAllBytes($path,$ms.ToArray())}
$q=[Windows.Media.MediaProperties.AudioEncodingQuality]::Medium
$dir=Wait-Op ([Windows.Storage.StorageFolder,Windows.Storage,ContentType=WindowsRuntime]::GetFolderFromPathAsync($Out)) ([Windows.Storage.StorageFolder])
foreach($s in @(@('long tone.mp3',180,220),@('short tone.flac',8,330),@('middle tone.m4a',20,440))){
 $wav=Join-Path $Out 'source.wav'; New-Wav $wav $s[1] $s[2]
 $src=Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($wav)) ([Windows.Storage.StorageFile])
 $dst=Wait-Op ($dir.CreateFileAsync($s[0],[Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
 $p=switch([IO.Path]::GetExtension($s[0])){'.mp3'{[Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp3($q)}'.flac'{[Windows.Media.MediaProperties.MediaEncodingProfile]::CreateFlac($q)}'.m4a'{[Windows.Media.MediaProperties.MediaEncodingProfile]::CreateM4a($q)}}
 $prep=Wait-Op ((New-Object Windows.Media.Transcoding.MediaTranscoder).PrepareFileTranscodeAsync($src,$dst,$p)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
 if(-not $prep.CanTranscode){throw "$($s[0]) $($prep.FailureReason)"}
 $ap.MakeGenericMethod([double]).Invoke($null,@($prep.TranscodeAsync())).Wait()
 Remove-Item $wav
}
Get-ChildItem $Out | Select-Object Name,Length
