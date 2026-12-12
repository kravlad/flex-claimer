# Flex Claimer

A page that turns an email template and the values a driver enters into a support
email, ready to send or copy.

## Language

### Sharing

**Share link**:
A link that reopens the page with the sender's template, the fields they touched,
their manual edits and recipients, and carries the generated email itself. It never
carries the sender's name or interface language.
_Avoid_: template link

**Agent link**:
A share link that opens as the generated email in machine-readable form, with a list
of what keeps it from being ready, instead of the form. The page's copy menu calls it a
JSON link.

**Machine view**:
What an agent link shows instead of the form: the email the share link carries, signed
with the reader's saved name, whether it is ready to send, and what keeps it from being
ready.
