---
label: Damaged package — returned to the station
group: Undelivered packages
hint: For a damaged package returned to the station. Include the return date and attach the photo you took in your mail app.
subject: Remove undelivered-package entry — damaged package returned — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am disputing an undelivered-package entry affecting my standing for my block on {{date}}{{#if start}}, starting at {{start}}{{/if}}.

The package was damaged, so I did not deliver it to the customer. I returned it to the station and took a photo documenting the damage.

Please review the package return records and the photographic evidence. This was a damaged package returned to the station, not an unjustified failure to deliver.

Remove the undelivered-package entry from my delivery history and correct my standing. Please confirm the outcome of your review.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
