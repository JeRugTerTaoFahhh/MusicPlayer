param([int]$RootId, [int]$Seconds)
# One process lists itself plus every descendant (WebView2 runs as children of the app).
function Get-Tree([int]$Root) {
  $all = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property Name,IDProcess,CreatingProcessID,WorkingSetPrivate,WorkingSet,PercentProcessorTime |
    Where-Object { $_.Name -ne '_Total' })
  $ids = @{ $Root = $true }
  do {
    $before = $ids.Count
    foreach ($p in $all) { if ($ids[[int]$p.CreatingProcessID]) { $ids[[int]$p.IDProcess] = $true } }
  } while ($ids.Count -gt $before)
  $all | Where-Object { $ids[[int]$_.IDProcess] }
}
$first = Get-Tree $RootId; $clock = [Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Seconds $Seconds
$last = Get-Tree $RootId; $elapsed = $clock.Elapsed.TotalSeconds
$start = @{}; foreach ($p in $first) { $start[[int]$p.IDProcess] = [double]$p.PercentProcessorTime }
$busy = 0.0
foreach ($p in $last) { $busy += ([double]$p.PercentProcessorTime - [double]$start[[int]$p.IDProcess]) / 1e7 }
@{
  seconds = [math]::Round($elapsed, 1)
  processes = @($last).Count
  privateMB = [math]::Round(($last | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB, 1)
  workingSetMB = [math]::Round(($last | Measure-Object WorkingSet -Sum).Sum / 1MB, 1)
  cpuOneCorePct = [math]::Round(100 * $busy / $elapsed, 2)
  cpuMachinePct = [math]::Round(100 * $busy / $elapsed / [Environment]::ProcessorCount, 3)
} | ConvertTo-Json -Compress
