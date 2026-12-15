# Bound values follow their fields in an email with manual edits

Drivers send several emails from one template that differ only in a field, such as
the date. Once they made a manual edit, a field change only offered "Update from
template", which rebuilt the email and threw their manual edits away. We made every
bound value (a variable's value, a paragraph a condition shows, the lines the app
adds for the station, the details and the sign-off) follow its field at once, also
in an email with manual edits, and the manual edits stay. A manual edit of a bound
value itself unbinds that part: the driver's text stays and the field no longer
changes it. A change of the template itself still keeps the email and offers
"Update from template". Share links carry the bound values, so the email follows
its fields for the recipient too. A button to drop the manual edits and rebuild the
email from its template shows whenever the email has manual edits.

## Considered Options

- Keep the current behavior and only point drivers to the template editor.
- Merge the manual edits into the rebuilt email on every field change, which cannot
  place an edit made right next to a value.
- Find the old value's text in the email and replace it, which misses a value the
  driver retyped and may hit the same text elsewhere.
- Offer a button that turns the manual edits back into the template.
- Make a manual edit of a bound value change its field, which needs free-form dates
  and times parsed back; or forbid editing bound values in the email.
