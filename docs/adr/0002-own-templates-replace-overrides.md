# Own templates replace per-type replacements of built-in templates

Drivers found it unclear and awkward that saving an edited template replaced the
built-in template of the chosen issue type, one per type, until "Restore default"
removed it. We replaced that with own templates: a driver saves an edit under a
name of their choosing, and built-in templates are never changed for good.
Replacements already saved in a browser are discarded, not turned into own templates.

## Considered Options

- Keep both: per-type replacements of built-in templates next to own templates.
- Keep the per-type replacements and only rename the buttons.
- On first load, turn every per-type replacement into an own template named after
  its issue type, or ask the driver whether to.
