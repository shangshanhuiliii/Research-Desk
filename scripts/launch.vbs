Option Explicit

Const Address = "http://127.0.0.1:4173"
Const CreateNewConsole = 16
Dim shell, files, project, browser, node, ready, launchGuard
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
project = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName))
shell.CurrentDirectory = project

Set launchGuard = ClaimLaunch()
browser = FindBrowser()
If browser = "" Then Fail "Could not find a desktop browser. Open " & Address & " after starting the app."

ready = ServiceReady()
If Not ready Then
  If Not files.FileExists(files.BuildPath(project, "dist\index.html")) Then
    Fail "The app build is missing. Run npm ci and npm run build in the project folder."
  End If
  node = FindNode()
  If node = "" Then Fail "Could not find Node.js. Install Node.js or add it to PATH."

  StartService Quote(node) & " " & Quote(files.BuildPath(project, "scripts\serve.mjs"))
  If Not WaitForService() Then Fail "The app did not start. Check whether another service is using port 4173."
End If

' Starting the browser executable avoids re-entering a Windows URL handler.
OpenBrowser Quote(browser) & " " & Quote(Address)

Function ClaimLaunch()
  Dim lockPath, errorCode
  lockPath = files.BuildPath(files.GetSpecialFolder(2), "yandutai-4173-start.lock")
  ' The open writer owns the lock. Windows releases it even if this launcher exits early.
  On Error Resume Next
  Set ClaimLaunch = files.OpenTextFile(lockPath, 8, True)
  errorCode = Err.Number
  On Error GoTo 0
  If errorCode = 0 Then Exit Function
  ' An overlapping click leaves opening the browser or reporting failure to the owner.
  If (errorCode And &HFFFF&) = 70 And files.FileExists(lockPath) Then WScript.Quit 0
  Fail "Could not acquire the startup lock in the temporary folder. Please try again."
End Function

Function WaitForService()
  Dim attempt
  WaitForService = False
  For attempt = 1 To 40
    WScript.Sleep 200
    If ServiceReady() Then
      WaitForService = True
      Exit Function
    End If
  Next
End Function

Sub StartService(command)
  On Error Resume Next
  Dim wmi, startup, process, result, pid
  Set wmi = GetObject("winmgmts:\\.\root\cimv2")
  Set startup = wmi.Get("Win32_ProcessStartup").SpawnInstance_
  ' WMI supports a hidden, attached console for the service and its children.
  startup.CreateFlags = CreateNewConsole
  startup.ShowWindow = 0
  Set process = wmi.Get("Win32_Process")
  result = process.Create(command, project, startup, pid)
  If Err.Number <> 0 Or result <> 0 Then Fail "Could not start the local service."
  On Error GoTo 0
End Sub

Function ServiceReady()
  On Error Resume Next
  Dim request
  ServiceReady = False
  Set request = CreateObject("WinHttp.WinHttpRequest.5.1")
  request.SetProxy 1
  request.SetTimeouts 400, 400, 400, 400
  request.Open "GET", Address & "/api/local-pdfs/status", False
  request.Option(6) = False
  request.SetRequestHeader "X-Research-Workspace", "local-pdfs"
  request.Send
  If Err.Number = 0 Then
    ServiceReady = request.Status = 200 And InStr(request.ResponseText, Chr(34) & "root" & Chr(34)) > 0
  End If
  On Error GoTo 0
End Function

Function FindNode()
  Dim folder, candidate
  FindNode = ""
  For Each folder In Split(shell.ExpandEnvironmentStrings("%PATH%"), ";")
    folder = Replace(Trim(folder), Chr(34), "")
    If folder <> "" Then
      candidate = files.BuildPath(folder, "node.exe")
      If files.FileExists(candidate) Then
        FindNode = candidate
        Exit Function
      End If
    End If
  Next
  candidate = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
  If files.FileExists(candidate) Then FindNode = candidate
End Function

Function FindBrowser()
  Dim protocol, progId, command, candidate, pathEnd
  FindBrowser = ""
  For Each protocol In Array("http", "https")
    progId = ReadRegistry("HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\" & protocol & "\UserChoice\ProgId")
    If progId <> "" Then
      command = Trim(shell.ExpandEnvironmentStrings(ReadRegistry("HKCR\" & progId & "\shell\open\command\")))
      If Left(command, 1) = Chr(34) Then
        pathEnd = InStr(2, command, Chr(34))
        candidate = ""
        If pathEnd > 2 Then candidate = Mid(command, 2, pathEnd - 2)
      Else
        pathEnd = InStr(1, command, ".exe", vbTextCompare)
        candidate = ""
        If pathEnd > 0 Then candidate = Left(command, pathEnd + 3)
      End If
      Select Case LCase(files.GetFileName(candidate))
        Case "msedge.exe", "chrome.exe", "firefox.exe", "brave.exe", "vivaldi.exe", "opera.exe"
          If files.FileExists(candidate) Then
            FindBrowser = candidate
            Exit Function
          End If
      End Select
    End If
  Next

  For Each candidate In Array("%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe", _
    "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe", _
    "%ProgramFiles%\Google\Chrome\Application\chrome.exe", _
    "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe", _
    "%ProgramFiles%\Mozilla Firefox\firefox.exe")
    candidate = shell.ExpandEnvironmentStrings(candidate)
    If files.FileExists(candidate) Then
      FindBrowser = candidate
      Exit Function
    End If
  Next
End Function

Function ReadRegistry(key)
  On Error Resume Next
  ReadRegistry = ""
  ReadRegistry = shell.RegRead(key)
  On Error GoTo 0
End Function

Function Quote(value)
  Quote = Chr(34) & value & Chr(34)
End Function

Sub OpenBrowser(command)
  On Error Resume Next
  shell.Run command, 1, False
  If Err.Number <> 0 Then Fail "Could not open the browser. Open " & Address & " manually."
  On Error GoTo 0
End Sub

Sub Fail(message)
  MsgBox message, vbExclamation, "Yandutai"
  WScript.Quit 1
End Sub
