# Flex Claimer

Flex Claimer helps an Amazon Flex driver prepare a support email about a problem with a block.

## Language

**Template**:
A subject and body pattern, with variables that the driver's details fill in: a
built-in template or an own template.
_Avoid_: Email, email text

**Built-in template**:
The template of an issue type that ships with the app. The driver cannot change it
for good: edits to it apply to the current email only, unless the driver saves them
as an own template.
_Avoid_: Default template, override

**Other issue**:
The built-in issue type for a problem that no other issue type covers; a share link
whose issue type the app no longer has opens as it.
_Avoid_: Custom template, custom issue

**Own template**:
A template that the driver saved under a name of their choosing in their browser.
It belongs to no issue type; the app lists own templates under "My templates", next
to the issue types.
_Avoid_: Custom template, saved template, personal template

**Base template**:
The template an own template was made from: a built-in template, another own
template, or none for an own template started blank. The own template keeps the
link to its base until the base is gone; its text stays its own either way.
_Avoid_: Parent template, source template

**Empty start**:
The page with no template chosen and an empty email: how it opens without a share
link, and what clearing returns it to.
_Avoid_: Blank page, default state, reset state

**Email**:
The message prepared for one issue: recipients, subject and email body, built from a template or written without one, and editable before it leaves the app.
_Avoid_: Complaint, letter, template text

**Email body**:
The text of an email without its recipients and subject; it is what the driver copies as text or shares to another app.
_Avoid_: Template text, complaint text

**Manual edit**:
A change the driver makes to an email's subject or email body itself, not to its
template or fields.
_Avoid_: Template edit, draft edit

**Bound value**:
A part of an email that a field fills in: a variable's value, a paragraph a condition
shows, or the line the app adds for the station, the details or the sign-off. It
follows its field even in an email with manual edits, until a manual edit changes
that part itself.
_Avoid_: Live part, field text, placeholder

**Reason**:
A ground for the request that a template offers the driver to tick, such as traffic
congestion or a minor delay. Each ticked reason adds its own paragraph to the email,
and one email can give several.
_Avoid_: Cause, parameter, option

### Translation

**Translation language**:
The language the driver chose for reading the email and writing the details; the email
itself is always in English. It is separate from the interface language, and a share
link never carries it.
_Avoid_: Target language, locale

**Email translation**:
A read-only version of an email's subject and email body in the translation language, for
the driver to check what the email says. It follows the email and never leaves the page
with it.
_Avoid_: Translated email, Russian email

**Details translation**:
The English text that replaces what the driver wrote about the problem in the
translation language. The driver can bring the original text back.
_Avoid_: Auto-translation

**On-page translation**:
An email translation or a details translation made by the driver's browser and shown on
the page. Not every browser can make one.
_Avoid_: Built-in translation, AI translation

**Google Translate link**:
A link that opens an email or the details in Google Translate, outside the page. It
hands that text to Google without the driver's name.
_Avoid_: Translate button, external translation

### Sharing

**Share link**:
A link that reopens the page with the sender's template, if they chose one (and its
name, for an own template), the fields they touched,
their manual edits and recipients, and carries the generated email itself. It never
carries the sender's name or interface language.
_Avoid_: template link

**Agent link**:
A share link that opens as the generated email in machine-readable form, with a list
of what keeps it from being ready, instead of the form. It comes in two forms, JSON and
plain text; the page's copy menu calls them a JSON link and a text link.

**Machine view**:
What an agent link shows instead of the form: the email the share link carries, signed
with the reader's saved name, whether it is ready to send, and what keeps it from being
ready.

**Short link**:
A short address from a link shortener that redirects to a share link or an agent link.
Making one hands everything that link carries to the shortener; a shortener may keep it
for a limited time or for good.
_Avoid_: shortened URL, tiny link

**Link shortener**:
An outside service that makes a short link.
_Avoid_: shortener API, URL service

**Template set**:
The own templates a driver exported from their browser, as a file or as copied text, to
import in another browser or by another driver. It carries no built-in templates, saved
name, language or recipients.
_Avoid_: Template file, backup, bundle
