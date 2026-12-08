- **Direct mode no longer calls the session's own shell work "another agent's".** A file the
  session first changed through the shell (`sed -i`, a script, a build) and then edited was
  reported at Stop as a file "another agent had changed before this session wrote it". A changed
  file now counts as shared only when it was last changed before the session started. Claude Code
  reads the start from the head of the session's transcript, and OpenCode from `session.created`.
  When no start is known, the content alone decides, as before. A file another agent changes
  after the session started now reads as the session's own.
