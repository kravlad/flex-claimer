// Writing text to the clipboard, shared by the page scripts.
(root => {
  'use strict';

  // Copies text with the Clipboard API, falling back to a selected hidden textarea. Resolves to false
  // when both fail, so the caller can offer the text for manual copying. The textarea goes into the open modal
  // dialog when there is one: everything outside a modal dialog is inert and cannot be selected.
  async function writeText(text) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      temp.setAttribute('readonly', '');
      (document.querySelector('dialog[open]') ?? document.body).appendChild(temp);
      temp.select();
      temp.setSelectionRange(0, temp.value.length);
      let success = false;
      try {
        success = document.execCommand('copy');
      } catch {
        // A browser that refuses the command counts as a failed copy.
      }
      temp.remove();
      return success;
    }
  }

  root.FlexClipboard = {writeText};
})(window);
