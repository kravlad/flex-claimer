// The recipients of the email: the "To" rows of the form (two fixed addresses and a custom one, each with its
// checkbox) and the hint that lists the selected addresses. create wires the handlers of the rows on the page's
// elements and returns the functions the page (app.js) sets and reads the recipients with. What the rows need from
// the page comes in through deps:
//   config                        config.json recipients: {support, jeff}, each {address, checked}
//   savedAddress()                the custom address saved in this browser, or ''
//   savePreferences()             stores the preferences; called when an address input changes
//   setUiText(id, source)         shows a UI text in an element, translated now and after a language change
// setUiText is called under this name, so the UI text check (scripts/ui-strings.mjs) finds its literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs no other page script.
(root => {
  'use strict';

  // The ids of the checkbox and the address input of each row, in the order the addresses go into the email.
  const recipientRows = [
    {checkbox: 'sendSupport', email: 'emailSupport'},
    {checkbox: 'sendJeff', email: 'emailJeff'},
    {checkbox: 'sendCustom', email: 'emailCustom'},
  ];

  // Wires the recipient rows with deps (see the header comment) and returns {reset, show, state, changed,
  // addresses, validated, addressToSave}. Call it once, after the form's elements exist; the rows are filled by reset().
  function create({config, savedAddress, savePreferences, setUiText}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // True while the custom address input holds an address opened from a share link: it is for this page only,
    // so saving keeps the previously saved address until the recipient edits the input.
    let linkAddress = false;

    // The address inputs of the rows whose checkbox is ticked.
    function selectedRecipientInputs() {
      return recipientRows.filter(row => $(row.checkbox).checked).map(row => $(row.email));
    }

    // The trimmed, non-empty values of the inputs, each address once (ignoring case), in the order of the inputs.
    function uniqueAddresses(inputs) {
      const seen = new Set();
      return inputs.map(input => input.value.trim()).filter(address => {
        const key = address.toLowerCase();
        if (!address || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    // The addresses the email goes to: those of the selected rows.
    function addresses() {
      return uniqueAddresses(selectedRecipientInputs());
    }

    // Lists the selected addresses in the hint under the rows.
    function updateRecipientHint() {
      $('recipientHint').textContent = addresses().join(', ');
    }

    // After the user ticks a row or types an address: the hint follows, and the messages about the last action
    // no longer apply.
    function recipientsEdited() {
      updateRecipientHint();
      setUiText('error', '');
      setUiText('actionStatus', '');
    }

    // Puts the rows in their initial state: the fixed addresses and their checkboxes as config has them, the custom
    // address unselected and holding the one saved in this browser.
    function reset() {
      $('sendSupport').checked = config.support.checked;
      $('sendJeff').checked = config.jeff.checked;
      $('sendCustom').checked = false;
      $('emailSupport').value = config.support.address;
      $('emailJeff').value = config.jeff.address;
      $('emailCustom').value = savedAddress();
      linkAddress = false;
      updateRecipientHint();
    }

    // Shows the recipients of a share link: the ticked rows (support, jeff, custom) and the custom address, which
    // is not saved while the recipient leaves it as it is.
    function show({support, jeff, custom, address}) {
      $('sendSupport').checked = support;
      $('sendJeff').checked = jeff;
      $('sendCustom').checked = custom;
      $('emailCustom').value = address;
      linkAddress = true;
      updateRecipientHint();
    }

    // The recipients as a share link carries them: the ticked rows and the custom address as typed.
    function state() {
      return {
        support: $('sendSupport').checked,
        jeff: $('sendJeff').checked,
        custom: $('sendCustom').checked,
        address: $('emailCustom').value,
      };
    }

    // Whether the rows differ from their initial state (see reset): a checkbox from config, or the custom address
    // (trimmed) from the saved one.
    function changed() {
      const {support, jeff, custom, address} = state();
      return support !== config.support.checked || jeff !== config.jeff.checked || custom || address.trim() !== savedAddress();
    }

    // Checks the selected rows before the email is used and trims their inputs. Returns their addresses, or
    // undefined after showing why there are none: no row is selected, or a selected address is not valid.
    function validated() {
      const selectedInputs = selectedRecipientInputs();
      if (!selectedInputs.length) {
        setUiText('error', 'Select an email recipient.');
        $('sendSupport').focus();
        return;
      }
      for (const input of selectedInputs) {
        input.value = input.value.trim();
        if (!input.reportValidity()) {
          setUiText('error', 'Enter a valid email address for each selected recipient.');
          return;
        }
      }
      const selectedRecipients = uniqueAddresses(selectedInputs);
      updateRecipientHint();
      return selectedRecipients;
    }

    // The custom address to store, or undefined while the input holds an address from a share link, so that the
    // previously saved one is kept.
    function addressToSave() {
      return linkAddress ? undefined : $('emailCustom').value.trim();
    }

    for (const {checkbox, email} of recipientRows) {
      $(checkbox).addEventListener('change', recipientsEdited);
      $(email).addEventListener('input', recipientsEdited);
      $(email).addEventListener('change', () => {
        $(email).value = $(email).value.trim();
        updateRecipientHint();
        savePreferences();
      });
    }
    $('emailCustom').addEventListener('input', () => {
      linkAddress = false;
    });

    return {reset, show, state, changed, addresses, validated, addressToSave};
  }

  root.FlexRecipients = {create};
})(window);
