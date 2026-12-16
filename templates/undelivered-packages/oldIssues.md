---
label: Undelivered packages — old entries
group: Undelivered packages
hint: For undelivered-package entries that have remained in your standing for a long time. Set how long in the duration field. Include the issue date and any previous support requests.
subject: Remove undelivered-package entries older than {{req:duration "six weeks"}} — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am requesting a review and removal of undelivered-package entries associated with my block on {{blockStart}}.

These entries have remained in my standing for more than {{duration}} and are still affecting it. I should not have to carry the impact of these historical entries indefinitely.

Please review why these entries remain active and remove them from my standing. If you decide that they must remain, explain how long they are expected to affect my standing, what determines their removal, and why they are still affecting it after more than {{duration}}.

Please provide a specific response about these entries and confirm any correction to my standing.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
