# Template fields

Fields appear when referenced in the active template's subject or body, including
`if`/`unless` conditions, unless a [checkbox](#checkboxes) hides every part that
uses them. Comments and escaped expressions do not activate fields.

A plain variable is optional; the `req:` prefix makes its field required:

```handlebars
Date (optional): {{date}}
Date (required): {{req:date}}
Station (required): {{req:station}}
```

The standard variables are `date`, `start`, `end`, `station`, `name`, `details`,
`block`, and `blockStart`. You can also add your own text variables:

```handlebars
Day (optional): {{weekday}}
Route (required): {{req:route_id}}
```

Each custom variable of the active template gets one field: a text input labelled
with its name, or a [checkbox](#checkboxes) where the template declares one.
Repeated references share the same field. Names are case-sensitive,
start with a Latin letter, and can contain letters, digits, and underscores.
Nested paths are not supported; names such as `this`, `true`, `if`, `lookup`,
and `constructor` are reserved.

The `req:` prefix works with standard and custom text variables. If the same field has
both plain and required references, it is required.

`{{block}}` shows the date, start time, and end time as optional fields.
`{{req:block}}` requires all three. To require only the date while keeping the
times optional, use `{{req:date}}` in the subject and `{{block}}` in the body.

`{{blockStart}}` shows the date and, when a start time is entered, `, starting at`
and the start time, e.g. `October 1, 2026, starting at 9:00 AM`; without a start
time it shows only the date. It shows the date and start fields as optional
fields, and `{{req:blockStart}}` requires both. The end time is not part of it.

The prefix affects validation, not the inserted value. Required text fields must
contain something other than whitespace. Hidden fields preserve their inputs but
do not contribute to the generated email or block submission. An empty optional
date adds no placeholder text.

Edit the references in a Markdown template or the browser's template editor.
Edits in the editor apply to the current email at once and update both field
visibility and required status; switching templates does too. A built-in template
is never changed for good. To keep an edited template, use "Save as a separate
template": it asks for a name and stores an own template in the browser, listed
under "My templates". Own templates retain their own references and recreate
custom fields when selected after a reload; "Save" overwrites the selected own
template. "New template…", the first item of "My templates", creates an own
template from a base template of your choice (a built-in template, an own
template, or "Blank" for an empty one). The editor of an own template shows which
template it was made from; "Use base template text" takes the base's current
text again at once, and a note under the issue type tells when the base text has
changed since ("Hide" dismisses it until the base changes again). "Rename" and
"Delete template" act on the selected own template; own templates made from a
deleted one keep their text and lose the link to it. When the name you save,
create or rename an own template under belongs to another own template and you
replace that one, the own templates made from it follow the new text. A share
link made from an own template carries its text, name and id, but not its base:
the recipient sees it under that name at the end of "My templates" for that page
only, and "Save as a separate template" offers the name to keep it as their own.
When the browser that opens the link stores the own template with that id (the
sender's own browser, for example after a reload), that template is selected
instead and opens with the link's text as an edit for that page only.
"Export…" in "My templates" (or in the editor, for the selected own template)
puts the own templates you tick into one template set, which you download, share
or copy as text; it warns when a base template stays out of the set or your saved
name is in it. "Import…" reads a set from a file or pasted text in the same or
another browser and shows each template before anything is saved: for one that
matches yours you choose "Keep both", "Replace" or "Skip".
"Discard
edits" puts the editor back to the active template, which for a built-in
template is the current repository version. Values are kept while
switching or editing templates in the current page; custom input values are not
stored across page reloads.

## Checkboxes

The `check:` prefix before a custom variable in an `if` or `unless` condition
makes its field a checkbox instead of a text input. An `if` condition holds while
the box is ticked, an `unless` condition while it is not. One quoted text after
the variable is the label of the checkbox:

```handlebars
{{#if any:check:traffic "Traffic congestion"}}
There was heavy traffic congestion on the road.
{{/if}}
{{#if any:check:minor "Minor delay"}}
The delay was no more than {{req:minutes "5"}} min.
{{/if}}
{{#if any:details}}
{{details}}
{{/if}}
```

Without a label (or with a blank one) the checkbox shows the name of the
variable. A label that the app has a translation for, as the labels of the
built-in templates do, is shown in the interface language; any other label is
shown as written. Repeated references share the checkbox and may repeat or omit
the label; different labels for one checkbox are rejected.

A checkbox is declared only in conditions. These are template errors: a checkbox
written into the text, as in `{{check:traffic}}`; `check:` on a standard
variable; and a variable used both as a checkbox and as a text field.

A checkbox has no default and is unticked until you tick it. "Clear" unticks it.
When a template edit or another template turns a text field into a checkbox or a
checkbox into a text field, the new field starts empty.

A field used only in a part of the template that a checkbox hides (the `if` part
of an unticked box, the `unless` part of a ticked one, or the `else` part of
either) is not shown and not required, and keeps its value until it shows again.
A field that is also used elsewhere stays shown, and a `req:` or `any:` on any of
its references still applies. Conditions on text fields hide no fields.

The `any:` prefix puts a field into a group of which at least one field must be
filled in: a checkbox by ticking it, any other field with a value that is not
only whitespace. All `any:` fields of the subject and body form one group; hidden
fields do not count. It works with checkboxes, custom variables and standard
variables, in conditions and in the text, and stands before `check:`, as in
`any:check:traffic`. One reference cannot combine `req:` with `any:` or `check:`,
but a text field may have `req:` in one reference and `any:` in another.

With nothing in the group filled in, "Create email", the items that copy the email
and "Share" do not send it; share links can still be copied. The form says "Tick a
reason or fill in the details." when the group has both checkboxes and `details`,
and "Fill in at least one of these fields." otherwise.

## Default values

Add one quoted value after a variable to prefill its input (in a condition on a
checkbox the quoted text is its label instead):

```handlebars
Day: {{weekday "Monday"}}
Station (required): {{req:station "DAX5"}}
Date: {{date "2026-10-13"}}
Start: {{start "09:00"}}
```

Defaults work with standard and custom fields, with or without `req:`. Use a
valid `YYYY-MM-DD` date and `HH:mm` time. For `block`, set defaults on `date`,
`start`, and `end` separately; for `blockStart`, on `date` and `start`. Dates and times keep their usual email formatting.

Editing or switching templates updates untouched inputs to the template's
defaults. Once you edit or clear a field, your input takes priority for the rest
of the current page session, even after switching templates, until you select
"Clear", which drops every value you entered but your name. Clearing a default
leaves the field empty; a required field then needs a new value.

Default values are part of the template, so an own template applies them again
after a reload. Your saved name takes priority over a template default. Repeated
references share one input and may omit the default or repeat the same value;
different defaults for the same field in the subject or body are rejected.

## Manual edits and bound values

You can edit the subject and body of the email itself. Every bound value of the
email (a variable's value, a paragraph that an `if`/`unless` condition shows, and
the station, details and sign-off lines the app adds) keeps following its field
after such a manual edit, and your manual edits stay. Change the date, and the
date in the email changes while the rest of your wording stays as you typed it.
Each reference of a field is its own bound value; `{{block}}` follows the date,
the start and the end, `{{blockStart}}` follows the date and the start, and the
comma before an empty start time comes and goes with the start time. The subject is one line: a value with line breaks (such as
several lines of details) reads in the subject with a space for each line break.

A manual edit of a bound value itself unbinds that part: your text stays and the
field no longer changes it, while the field's other bound values keep following
it. Text you type right before or right after a bound value stays your own and
the value stays bound; an edit that covers several bound values unbinds each of
them, and a bound value you delete stays deleted. Your edits inside a conditional
paragraph disappear and come back with the paragraph; an edit across its edge
unbinds the paragraph, which then keeps the text you gave it. Text typed at the
very end of a conditional paragraph that ends the template's body stays your own
text after that paragraph: when the paragraph hides, your text stays and
continues the line before it. Text typed at the very start of the body, before a
conditional paragraph that starts it, stays your own text before that paragraph:
when the paragraph hides, your text stays and continues on the line that follows.

A change of the template itself (another issue type or own template, an edit in
the template editor, "Discard edits", "Use base template text", saving or
replacing an own template) keeps the email as it is, still following its fields,
and offers "Update from template"; sending waits until you select it.
"Update from template", also shown next to the "Edited by you" badge whenever the
email has manual edits and a template is chosen, drops all manual edits and builds the email from its
template again, with every value bound.

A share link carries the bound values with the manual edits, so the email keeps
following its fields for whoever opens the link, signed with their own saved
name. Manual edits from a link made before bound values, or whose bound values
are damaged, open as plain text; a field change then offers "Update from
template".
