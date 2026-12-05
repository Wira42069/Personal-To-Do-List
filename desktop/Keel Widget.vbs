' Launches Keel's ultra-lightweight native Windows Clock / Stopwatch Widget (no console window).
' Compiles data\KeelWidget.exe automatically once via Windows' built-in .NET compiler when missing or updated.
Option Explicit

Dim sh, fso, root, srcFile, exeFile, needsBuild
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
srcFile = root & "\desktop\widget\KeelWidget.cs"
exeFile = root & "\data\KeelWidget.exe"

needsBuild = False
If Not fso.FileExists(exeFile) Then
  needsBuild = True
ElseIf fso.FileExists(srcFile) Then
  If fso.GetFile(srcFile).DateLastModified > fso.GetFile(exeFile).DateLastModified Then needsBuild = True
End If

If needsBuild Then
  sh.CurrentDirectory = root
  sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\desktop\widget\build.ps1""", 0, True
End If

If Not fso.FileExists(exeFile) Then
  MsgBox "Keel Widget couldn't build. Run desktop\widget\build.ps1 in PowerShell to see why.", vbExclamation, "Keel Widget"
  WScript.Quit 1
End If

sh.CurrentDirectory = root
sh.Run """" & exeFile & """ --root """ & root & """", 1, False
