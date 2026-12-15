---
label: Missing block payment
group: Pay & time
hint: For a completed block with missing payment. Include the agreed amount in the details if needed.
subject: Missing block payment — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am writing about missing payment for my block on {{date}}{{#if start}}, starting at {{start}}{{/if}}.

I completed this block, but the corresponding payment is not reflected in my earnings.

Please review the block records and payment status, and process any outstanding payment owed. Please confirm the amount and the expected payment date, or explain why the payment has not been issued.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
