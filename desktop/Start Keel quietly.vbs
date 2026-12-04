' Starts Keel's background server without opening a window (used by -StartAtLogin).
Option Explicit
Dim sh, fso, root, http, up
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
up = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 800, 800, 800, 800
http.open "GET", "http://127.0.0.1:5335/api/health", False
http.send
If Err.Number = 0 Then
  If http.status = 200 Then up = True
End If
On Error GoTo 0
If Not up And fso.FileExists(root & "\web\dist\index.html") Then
  sh.CurrentDirectory = root
  sh.Run "cmd /c node server\index.js > ""data\server.log"" 2>&1", 0, False
End If
