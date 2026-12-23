// Edit range: the manual edit that one input event made in a text field, as the email model applies it. Pure data in
// and out, no DOM.
(root => {
  'use strict';

  // The manual edit that turned the text `before` into `after`, as {start, end, text}: the range from start to end of
  // `before` became `text`. It comes from the selection the driver changed ({start, end} of the text before the input)
  // and the input type of the edit event: a deletion with a collapsed selection removes the characters before it
  // (input types ending in "Backward") or after it ("Forward"), any other input replaces the selection. When that does
  // not explain the change (an undo, a spelling replacement, no selection), the texts are compared: the range lies
  // between their common start and their common end.
  function editRange(before, after, selection, inputType = '') {
    const {start, end} = selection ?? {};
    if (Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start <= end && end <= before.length) {
      const removed = before.length - after.length;
      let from = start, to = end;
      if (start === end && /^delete.*Backward$/.test(inputType)) from = end - removed;
      else if (start === end && /^delete.*Forward$/.test(inputType)) to = start + removed;
      const text = after.slice(from, after.length - (before.length - to));
      if (from >= 0 && from <= to && to <= before.length && before.slice(0, from) + text + before.slice(to) === after) return {start: from, end: to, text};
    }
    let common = 0;
    while (common < before.length && common < after.length && before[common] === after[common]) common++;
    let suffix = 0;
    while (suffix < before.length - common && suffix < after.length - common && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    return {start: common, end: before.length - suffix, text: after.slice(common, after.length - suffix)};
  }

  root.FlexEditRange = {editRange};
})(window);
