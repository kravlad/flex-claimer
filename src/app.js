(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const STORAGE_KEY = 'flex-claimer.preferences.v1';
  const {config,translations,templates} = window.FLEX_CLAIMER_DATA;
  const russian = translations.ru;
  // Issue type menu: groups sorted by name, each with its templates in file-name order, then the templates
  // without a group. Built before the translatable text is collected below, so its labels get translated.
  const groups = new Map(), ungrouped = [];
  for (const [key,{label,group}] of Object.entries(templates)) {
    if (!group) ungrouped.push({key,label});
    else { if (!groups.has(group)) groups.set(group,[]); groups.get(group).push({key,label}); }
  }
  const typeTree = [...[...groups].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([label,items])=>({label,items})),...ungrouped];
  const typeMenu = FlexTypeMenu.create({container:$('typeMenu'),input:$('type'),labelId:'typeLabel',tree:typeTree});
  $('type').value = typeMenu.firstKey;typeMenu.sync();
  let language = 'en';
  const staticText = [...document.querySelectorAll('[data-i18n]')].map(el=>({el,source:el.textContent}));
  const translatedAttributes = [['data-i18n-placeholder','placeholder'],['data-i18n-aria','aria-label'],['data-i18n-title','title']]
    .flatMap(([selector,attribute])=>[...document.querySelectorAll(`[${selector}]`)].map(el=>({el,attribute,source:el.getAttribute(attribute)})));
  // The text of each element set by setUiText or setUiTextBy: a function that makes it in the current language,
  // called again on a language switch.
  const dynamicText = new Map();
  const t = text => language === 'ru' ? (russian[text] ?? text) : text;
  function setUiText(id,source,suffix='') {
    setUiTextBy(id,()=>t(source)+suffix);
  }
  // Shows the text that `produce()` returns and calls it again on a language switch. For text that is put together
  // from several translated parts (such as the short link status), which setUiText cannot translate as one source.
  function setUiTextBy(id,produce) {
    dynamicText.set(id,produce);
    $(id).textContent=produce();
  }
  function applyLanguage() {
    document.documentElement.lang=language;
    document.title=t('Flex Claimer — contact support');
    $('language').value=language;
    for(const {el,source} of staticText)el.textContent=t(source);
    for(const {el,attribute,source} of translatedAttributes)el.setAttribute(attribute,t(source));
    for(const [id,produce] of dynamicText)$(id).textContent=produce();
    showLinkNotice();
  }
  const recipientRows = [{checkbox:'sendSupport',email:'emailSupport'},{checkbox:'sendJeff',email:'emailJeff'},{checkbox:'sendCustom',email:'emailCustom'}];
  function selectedRecipientInputs() {
    return recipientRows.filter(row=>$(row.checkbox).checked).map(row=>$(row.email));
  }
  function uniqueAddresses(inputs) {
    const seen=new Set();
    return inputs.map(input=>input.value.trim()).filter(address=>{
      const key=address.toLowerCase();
      if(!address||seen.has(key))return false;
      seen.add(key);return true;
    });
  }
  function updateRecipientHint() {
    $('recipientHint').textContent=uniqueAddresses(selectedRecipientInputs()).join(', ');
  }
  const defaults = templates;
  const emailText = config.emailText;
  let preferences = {templates:{}};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      for (const key of Object.keys(defaults)) {
        const t = saved.templates?.[key];
        if (t && typeof t.subject === 'string' && typeof t.body === 'string' && !FlexTemplating.check(t.subject,t.body)) preferences.templates[key] = {subject:t.subject,body:t.body};
      }
      if(typeof saved.name === 'string')preferences.name=saved.name;
      if(saved.language==='en'||saved.language==='ru')preferences.language=saved.language;
      if(saved.addresses&&typeof saved.addresses==='object'){
        preferences.addresses={};
        if(typeof saved.addresses.custom==='string')preferences.addresses.custom=saved.addresses.custom.slice(0,254);
      }
    }
  } catch {}
  // The name saved in this browser, which fills {{name}} in an opened link, or '' without one.
  const savedName=()=>preferences.name||'';
  // ?view=json or ?view=text shows the machine view of an agent link instead of the form; the form is not wired then.
  const machineFormat=FlexMachineView.format(location.search);
  if(machineFormat){FlexMachineView.show(machineFormat,{fragment:location.hash.slice(1),name:savedName(),templates:preferences.templates,builtins:defaults,firstKey:typeMenu.firstKey,emailText});return;}
  $('name').value = preferences.name || '';
  $('sendSupport').checked=config.recipients.support.checked;$('sendJeff').checked=config.recipients.jeff.checked;$('sendCustom').checked=false;
  $('emailSupport').value=config.recipients.support.address;
  $('emailJeff').value=config.recipients.jeff.address;
  $('emailCustom').value=preferences.addresses?.custom ?? '';
  language=preferences.language || 'en';
  let edited = false, pending = false;
  // True while the custom address input holds an address opened from a share link: it is for this page only,
  // so saving keeps the previously saved address until the recipient edits the input.
  let linkAddress = false;
  function savePreferences() {
    if(editedFields.has('name'))preferences.name = $('name').value.trim();
    preferences.language = language;
    if(!linkAddress)preferences.addresses={custom:$('emailCustom').value.trim()};
    try {localStorage.setItem(STORAGE_KEY,JSON.stringify(preferences));return true;} catch {return false;}
  }
  // Templates opened from a share link, by issue type: they apply to this page only and are never saved.
  const linkTemplates = {};
  function activeTemplate(){const key=$('type').value;return linkTemplates[key] || preferences.templates[key] || defaults[key];}
  const fieldIds = ['date', 'start', 'end', 'station', 'name', 'details'];
  const fieldInputs = new Map(fieldIds.map(id=>[id,$(id)]));
  const editedFields = new Set(preferences.name?['name']:[]);
  let activeFields = new Set();
  function addCustomField(key){
    const field=document.createElement('div');field.className='field custom-field';
    const input=document.createElement('input');input.type='text';input.id=`customFieldInput-${key}`;input.autocomplete='off';input.dataset.fieldKey=key;
    const label=document.createElement('label');label.htmlFor=input.id;label.append(document.createTextNode(key+' '));
    const requirement=document.createElement('span');requirement.className='optional';requirement.id=`customFieldRequirement-${key}`;label.append(requirement);
    field.append(label,input);$('customFields').append(field);
    input.addEventListener('input',fieldChanged);
    fieldInputs.set(key,input);
  }
  function updateFields(template){
    const rules=FlexTemplating.fields(template.subject,template.body);
    activeFields = new Set(rules.visible);
    const requiredFields=new Set(rules.required);
    const customFields=rules.visible.filter(key=>!fieldIds.includes(key));
    for(const key of customFields){
      if(!fieldInputs.has(key))addCustomField(key);
      $('customFields').append(fieldInputs.get(key).closest('.field'));
    }
    $('customFields').hidden=!customFields.length;
    for(const [key,input] of fieldInputs){
      const visible=activeFields.has(key);
      input.closest('.field').hidden=!visible;
      input.disabled=!visible;
      input.required=visible&&requiredFields.has(key);
      if(visible&&!editedFields.has(key))input.value=rules.defaults[key]??'';
      input.setCustomValidity('');
      const requirementId=fieldIds.includes(key)?`${key}Requirement`:`customFieldRequirement-${key}`;
      setUiText(requirementId,input.required?'· required':'· optional');
    }
    const timeRow=$('start').closest('.row');
    timeRow.hidden=!activeFields.has('start')&&!activeFields.has('end');
    timeRow.classList.toggle('single-field',activeFields.has('start')!==activeFields.has('end'));
  }
  // Regenerates the subject and body from the active template and the field inputs (see FlexTemplating.email).
  function render(){
    const {subject,body}=FlexTemplating.email(activeTemplate(),Object.fromEntries([...fieldInputs].map(([key,input])=>[key,input.value])),emailText);
    $('subject').value=subject;
    $('body').value=body;
    edited=false;pending=false;$('pendingNotice').hidden=true;setUiText('draftBadge','Template');setUiText('error','');setUiText('actionStatus','');
    writeShareLink();
  }
  function parametersChanged(){
    setUiText('actionStatus','');
    if(edited){pending=true;$('pendingNotice').hidden=false;}else render();
  }
  function fieldChanged(event){editedFields.add(event.target.dataset.fieldKey||event.target.id);event.target.setCustomValidity('');parametersChanged();}
  function loadEditor(){
    const t=activeTemplate();$('templateSubject').value=t.subject;$('templateBody').value=t.body;
    updateFields(t);
    setUiText('typeButtonText',defaults[$('type').value].label);setUiText('typeHint',defaults[$('type').value].hint);setUiText('templateStatus','');
    if($('type').value==='custom')$('templateEditor').open=true;
  }
  $('type').addEventListener('change',()=>{loadEditor();parametersChanged();});
  for(const id of fieldIds)$(id).addEventListener('input',fieldChanged);
  for(const id of ['subject','body'])$(id).addEventListener('input',()=>{edited=true;setUiText('draftBadge','Edited by you');setUiText('error','');setUiText('actionStatus','');});
  $('name').addEventListener('change',savePreferences);
  for(const {checkbox,email} of recipientRows){
    $(checkbox).addEventListener('change',()=>{updateRecipientHint();setUiText('error','');setUiText('actionStatus','');});
    $(email).addEventListener('input',()=>{updateRecipientHint();setUiText('error','');setUiText('actionStatus','');});
    $(email).addEventListener('change',()=>{$(email).value=$(email).value.trim();updateRecipientHint();savePreferences();});
  }
  $('emailCustom').addEventListener('input',()=>{linkAddress=false;});
  $('language').addEventListener('change',()=>{language=$('language').value==='en'?'en':'ru';applyLanguage();savePreferences();});
  $('regenerate').addEventListener('click',render);
  function replaceTemplate(callback){
    if(edited&&!window.confirm(t('Replace your manual email edits with the template text?')))return;
    callback();delete linkTemplates[$('type').value];const stored=savePreferences();loadEditor();render();
    setUiText('templateStatus',stored?'Template saved in this browser.':'Template applied. Browser storage is unavailable, so it may be lost after closing the page.');
  }
  $('saveTemplate').addEventListener('click',()=>{
    const subject=$('templateSubject').value.trim(),body=$('templateBody').value.trim();
    if(!subject||!body){setUiText('templateStatus','Enter a template subject and body.');return;}
    const problem=FlexTemplating.check(subject,body);
    if(problem){setUiText('templateStatus',problem.message,problem.detail);return;}
    replaceTemplate(()=>{preferences.templates[$('type').value]={subject,body};});
  });
  $('resetTemplate').addEventListener('click',()=>{if(!window.confirm(t('Restore the default template for this issue type?')))return;replaceTemplate(()=>{delete preferences.templates[$('type').value];});});
  function validate(){
    setUiText('error','');
    for(const input of fieldInputs.values()){
      input.setCustomValidity(input.required&&!input.value.trim()?t('Fill in this required field.'):'');
    }
    if(!$('blockForm').reportValidity()){
      setUiText('error','Check the highlighted fields, then select “Create email”.');
      $('error').scrollIntoView({block:'center'});
      return false;
    }
    if(pending){setUiText('error','The details have changed. Select “Update from template”, then review the email.');$('regenerate').focus();return false;}
    if(!edited)render();
    if(!$('subject').value.trim()||!$('body').value.trim()){setUiText('error','Enter an email subject and body.');return false;}
    if(FlexTemplating.leftVariables($('subject').value+'\n'+$('body').value).length){setUiText('error','The email still contains template variables. Replace them with actual values.');return false;}
    return true;
  }
  function validatedRecipients(){
    const selectedInputs=selectedRecipientInputs();
    if(!selectedInputs.length){setUiText('error','Select an email recipient.');$('sendSupport').focus();return;}
    for(const input of selectedInputs){
      input.value=input.value.trim();
      if(!input.reportValidity()){
        setUiText('error','Enter a valid email address for each selected recipient.');return;
      }
    }
    const selectedRecipients=uniqueAddresses(selectedInputs);
    updateRecipientHint();
    return selectedRecipients;
  }
  $('createEmail').addEventListener('click',()=>{
    if(!validate())return;
    const selectedRecipients=validatedRecipients();
    if(!selectedRecipients)return;
    savePreferences();
    const subject=$('subject').value.replace(/[\r\n]+/g,' ');
    const body=$('body').value.replace(/\r?\n/g,'\r\n');
    const url='mailto:'+selectedRecipients.map(address=>encodeURIComponent(address).replace(/%40/g,'@')).join(',')+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
    const link=document.createElement('a');link.href=url;document.body.appendChild(link);link.click();link.remove();
    setUiText('actionStatus','Your mail app was requested to open. If no draft appeared, use Copy text.');
  });
  // The state a share link carries (see share-link.js). A built-in template travels as a fingerprint,
  // only touched fields travel, and the sender's name is replaced with {{name}} in field values, edits and the email;
  // the name and language never travel.
  function shareState(){
    const key=$('type').value,active=activeTemplate(),builtin=defaults[key];
    const template=active.subject===builtin.subject&&active.body===builtin.body?{key,builtin:FlexShareLink.fingerprint(builtin.subject,builtin.body)}:{key,subject:active.subject,body:active.body};
    const withoutName=text=>FlexShareLink.replaceName(text,$('name').value);
    const fields={};
    for(const field of editedFields)if(field!=='name')fields[field]=withoutName(fieldInputs.get(field).value);
    const subject=withoutName($('subject').value),body=withoutName($('body').value);
    const state={template,fields};
    if(edited)state.edits={subject,body};
    state.recipients={support:$('sendSupport').checked,jeff:$('sendJeff').checked,custom:$('sendCustom').checked,address:$('emailCustom').value};
    state.email={to:uniqueAddresses(selectedRecipientInputs()),subject,body};
    return state;
  }
  let shareSequence=0,linkOpened=false;
  // Puts the current draft into the address fragment without adding a history entry. Encoding is async, so
  // only the newest call writes: an older, slower encode never replaces a newer link. Nothing is written
  // before the link the page was opened with has been processed, so loading never overwrites it.
  async function writeShareLink(){
    if(!linkOpened)return;
    const sequence=++shareSequence,fragment=await FlexShareLink.encode(shareState());
    if(sequence===shareSequence)history.replaceState(history.state,'',`${location.pathname}${location.search}#${fragment}`);
  }
  // Any user edit may change the draft (fields, type, subject and body, recipients), so every input and change
  // event rewrites the link; the edit's own handlers have run by the time the event bubbles to the document.
  for(const type of ['input','change'])document.addEventListener(type,writeShareLink);
  // A link pasted into an open tab changes only the fragment, so the page reloads to open it from scratch;
  // the page's own writes use history.replaceState, which never fires hashchange.
  window.addEventListener('hashchange',()=>location.reload());
  // What the page tells about the opened share link, one line each; functions, so they read in the current language.
  const linkMessages=[];
  // The notices' English texts live in share-link.js, next to the checks that report them; the page only translates them.
  const linkTexts=FlexShareLink.texts;
  // Shows the link messages in #linkNotice, one line each in the current language; hides the notice when there are none.
  function showLinkNotice(){
    $('linkNotice').replaceChildren(...linkMessages.map(message=>{const line=document.createElement('div');line.textContent=message();return line;}));
    $('linkNotice').hidden=!linkMessages.length;
  }
  // Opens the draft in the address fragment on this page only: nothing from a link is saved, so the
  // recipient's stored templates, name, custom address and language stay as they were. Resolves to whether
  // the draft was applied; a link that cannot be read at all is not, and stays in the address.
  async function openShareLink(){
    const fragment=location.hash.slice(1);
    if(!fragment)return true;
    // The recipient's saved name fills {{name}}; without one the placeholder stays, showing what is missing.
    return applyShareLink(await FlexShareLink.decode(fragment),savedName());
  }
  // Applies a decoded share link to the form, with name filling the {{name}} placeholders of fields and edits, and
  // shows what it tells about the link. Returns whether the draft was applied.
  function applyShareLink({state:{template,fields={},edits,recipients},problems},name){
    const unreadable=FlexShareLink.wholeLinkProblem(problems);
    if(unreadable){linkMessages.push(()=>t(linkTexts.unreadable[unreadable.part]));showLinkNotice();return false;}
    if(template){
      // A built-in marker opens the current built-in text, even over the recipient's saved version; the text of a
      // type that no longer exists opens as the custom template; a template that is not restored leaves a known
      // type with the recipient's usual template for it.
      const opened=FlexShareLink.openTemplate(template,defaults);
      if(opened.template)linkTemplates[opened.key]=opened.template;
      if(opened.key){$('type').value=opened.key;typeMenu.sync();}
      if(opened.note)linkMessages.push(()=>t(linkTexts.notes[opened.note]));
      if(opened.problem)problems.unshift(opened.problem);
    }
    // Restored fields count as touched, so the template's defaults do not replace them; a custom field gets
    // its input even when the template hides it, to keep the sender's hidden values.
    for(const [key,value] of Object.entries(fields)){
      if(!fieldInputs.has(key))addCustomField(key);
      editedFields.add(key);fieldInputs.get(key).value=FlexShareLink.fillName(value,name);
    }
    loadEditor();render();
    if(edits){$('subject').value=FlexShareLink.fillName(edits.subject,name);$('body').value=FlexShareLink.fillName(edits.body,name);edited=true;setUiText('draftBadge','Edited by you');}
    if(recipients){
      $('sendSupport').checked=recipients.support;$('sendJeff').checked=recipients.jeff;$('sendCustom').checked=recipients.custom;
      $('emailCustom').value=recipients.address;linkAddress=true;updateRecipientHint();
    }
    if(problems.length)linkMessages.push(()=>FlexShareLink.describeParts(problems,t));
    showLinkNotice();
    return true;
  }
  const copyMenu=$('copyMenu'),copyToggle=copyMenu.querySelector('summary');
  document.addEventListener('click',event=>{if(!copyMenu.contains(event.target))copyMenu.open=false;});
  // More is a group entry of the Copy menu: it folds the less common copies away, and the menu always starts with its
  // short top level. The state is exposed through aria-expanded. The `toggle` event fires after the menu has opened,
  // so it also collapses More on closing: the collapsed state is already in place when the menu is next shown.
  const copyMore=$('copyMore'),copyMoreItems=$('copyMoreItems');
  function setCopyMore(expanded){copyMore.setAttribute('aria-expanded',String(expanded));copyMoreItems.hidden=!expanded;}
  copyMore.addEventListener('click',()=>setCopyMore(copyMoreItems.hidden));
  copyMenu.addEventListener('toggle',()=>{setCopyMore(false);fitCopyOptions();});
  // The menu opens upward from the Copy button, and CSS cannot measure the room above the button (it depends on the scroll
  // position and on the form's height), so while the menu is open this bounds its height to that room, less the 8px gap and
  // an 8px margin, and never below the 12rem CSS floor. Closing removes the inline value; the CSS bound is the fallback.
  const copyOptions=copyMenu.querySelector('.copy-options');
  function fitCopyOptions(){
    if(!copyMenu.open){copyOptions.style.maxHeight='';return;}
    const floor=12*parseFloat(getComputedStyle(document.documentElement).fontSize);
    copyOptions.style.maxHeight=Math.max(floor,copyToggle.getBoundingClientRect().top-16)+'px';
  }
  window.addEventListener('resize',fitCopyOptions);window.addEventListener('scroll',fitCopyOptions,{passive:true});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&copyMenu.open){event.preventDefault();copyMenu.open=false;copyToggle.focus();}
  });
  // Shared flow of the Copy and Share actions: validates the email, awaits `action()`, then shows `successMessage`.
  // `action` resolves to `false` when it did not finish the job (missing recipients, manual copy fallback) and has already
  // reported why, so no success message is shown; any other result counts as success. A rejection goes to `onError(error)`,
  // or is rethrown when no `onError` is given.
  async function runEmailAction(action,successMessage,onError=error=>{throw error;}){
    if(!validate())return;
    try{
      if(await action()===false)return;
    }catch(error){onError(error);return;}
    setUiText('actionStatus',successMessage);
  }
  // Copies text with the Clipboard API, falling back to a selected hidden textarea. Resolves to false
  // when both fail, so the caller can offer the text for manual copying.
  async function writeClipboard(text){
    try {
      if(!navigator.clipboard?.writeText)throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);return true;
    } catch {
      const temp=document.createElement('textarea');temp.value=text;temp.style.cssText='position:fixed;top:0;left:0;opacity:0';temp.setAttribute('readonly','');document.body.appendChild(temp);temp.select();temp.setSelectionRange(0,temp.value.length);
      let success=false;try {success=document.execCommand('copy');}catch{}temp.remove();
      return success;
    }
  }
  async function copyEmail(format='text'){
    copyMenu.open=false;copyToggle.focus();
    const message=format==='object'?'Email copied as a JSON object.':format==='line'?'Email body copied as a single-line JSON string.':'Email body copied.';
    await runEmailAction(async()=>{
      let text=$('body').value;
      if(format==='object'){
        const to=validatedRecipients();
        if(!to)return false;
        text=JSON.stringify({to,subject:$('subject').value,body:text});
      }else if(format==='line')text=JSON.stringify(text);
      if(format!=='text')text=text.replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
      if(!await writeClipboard(text)){
        if(format!=='text'){
          window.prompt(t('Copy this JSON using Ctrl/Cmd+C:'),text);
          setUiText('actionStatus','Automatic copying is unavailable. Copy the JSON from the dialog.');
        }else{
          $('body').focus();$('body').select();setUiText('actionStatus','The text is selected. Copy it using the menu or Ctrl/Cmd+C.');
        }
        return false;
      }
    },message);
  }
  $('copy').addEventListener('click',()=>copyEmail());
  $('copyOneLine').addEventListener('click',()=>copyEmail('line'));
  $('copyJson').addEventListener('click',()=>copyEmail('object'));
  // Share button: shown only where the browser can open the OS share menu; checked once at page load.
  if(typeof navigator.share==='function')$('share').hidden=false;
  // True for macOS, iOS and iPadOS, whose share control uses Apple's own icon (`navigator.platform` is "Mac…" or "iPhone"/"iPad"/"iPod").
  const isApplePlatform=platform=>/^Mac|^(iPhone|iPad|iPod)$/.test(platform);
  // Keeps only the icon matching the platform's own share control (Apple's or the generic one); removes every other icon.
  const shareIcon=isApplePlatform(navigator.platform)?'apple':'dots';
  for(const icon of $('share').querySelectorAll('[data-icon]'))if(icon.dataset.icon!==shareIcon)icon.remove();
  // Opens the OS share menu with the email body only (no recipients or subject), after the same validation as Copy text.
  // A cancelled menu (AbortError) is not an error; any other rejection points to Copy text. While a call is pending,
  // further taps are ignored without any visual change.
  let sharing=false;
  async function shareEmailBody(){
    if(sharing)return;
    await runEmailAction(async()=>{
      setUiText('actionStatus','');
      sharing=true;
      try{await navigator.share({text:$('body').value});}
      finally{sharing=false;}
    },'Email body shared.',error=>{
      if(!(error instanceof DOMException&&error.name==='AbortError'))setUiText('actionStatus','Sharing is unavailable. Use Copy text.');
    });
  }
  $('share').addEventListener('click',shareEmailBody);
  // The links the copy menu puts on the clipboard, by kind: the ids of the menu items that copy it (the long link and
  // the short link made from it), the view the link opens (none: the form; json, text: the machine view of an agent
  // link as JSON or plain text), the status the page then shows for the long link (texts in share-link.js, checked
  // for translations) and the start of the status for the short link (texts in short-link.js, given to
  // FlexShortLink.describe, which builds the rest).
  const copiedLinks={
    share:{button:'copyShareLink',shortButton:'copyShortShareLink',status:linkTexts.copied.share,shortStatus:FlexShortLink.texts.copied.share},
    agent:{button:'copyAgentLink',shortButton:'copyShortAgentLink',view:'json',status:linkTexts.copied.agent,shortStatus:FlexShortLink.texts.copied.agent},
    text:{button:'copyTextLink',shortButton:'copyShortTextLink',view:'text',status:linkTexts.copied.text,shortStatus:FlexShortLink.texts.copied.text},
  };
  // The link of the given kind of copiedLinks with the current draft: the page address with the draft in its fragment.
  // The draft is written to the address first, once the opened link is processed. The page's own query (another view,
  // tracking parameters) does not travel; a link carries only its own view.
  async function draftLink(kind){
    await shareLinkOpening;await writeShareLink();
    const url=new URL(location.href);url.search='';
    if(copiedLinks[kind].view)url.searchParams.set('view',copiedLinks[kind].view);
    return url.href;
  }
  // Copies the page address with the current draft as a link of the given kind of copiedLinks.
  // Unlike the email copies it does not check the draft: a share link may carry unfinished work.
  async function copyShareLink(kind){
    copyMenu.open=false;copyToggle.focus();
    const link=await draftLink(kind);
    if(await writeClipboard(link)){setUiText('actionStatus',copiedLinks[kind].status);return;}
    window.prompt(t('Copy this link using Ctrl/Cmd+C:'),link);
    setUiText('actionStatus','Automatic copying is unavailable. Copy the link from the dialog.');
  }
  for(const [kind,{button}] of Object.entries(copiedLinks))$(button).addEventListener('click',()=>copyShareLink(kind));
  // The link shorteners of config.json, made once at page start so the short links they made stay in page memory.
  const shortLinks=FlexShortLink.create(config.shortLinks);
  // Copies a short link for the link of the given kind: sends the same long link as the long item copies to the link
  // shorteners and copies the short link they return. The status tells that the data was sent to the shortener and for
  // how long the link lives; when no shortener made a link it tells why, and nothing is copied. When the short link
  // cannot be copied automatically it is offered in a dialog, and the status still tells where the data went.
  // Firefox and Safari write to the clipboard only during the user's click, which is over before a shortener answers.
  // So where the browser can write a ClipboardItem, the write starts in the click with a promise of the short link
  // as its content, and rejects, copying nothing, when no short link is made. When that write fails although a short
  // link was made, or the browser cannot write items, the link is written afterwards by writeClipboard.
  async function copyShortLink(kind){
    copyMenu.open=false;copyToggle.focus();
    setUiText('actionStatus',FlexShortLink.texts.making);
    const shortening=draftLink(kind).then(link=>shortLinks.shorten(link));
    let written=false;
    if(navigator.clipboard?.write&&window.ClipboardItem){
      // A Blob, as Chrome 98 to 132 takes no string here. The rejection reaches the clipboard write, which reports it.
      const blob=shortening.then(result=>{
        if(!result.ok)throw new Error('No short link was made');
        return new Blob([result.shortLink],{type:'text/plain'});
      });
      blob.catch(()=>{});
      try{await navigator.clipboard.write([new ClipboardItem({'text/plain':blob})]);written=true;}catch{}
    }
    const result=await shortening;
    if(result.ok&&!written&&!await writeClipboard(result.shortLink)){
      window.prompt(t('Copy this link using Ctrl/Cmd+C:'),result.shortLink);
      setUiTextBy('actionStatus',()=>`${t('Automatic copying is unavailable. Copy the link from the dialog.')} ${FlexShortLink.details(result,t)}`);
      return;
    }
    setUiTextBy('actionStatus',()=>FlexShortLink.describe(result,copiedLinks[kind].shortStatus,t));
  }
  for(const [kind,{shortButton}] of Object.entries(copiedLinks))$(shortButton).addEventListener('click',()=>copyShortLink(kind));
  $('blockForm').addEventListener('submit',event=>{event.preventDefault();$('createEmail').click();});
  applyLanguage();updateRecipientHint();loadEditor();render();
  // Once the link is processed, user edits write the draft; only an applied draft replaces the link at once,
  // so an unreadable link stays in the address (and shows its notice on reload) until the first edit.
  const shareLinkOpening=openShareLink().then(applied=>{linkOpened=true;if(applied)return writeShareLink();});
})();
