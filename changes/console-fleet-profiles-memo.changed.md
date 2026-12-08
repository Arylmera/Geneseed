- **The console's fleet and profiles views answer faster.** `/api/fleet` re-read every file of
  every install on each poll to count its drift, and `/api/profiles` walked the whole source tree
  once per profile and searched PATH for each host tool. Each read is now kept until a file it
  depends on changes (its size, modification or change time) or five minutes pass, so a hand edit,
  a new profile or a newly installed tool still shows on the very next request. Warm, on one
  Windows machine: `/api/fleet` about 600 ms down to about 70 ms, `/api/profiles` about 700 ms down
  to about 110 ms.
