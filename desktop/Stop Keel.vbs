' Saves everything and stops Keel's background server.
Option Explicit
Const PORT = 5335
Dim http
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 1500, 1500, 3000, 3000
http.open "POST", "http://127.0.0.1:" & PORT & "/api/quit", False
http.setRequestHeader "Content-Type", "application/json"
http.send "{}"
If Err.Number <> 0 Then
  MsgBox "Keel isn't running.", vbInformation, "Keel"
ElseIf http.status = 200 Then
  MsgBox "Keel saved everything and stopped.", vbInformation, "Keel"
Else
  MsgBox "Keel didn't stop (status " & http.status & ").", vbExclamation, "Keel"
End If
