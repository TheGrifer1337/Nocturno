Unicode true
!include "MUI2.nsh"

Name "Nocturno by Maximilian"
OutFile "dist\Nocturno-Setup-0.1.0.exe"
InstallDir "$PROGRAMFILES64\Nocturno"
InstallDirRegKey HKLM "Software\Nocturno" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
Icon "icon.ico"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
VIProductVersion "0.1.0.0"
VIAddVersionKey /LANG=1031 "ProductName" "Nocturno"
VIAddVersionKey /LANG=1031 "FileDescription" "Nocturno Setup by Maximilian"
VIAddVersionKey /LANG=1031 "CompanyName" "Maximilian"
VIAddVersionKey /LANG=1031 "FileVersion" "0.1.0"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

Function .onInit
  SetRegView 64
  ReadRegStr $0 HKLM "Software\Nocturno" "InstallDir"
  StrCmp $0 "" +2
  StrCpy $INSTDIR $0
FunctionEnd

Section "Nocturno"
  SetRegView 64
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File /r "dist\win-unpacked\*"
  WriteUninstaller "$INSTDIR\Nocturno-Deinstallieren.exe"
  CreateShortcut "$DESKTOP\Nocturno.lnk" "$INSTDIR\Nocturno.exe"
  CreateShortcut "$SMPROGRAMS\Nocturno.lnk" "$INSTDIR\Nocturno.exe"
  WriteRegStr HKLM "Software\Nocturno" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "DisplayName" "Nocturno"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "DisplayVersion" "0.1.0"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "Publisher" "Maximilian"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "DisplayIcon" "$INSTDIR\Nocturno.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "UninstallString" '"$INSTDIR\Nocturno-Deinstallieren.exe"'
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  !include "installer\remove-package.nsh"
  Delete "$INSTDIR\Nocturno-Deinstallieren.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\Nocturno.lnk"
  Delete "$SMPROGRAMS\Nocturno.lnk"
  DeleteRegKey HKLM "Software\Nocturno"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nocturno"
SectionEnd
