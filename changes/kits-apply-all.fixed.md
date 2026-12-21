- **One "Apply and rebuild" click on the Kits page now rebuilds every staged install.** Before,
  the bar rebuilt one install per click, so a kit turned off on three installs took three clicks.
  Now one confirm lists each staged install and its kits, and the console rebuilds them one after
  another: each starts once the one before it has ended and the kits list has refreshed. The
  queue keeps going on any page, and the bar shows "Rebuilding 2 of 3" while it runs. A failed
  rebuild stops the queue; that install says it failed, and the installs after it stay staged.
  An install whose kits changed elsewhere since the confirm is skipped, and the bar names it.
