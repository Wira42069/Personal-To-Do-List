' Opens Keel's independent Desktop Clock / Stopwatch Widget quietly (no console window).
' Works standalone even when Keel's main app or server isn't running, and syncs live whenever Keel is open.
Option Explicit

Dim sh, fso, root, electronExe, widgetEntry
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
electronExe = root & "\node_modules\electron\dist\electron.exe"
widgetEntry = root & "\desktop\widget\main.cjs"

If Not fso.FileExists(electronExe) And fso.FileExists(root & "\node_modules\electron\install.js") Then
  sh.CurrentDirectory = root
  sh.Run "cmd /c node node_modules\electron\install.js", 1, True
End If

If Not fso.FileExists(electronExe) Or Not fso.FileExists(root & "\web\dist\index.html") Then
  sh.CurrentDirectory = root
  sh.Run "cmd /c npm install --no-audit --no-fund && npm run build", 1, True
End If

If Not fso.FileExists(electronExe) Then
  MsgBox "Keel Widget couldn't find Electron. Run ""npm install"" in:" & vbCrLf & root, vbExclamation, "Keel Widget"
  WScript.Quit 1
End If

' Clear ELECTRON_RUN_AS_NODE in case launched from an Electron-hosted parent process
On Error Resume Next
sh.Environment("PROCESS").Remove "ELECTRON_RUN_AS_NODE"
On Error GoTo 0

sh.CurrentDirectory = root
sh.Run """" & electronExe & """ """ & widgetEntry & """", 0, False
