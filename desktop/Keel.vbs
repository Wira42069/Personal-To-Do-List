' Opens Keel in its own window, like a desktop app.
' If Keel isn't running yet, it starts quietly in the background first (no console window).
' Closing the window leaves Keel running so Obsidian, BinusMaya and the other syncs keep working.
' To stop it completely, use "Stop Keel" in the Start menu.
Option Explicit

Const PORT = 5335
Dim sh, fso, root, url, route, edge, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
route = "/today"
If WScript.Arguments.Count > 0 Then
  If Left(WScript.Arguments(0), 1) = "/" Then route = WScript.Arguments(0)
End If
url = "http://localhost:" & PORT & "/#" & route

Function KeelRunning()
  Dim http
  KeelRunning = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 800, 800, 800, 800
  http.open "GET", "http://127.0.0.1:" & PORT & "/api/health", False
  http.send
  If Err.Number = 0 Then
    If http.status = 200 And InStr(http.responseText, """keel""") > 0 Then KeelRunning = True
  End If
  On Error GoTo 0
End Function

If Not KeelRunning() Then
  ' First run (nothing installed or built yet): let the visible starter handle it and show progress.
  If Not fso.FolderExists(root & "\node_modules") Or Not fso.FileExists(root & "\web\dist\index.html") Then
    sh.Run """" & root & "\Start Keel.cmd""", 1, False
    WScript.Quit
  End If
  If Not fso.FolderExists(root & "\data") Then fso.CreateFolder root & "\data"
  sh.CurrentDirectory = root
  sh.Run "cmd /c node server\index.js > ""data\server.log"" 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 250
    If KeelRunning() Then Exit For
  Next
  If Not KeelRunning() Then
    MsgBox "Keel didn't start. The reason is in:" & vbCrLf & root & "\data\server.log" & vbCrLf & vbCrLf & _
      "Running ""Start Keel.cmd"" in that folder shows the error too.", vbExclamation, "Keel"
    WScript.Quit 1
  End If
End If

' Open in an app window (no tabs or address bar). Falls back to the default browser.
edge = ""
Dim candidates, c
candidates = Array( _
  sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
  sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe", _
  sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe")
For Each c In candidates
  If edge = "" And fso.FileExists(c) Then edge = c
Next
If edge <> "" Then
  sh.Run """" & edge & """ --app=" & url, 1, False
Else
  sh.Run url, 1, False
End If
