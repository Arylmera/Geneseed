- **A kit can now hold a folder skill.** A vendored skill folder (`skills/<name>/SKILL.md`) may be a
  kit member, as a flat spec already could; its catalogue row links the folder. When a core skill
  moves into a kit, an install that still holds it either keeps the kit on at its next rebuild or
  gets one line naming the `--kits` flag that keeps it, so nothing disappears without a word.
