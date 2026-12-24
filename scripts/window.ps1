param([int]$Id, [ValidateSet('minimize','restore','close','shot','topmost')][string]$Do, [string]$Out)
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Win {
  public struct Rect { public int L, T, R, B; }
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetLong(IntPtr h, int i);
  public static IntPtr Find(uint id) {
    IntPtr hit = IntPtr.Zero;
    EnumWindows((h, p) => { uint o; GetWindowThreadProcessId(h, out o); var c = new StringBuilder(64); GetClassName(h, c, 64); if (o == id && c.ToString() == "Tauri Window") hit = h; return hit == IntPtr.Zero; }, IntPtr.Zero);
    return hit;
  }
}
'@
[void][Win]::SetProcessDPIAware()
$h = [Win]::Find($Id); if ($h -eq [IntPtr]::Zero) { throw 'no window' }
switch ($Do) {
  'minimize' { [void][Win]::ShowWindow($h, 6) }
  'restore'  { [void][Win]::ShowWindow($h, 9) }
  'close'    { [void][Win]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
  'topmost'  { ([Win]::GetLong($h, -20).ToInt64() -band 8) -ne 0 }
  'shot' {
    $r = New-Object Win+Rect; [void][Win]::GetWindowRect($h, [ref]$r)
    $b = New-Object Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b); $dc = $g.GetHdc()
    [void][Win]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc); $b.Save($Out)
  }
}
