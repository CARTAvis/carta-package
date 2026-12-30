; Offers the app under "Open with" for its images. The associations of electron-builder would take the types from another CARTA:
; it uses the same names, and removing one app would remove those of the other.
!macro offerFor EXT DESCRIPTION
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${APP_ID}.${EXT}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}" "" "${DESCRIPTION}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${EXT}\shell\open\command" "" '"$appExe" "%1"'
!macroend

!macro stopOfferFor EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${APP_ID}.${EXT}"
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
  !insertmacro stopOfferFor "fits"
  !insertmacro stopOfferFor "fit"
  !insertmacro stopOfferFor "fts"
  !insertmacro stopOfferFor "hdf5"
  !insertmacro stopOfferFor "h5"
  !insertmacro stopOfferFor "asdf"
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend
