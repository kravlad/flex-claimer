---
label: Late delivery — minor delay
group: Late deliveries
hint: For a review of late marks after a minor delay. Enter the delay in minutes and include its reasons.
subject: Review and remove minor late-delivery entries — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am requesting a review of late-delivery entries affecting my standing for my block on {{date}}{{#if start}}, starting at {{start}}{{/if}}.

The deliveries recorded as late had only a minor delay of no more than {{req:minutes "5"}} min. I request that you consider the very short duration of the delay and remove these late-delivery entries from my delivery history.

Please review the applicable delivery deadlines, recorded delivery timestamps, and any circumstances described below. Given the minimal delay, I ask that these entries be removed and my standing corrected.

Please confirm the outcome of your review.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
