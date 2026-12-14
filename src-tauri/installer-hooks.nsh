; Price data can be left behind by a setup that the current uninstaller does not know about
; (an update carries the app only), so remove it on a real uninstall.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$INSTDIR\data\nq_1*.parquet"
    RMDir "$INSTDIR\data"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
