Option Explicit

Dim folder, desktop, app, attempt
folder = WScript.Arguments(0)
Set desktop = CreateObject("Shell.Application")
Set app = CreateObject("WScript.Shell")

' SW_RESTORE also brings back a minimized folder. Older launches may have
' left an invisible view, so confirm its visibility before reporting success.
desktop.ShellExecute folder, "", "", "open", 9
For attempt = 1 To 40
  WScript.Sleep 125
  If RevealFolder() Then WScript.Quit 0
Next
WScript.Quit 1

Function RevealFolder()
  Dim view, path
  RevealFolder = False
  ' A shell view can close or be navigating while Windows enumerates it.
  On Error Resume Next
  For Each view In desktop.Windows
    path = ""
    path = view.Document.Folder.Self.Path
    If StrComp(path, folder, vbTextCompare) = 0 Then
      view.Visible = True
      If view.Visible Then
        app.AppActivate view.LocationName
        RevealFolder = True
        Exit Function
      End If
    End If
  Next
End Function
