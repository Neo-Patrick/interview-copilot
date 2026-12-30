Option Explicit
Dim shell, fso, root, exe, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
exe = root & "\node_modules\electron\dist\electron.exe"
If Not fso.FileExists(exe) Then
  MsgBox "Electron runtime not found. Run npm install in the project folder first.", vbExclamation, "Interview Copilot"
  WScript.Quit 1
End If
shell.CurrentDirectory = root
cmd = """" & exe & """ ."
shell.Run cmd, 1, False
