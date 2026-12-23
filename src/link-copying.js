// The copying of links: the items of the copy menu that copy the link with the current draft, and those that copy a
// short link made from it. create wires the items and returns the function the page drops the copies in progress
// with. What the items need from the page comes in through deps:
//   shortLinksConfig              the shortLinks section of config.json (see short-link.js)
//   t(text)                       the text in the page's language
//   setUiText(id, source)         shows the translated source in the element, also after a language switch
//   setUiTextBy(id, produce)      shows what produce() returns in the element, and calls it again on a language switch
//   closeMenu()                   closes the copy menu and gives the focus back to its button
//   linkProcessed()               resolves once the link the page was opened with is processed
//   hasDraft()                    whether the page differs from the empty start
//   writeShareLink()              writes the current draft into the address fragment
// t, setUiText and setUiTextBy are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their
// literals; the statuses after a copy are in FlexShareLink.texts and FlexShortLink.texts, which that check reads as
// tables.
// The address, the clipboard and the elements are read at call time, and nothing touches the DOM at load. Needs
// clipboard.js, share-link.js and short-link.js.
(root => {
  'use strict';

  // Wires the copy menu items that copy a link with deps (see the header comment) and returns {cancel}. Call it once,
  // after the items exist.
  function create({shortLinksConfig, t, setUiText, setUiTextBy, closeMenu, linkProcessed, hasDraft, writeShareLink}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // The links the copy menu puts on the clipboard, by kind: the ids of the menu items that copy it (the long link and
    // the short link made from it), the view the link opens (none: the form; json, text: the machine view of an agent
    // link as JSON or plain text), the status the page then shows for the long link (texts in share-link.js, checked
    // for translations) and the start of the status for the short link (texts in short-link.js, given to
    // FlexShortLink.describe, which builds the rest).
    const shareTexts = root.FlexShareLink.texts.copied, shortTexts = root.FlexShortLink.texts.copied;
    const copiedLinks = {
      share: {button: 'copyShareLink', shortButton: 'copyShortShareLink', status: shareTexts.share, shortStatus: shortTexts.share},
      agent: {button: 'copyAgentLink', shortButton: 'copyShortAgentLink', view: 'json', status: shareTexts.agent, shortStatus: shortTexts.agent},
      text: {button: 'copyTextLink', shortButton: 'copyShortTextLink', view: 'text', status: shareTexts.text, shortStatus: shortTexts.text},
    };
    // The link shorteners of config.json, made once at page start so the short links they made stay in page memory.
    const shortLinks = root.FlexShortLink.create(shortLinksConfig);
    // How many times cancel has dropped the copies in progress.
    let cancellations = 0;

    // Drops the copies in progress: from now on they copy nothing and show nothing. Copies started later are not
    // affected.
    function cancel() {
      cancellations++;
    }

    // Marks the start of a copy: returns the function that tells whether cancel has dropped that copy since.
    function startCopy() {
      const startedAt = cancellations;
      return () => cancellations !== startedAt;
    }

    // The link of the given kind of copiedLinks with the current draft: the page address with the draft in its fragment.
    // Once the opened link is processed, the draft is written to the address first; without a draft it resolves to null
    // and leaves the address as it is, so an unreadable link stays in it. The page's own query (another view, tracking
    // parameters) does not travel; a link carries only its own view.
    async function draftLink(kind) {
      await linkProcessed();
      if (!hasDraft()) return null;
      await writeShareLink();
      const url = new URL(location.href);
      url.search = '';
      if (copiedLinks[kind].view) url.searchParams.set('view', copiedLinks[kind].view);
      return url.href;
    }

    // What a link item shows, instead of copying, while there is no draft.
    function sayNothingToShare() {
      setUiText('actionStatus', 'Nothing to share yet: choose an issue type or write an email.');
    }

    // Copies the page address with the current draft as a link of the given kind of copiedLinks.
    // Unlike the email copies it does not check the draft: a share link may carry unfinished work. Without a draft it
    // copies nothing.
    async function copyShareLink(kind) {
      closeMenu();
      const dropped = startCopy();
      const link = await draftLink(kind);
      if (dropped()) return;
      if (link === null) {
        sayNothingToShare();
        return;
      }
      const copied = await root.FlexClipboard.writeText(link);
      if (dropped()) return;
      if (copied) {
        setUiText('actionStatus', copiedLinks[kind].status);
        return;
      }
      window.prompt(t('Copy this link using Ctrl/Cmd+C:'), link);
      setUiText('actionStatus', 'Automatic copying is unavailable. Copy the link from the dialog.');
    }

    // Copies a short link for the link of the given kind: sends the same long link as the long item copies to the link
    // shorteners and copies the short link they return. The status tells that the data was sent to the shortener and for
    // how long the link lives; when no shortener made a link it tells why, and nothing is copied. When the short link
    // cannot be copied automatically it is offered in a dialog, and the status still tells where the data went.
    // Firefox and Safari write to the clipboard only during the user's click, which is over before a shortener answers.
    // So where the browser can write a ClipboardItem, the write starts in the click with a promise of the short link
    // as its content, and rejects, copying nothing, when no short link is made. When that write fails although a short
    // link was made, or the browser cannot write items, the link is written afterwards by FlexClipboard.writeText.
    // Without a draft no shortener is asked and nothing is copied. A copy that cancel drops while it waits for the link
    // shows nothing: its pending write rejects and no other write follows.
    async function copyShortLink(kind) {
      closeMenu();
      const dropped = startCopy();
      setUiText('actionStatus', root.FlexShortLink.texts.making);
      // Asks no shortener without a draft, where it resolves to null, or once the copy is dropped.
      const shortening = draftLink(kind).then(link => link && !dropped() && shortLinks.shorten(link));
      let written = false;
      if (navigator.clipboard?.write && window.ClipboardItem) {
        // A Blob, as Chrome 98 to 132 takes no string here. The rejection reaches the clipboard write, which reports it.
        const blob = shortening.then(result => {
          if (dropped() || !result?.ok) throw new Error('No short link to copy');
          return new Blob([result.shortLink], {type: 'text/plain'});
        });
        blob.catch(() => {});
        try {
          await navigator.clipboard.write([new ClipboardItem({'text/plain': blob})]);
          written = true;
        } catch {}
      }
      const result = await shortening;
      if (dropped()) return;
      if (!result) {
        sayNothingToShare();
        return;
      }
      // Whether a short link was made that the driver still has to copy by hand.
      const byHand = result.ok && !written && !await root.FlexClipboard.writeText(result.shortLink);
      if (dropped()) return;
      if (byHand) {
        window.prompt(t('Copy this link using Ctrl/Cmd+C:'), result.shortLink);
        setUiTextBy('actionStatus', () => `${t('Automatic copying is unavailable. Copy the link from the dialog.')} ${root.FlexShortLink.details(result, t)}`);
        return;
      }
      setUiTextBy('actionStatus', () => root.FlexShortLink.describe(result, copiedLinks[kind].shortStatus, t));
    }

    for (const [kind, {button}] of Object.entries(copiedLinks)) $(button).addEventListener('click', () => copyShareLink(kind));
    for (const [kind, {shortButton}] of Object.entries(copiedLinks)) $(shortButton).addEventListener('click', () => copyShortLink(kind));

    return {cancel};
  }

  root.FlexLinkCopying = {create};
})(window);
