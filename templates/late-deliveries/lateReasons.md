---
label: Late delivery — with reasons
group: Late deliveries
hint: For a review of late marks when deliveries were late. Tick every reason that applies, or describe your own under “What happened”.
subject: Review and remove late-delivery entries — {{req:date}}, {{start}}
---
Hello Amazon Flex Support,

I am requesting a review of late-delivery entries affecting my standing for my block on {{blockStart}}.

{{#if any:check:minor "Minor delay"}}
The deliveries recorded as late had only a minor delay of no more than {{req:minutes "5"}} min. I request that you consider the very short duration of the delay.

{{/if}}
{{#if any:check:traffic "Traffic congestion"}}
There was heavy traffic congestion on the road during my block. The delay it caused was beyond my control.

{{/if}}
{{#if any:check:night "Nighttime block"}}
The block took place during nighttime hours, when visibility and road conditions required additional caution. I drove as fast as was reasonably and safely possible while complying with traffic laws and maintaining appropriate safety precautions.

Amazon's inaccurate delivery time estimates are not my responsibility. I cannot be expected to violate traffic regulations or compromise my safety to meet delivery deadlines that do not reasonably account for actual driving conditions, especially during nighttime hours.

{{/if}}
{{#if any:details}}
Additional circumstances:
{{details}}

{{/if}}
Please review the applicable delivery deadlines and recorded delivery timestamps, and take these circumstances into account. I request that you remove the late-delivery entries from my delivery history and correct my standing.

Please confirm the outcome of your review.

{{#unless start}}
Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.
{{/unless}}
