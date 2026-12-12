# Flex Claimer

Flex Claimer helps an Amazon Flex driver prepare a support email about a problem with a block.

## Language

**Template**:
The subject and body pattern for one issue type, with variables that the driver's details fill in.
_Avoid_: Email, email text

**Email**:
The message prepared for one issue: recipients, subject and email body, built from a template and editable before it leaves the app.
_Avoid_: Complaint, letter, template text

**Email body**:
The text of an email without its recipients and subject; it is what the driver copies as text or shares to another app.
_Avoid_: Template text, complaint text

### Sharing

**Share link**:
A link that reopens the page with the sender's template, the fields they touched,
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
