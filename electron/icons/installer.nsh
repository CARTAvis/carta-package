; Offers the app under "Open with" for its images. The associations of electron-builder would take the types from another CARTA:
; it uses the same names, and removing one app would remove those of the other.
!macro offerFor EXT DESCRIPTION
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${APP_ID}.${EXT}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}" "" "${DESCRIPTION}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}\shell\open\command" "" '"$appExe" "%1"'
!macroend

; "/ifempty" looks only for subkeys, and the values can be of other programs.
!macro deleteEmptyKey KEY
  ClearErrors
  EnumRegValue $0 SHELL_CONTEXT "${KEY}" 0
  ${if} ${Errors}
    DeleteRegKey /ifempty SHELL_CONTEXT "${KEY}"
  ${endIf}
!macroend

!macro stopOfferFor EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${APP_ID}.${EXT}"
  !insertmacro deleteEmptyKey "Software\Classes\.${EXT}\OpenWithProgids"
  !insertmacro deleteEmptyKey "Software\Classes\.${EXT}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}"
!macroend

!macro customInstall
  !insertmacro offerFor "fits" "FITS Image"
  !insertmacro offerFor "fit" "FITS Image"
  !insertmacro offerFor "fts" "FITS Image"
  !insertmacro offerFor "hdf5" "HDF5 Image"
  !insertmacro offerFor "h5" "HDF5 Image"
  !insertmacro offerFor "asdf" "ASDF Image"
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend

!macro customUnInstall
  Push $0
  !insertmacro stopOfferFor "fits"
  !insertmacro stopOfferFor "fit"
  !insertmacro stopOfferFor "fts"
  !insertmacro stopOfferFor "hdf5"
  !insertmacro stopOfferFor "h5"
  !insertmacro stopOfferFor "asdf"
  ; The installer keeps a copy of itself for updates. It stays while a new version replaces this one.
  ${ifNot} ${isUpdated}
    ; It is always in the folder of the user.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endIf}
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
    RMDir "$0"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  ${endIf}
  Pop $0
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend
