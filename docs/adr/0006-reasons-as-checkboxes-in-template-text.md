# Reasons are checkboxes declared in the template text

Late deliveries had one built-in template per reason, so a driver with two reasons could
not give both in one email. One template now offers the reasons as checkboxes, each with
its own self-contained paragraph, so any combination reads correctly. A checkbox and its
label are declared in the condition itself, `{{#if check:traffic "Traffic congestion"}}`,
and `any:` marks fields of which at least one must be filled, because own templates,
share links and template sets carry only a template's subject and body.

## Considered Options

- Declare the checkboxes in the front matter of the template file: the text stays
  cleaner, but a saved, shared or exported template would lose them.
- Use the variable's name as the label: no new label syntax, but drivers would see
  untranslated names.
- Require a reason in every template that has checkboxes: no `any:` prefix, but no
  template could have optional checkboxes.
- Include the templates that claim the delivery was on time: their claims contradict
  the reasons for a late one.

## Consequences

- A field used only in branches that conditions on checkboxes do not show is hidden and
  not required: the `if` branch of an unticked checkbox, the `unless` branch of a ticked
  one, and the `else` branch of either while its other branch shows.
- The three templates this one replaces are gone: share links to their unedited text
  open without a template, and own templates made from them lose the link to their base.
