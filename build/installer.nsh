!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to NovaSync"
  !define MUI_WELCOMEPAGE_TEXT "NovaSync copies tables, collections, and indexes from your cloud databases onto this machine.$\r$\n$\r$\nClick Next to pick an install folder."
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_TITLE "NovaSync is ready"
  !define MUI_FINISHPAGE_TEXT "Cloud sources on the left. Local targets on the right. Hit Sync when you are ready to pull data down."
  !define MUI_FINISHPAGE_RUN "$INSTDIR\NovaSync.exe"
  !define MUI_FINISHPAGE_RUN_TEXT "Launch NovaSync"
!macroend
