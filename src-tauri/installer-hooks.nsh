; Logbook shares Devtime's app ID, so a running Devtime would take the new app's launch for itself
; and the new one would quit. Close it before installing. Its data is kept.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /IM devtime.exe'
  Pop $0
!macroend
