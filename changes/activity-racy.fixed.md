- **The Activity page reads a just-written session file again.** The console keeps each parsed
  activity file between polls, keyed on its size, times and inode. A same-length rewrite in place
  within one timestamp tick kept that key, so the page could show the previous content. A file
  modified in the last 3 seconds is now read again on every poll, as git treats a racy index entry.
