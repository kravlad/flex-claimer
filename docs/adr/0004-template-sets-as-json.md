# Template sets are one versioned JSON file

Drivers need to back up their own templates, move them between browsers and hand them
to other drivers. We export the chosen own templates as one JSON template set with a
format marker and a version, because it keeps ids and base templates without loss. The
share menu sends the same JSON as a `.txt` file, since Chrome refuses to share `.json`
files. A page that meets a newer version reads what it recognizes and warns.

## Considered Options

- One Markdown file per template, like the built-in templates: easy to edit by hand, but
  several templates need several files or an archive, and ids and bases need extra fields.
- Both formats: two formats to support for good.
- Refuse a newer version: a saved older copy of the page could not open the set at all.

## Consequences

- For a base template that is an own template left out of the set, the set carries only
  its id and a fingerprint of its text, never the text, so nothing leaves unnoticed. The
  link comes back in a browser that has the base template and is dropped elsewhere; the
  exported template keeps its own text either way.
- Template sets stay with drivers, so later versions of the page must keep reading them.
