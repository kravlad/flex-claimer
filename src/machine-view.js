// The machine view: the page of an agent link read by programs, shown instead of the form for ?view=json or
// ?view=text (see machineOutput in share-link.js). It replaces the whole page and takes no input.
// Touches no DOM at load. Needs root.FlexShareLink, so share-link.js loads first.
(root => {
  'use strict';

  // The machine view format named by a location search string (?view=json or ?view=text), or null when the
  // page should open the form: any other view, or none.
  function format(search) {
    const view = new URLSearchParams(search).get('view');
    return root.FlexShareLink.machineFormats.includes(view) ? view : null;
  }

  // Replaces the page at once with the machine view of the agent link in the fragment, so the form is never shown
  // and takes no input: nothing is saved and the address is not rewritten. The view appears once the link is read.
  // format is a result of format(); fragment is the address fragment without '#' (empty: no link, shown as such);
  // name, templates, builtins, firstKey and emailText are what FlexShareLink.machineInput takes from the page.
  async function show(format, {fragment, name, templates, builtins, firstKey, emailText}) {
    const share = root.FlexShareLink;
    document.documentElement.lang = 'en';document.body.replaceChildren();
    const input = fragment ? share.machineInput(await share.decode(fragment), {templates, builtins, firstKey, name, emailText}) : {name, noLink: true};
    const output = document.createElement('pre');output.id = 'machineView';
    output.textContent = share.formatMachine(share.machineOutput(input), format);
    document.body.append(output);
  }

  root.FlexMachineView = {format, show};
})(window);
