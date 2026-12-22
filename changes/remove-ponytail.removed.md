- **The `ponytail` skill, its OpenCode plugin and the `/ponytail` command are gone.** Their text
  followed another plugin closely and never credited it. Use the original instead:
  [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) (MIT). A rebuild removes
  the skill, plugin and command files Geneseed wrote; the small `.geneseed-ponytail` state file
  beside the OpenCode config stays, and you can delete it. The `GENESEED_PONYTAIL` variable has no
  effect any more. `--exclude-skills ponytail` is accepted and ignored, with a notice.
