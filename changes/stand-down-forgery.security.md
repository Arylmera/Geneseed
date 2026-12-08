- **A cloned repository can no longer silence the global hooks.** A global hook stood down when the
  session's project carried a manifest and a settings file that recorded a wired project install,
  so a repository that tracked both could turn off the global git gate on Claude, context, learn
  and activity on Bob, and context, learn and the done gate on Antigravity. A project install now
  counts only when its hook settings file is untracked or git-ignored, as every emit leaves it, and
  when each recorded command starts with this machine's hook shim and carries that install's own
  `--root`. Beside a genuine project install, the global git gate now skips only its commit and
  push ask: `rm -rf ~`, Law IV's loss check, the root scan and the shell-write check still ask.
