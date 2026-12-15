---
label: Late delivery — traffic congestion
group: Late deliveries
hint: For a review of late marks caused by traffic congestion on the road. Enter the delay in minutes and describe the traffic conditions.
subject: Review and remove late-delivery entries caused by traffic — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am requesting a review of late-delivery entries affecting my standing for my block on {{date}}{{#if start}}, starting at {{start}}{{/if}}.

The deliveries recorded as late were delayed{{#if minutes}} by no more than {{minutes "5"}} min{{/if}} because of heavy traffic congestion on the road. This delay was beyond my control. I request that you take these circumstances into account and remove these late-delivery entries from my delivery history.

Please review the applicable delivery deadlines, recorded delivery timestamps, and any circumstances described below. Given that the delay was caused by traffic congestion, I ask that these entries be removed and my standing corrected.

Please confirm the outcome of your review.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
