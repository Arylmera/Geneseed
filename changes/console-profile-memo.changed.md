- **An install's profile is read once until one of its files changes.** `installProfile`, which
  `status`, the doctor and the console's `/api/setup`, `/api/profiles` and `/api/kits` call for
  every install, read the carrier about 19 times per call. It is now memoised on the stat (size,
  mtime, ctime) of each file it reads: the markers, the carrier, the loop skill,
  `harness.config.json` and the source tree. Any change to one of them, including an install,
  a rebuild or a settings edit, is read on the next call. A call that asks for notices always reads.
