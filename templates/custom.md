---
label: Other issue
hint: Describe the issue in the email before sending it.
subject: Block review request — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am writing about my block on {{date}}{{#if start}}, starting at {{start}}{{/if}}.

Please review the issue described below and let me know the outcome.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
