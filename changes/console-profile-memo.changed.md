- **An install's profile is read once until one of its files changes.** `installProfile`, which
  `status`, the doctor and the console's `/api/setup`, `/api/profiles` and `/api/kits` call for
  every install, read the carrier about 19 times per call. It is now memoised on the stat (size,
  mtime, ctime, inode) of each file it reads: every `.geneseed*` entry of the install folder and
  of its host layer folder, the host's carrier files, the loop skill, `harness.config.json` and
  every file of the Geneseed source tree. An install, a rebuild, a disable or a hand edit of one
  of those files is read on the next call. A file written in the last 3 s is never stored, and
  an entry expires after 60 s, for the plugin check of an install built before the superpowers
  kit, which reads files outside that list. A call that asks for notices, and the console's
  Build and Rebuild, always read from disk.
