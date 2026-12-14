; The app used to be called "NQ Replay". Installing over it moves its price data here and removes it.
; Accounts and progress live under the app identifier, which did not change.
!macro NSIS_HOOK_POSTINSTALL
  StrCpy $R9 "$LOCALAPPDATA\NQ Replay"
  ${If} ${FileExists} "$R9\nq-replay.exe"
  ${AndIf} ${FileExists} "$R9\uninstall.exe"
    !insertmacro CheckIfAppIsRunning "$R9\nq-replay.exe" "NQ Replay"
    ${IfNot} ${FileExists} "$INSTDIR\data\nq_1m_*.parquet"
      RMDir "$INSTDIR\data"
      Rename "$R9\data" "$INSTDIR\data"
    ${EndIf}
    ; never remove the old app while it holds the only copy of the data
    StrCpy $R8 "remove"
    ${If} ${FileExists} "$R9\data\nq_1m_*.parquet"
    ${AndIfNot} ${FileExists} "$INSTDIR\data\nq_1m_*.parquet"
      StrCpy $R8 "keep"
    ${EndIf}
    ${If} $R8 == "remove"
      ; updates make no shortcuts, so replace the old ones here
      ${If} $UpdateMode = 1
        ${If} ${FileExists} "$DESKTOP\NQ Replay.lnk"
          CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        ${EndIf}
        CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      ${EndIf}
      ExecWait '"$R9\uninstall.exe" /S _?=$R9'
      Delete "$R9\uninstall.exe"
      RMDir "$R9"
    ${EndIf}
  ${EndIf}
!macroend

; Price data can be left behind by a setup that the current uninstaller does not know about
; (an update carries the app only), so remove it on a real uninstall.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$INSTDIR\data\nq_1*.parquet"
    RMDir "$INSTDIR\data"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
