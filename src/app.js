(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const STORAGE_KEY = 'flex-claimer.preferences.v1';
  const {config,translations,templates} = window.FLEX_CLAIMER_DATA;
  const russian = translations.ru;
  // Issue type menu: groups sorted by name, each with its templates in file-name order, then the templates
  // without a group, then the "My templates" group (id FlexOwnTemplates.groupId): its first leaf is the "New template…" action, the own
  // templates follow through setItems. Built before the translatable text is collected below, so its labels get translated.
  const groups = new Map(), ungrouped = [];
  for (const [key,{label,group}] of Object.entries(templates)) {
    if (!group) ungrouped.push({key,label});
    else { if (!groups.has(group)) groups.set(group,[]); groups.get(group).push({key,label}); }
  }
  const typeTree = [...[...groups].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([label,items])=>({label,items})),...ungrouped,{id:FlexOwnTemplates.groupId,label:'My templates',items:[{key:FlexOwnTemplates.newKey,label:'New template…',action:true}]}];
  // "New template…" opens the dialog of the own template actions, which are created below, once the state and the
  // editor functions they need exist; onAction calls through ownTemplateActions at activation, by when it is set.
  const typeMenu = FlexTypeMenu.create({container:$('typeMenu'),input:$('type'),labelId:'typeLabel',tree:typeTree,onAction:()=>ownTemplateActions.openNewTemplate()});
  $('type').value = typeMenu.firstKey;typeMenu.sync();
  let language = 'en';
  const staticText = [...document.querySelectorAll('[data-i18n]')].map(el=>({el,source:el.textContent}));
  const translatedAttributes = [['data-i18n-placeholder','placeholder'],['data-i18n-aria','aria-label'],['data-i18n-title','title']]
    .flatMap(([selector,attribute])=>[...document.querySelectorAll(`[${selector}]`)].map(el=>({el,attribute,source:el.getAttribute(attribute)})));
  // The text of each element set by setUiText or setUiTextBy: a function that makes it in the current language,
  // called again on a language switch.
  const dynamicText = new Map();
  const t = text => language === 'ru' ? (russian[text] ?? text) : text;
  // Fills the {key} placeholders of a translated text from values; a function replacer keeps "$" in a value literal.
  function format(text,values){return text.replace(/\{(\w+)\}/g,(match,key)=>Object.hasOwn(values,key)?values[key]:match);}
  function setUiText(id,source,suffix='') {
    setUiTextBy(id,()=>t(source)+suffix);
  }
  // Shows the text that `produce()` returns and calls it again on a language switch. For text that is put together
  // from several translated parts (such as the short link status), which setUiText cannot translate as one source.
  function setUiTextBy(id,produce) {
    dynamicText.set(id,produce);
    $(id).textContent=produce();
  }
  // Shows text as given, never translated, now or after a later language change (an own template's name).
  function setPlainText(id,text){dynamicText.delete(id);$(id).textContent=text;}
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
  // Stored per-type replacements of built-in templates (a `templates` key) are not read, so the next save drops them.
  // ownTemplates: the own templates (see own-templates.js), read once and written back by savePreferences.
  let preferences = {ownTemplates:[]};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      preferences.ownTemplates=FlexOwnTemplates.parse(saved.ownTemplates,defaults);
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
  if(machineFormat){FlexMachineView.show(machineFormat,{fragment:location.hash.slice(1),name:savedName(),builtins:defaults,firstKey:typeMenu.firstKey,emailText});return;}
  $('name').value = preferences.name || '';
  $('sendSupport').checked=config.recipients.support.checked;$('sendJeff').checked=config.recipients.jeff.checked;$('sendCustom').checked=false;
  $('emailSupport').value=config.recipients.support.address;
  $('emailJeff').value=config.recipients.jeff.address;
  $('emailCustom').value=preferences.addresses?.custom ?? '';
  language=preferences.language || 'en';
  // The causes of the notice that offers "Update from template": none while it is closed, template when the template
  // changed after manual edits, details when the fields changed under textOnlyEdits.
  const PendingCause=Object.freeze({none:'',template:'template',details:'details'});
  // email: the email model of the email (see FlexEmailModel.emailModel), whose bound values follow the fields.
  // pending: the PendingCause of the open notice; while it is not none, sending waits for "Update from template".
  // textOnlyEdits: true while the manual edits came from a share link without bound values, so the email cannot
  // follow its fields.
  let email, pending = PendingCause.none, textOnlyEdits = false;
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
  // The own template of the sender opened from a share link, {name, id, template} (id only when the link carried one),
  // shown in the type menu under FlexOwnTemplates.linkKey; undefined while the page has none. A link whose id names an
  // own template stored on this page does not set it (see applyShareLink).
  let linkOwn;
  // What the type menu's selected key stands for (see FlexTemplateChoice.resolve): its template is the active template the
  // editor starts from, own the selected own template (undefined while a built-in issue type is selected).
  function templateChoice(){return FlexTemplateChoice.resolve($('type').value,{linkTemplates,linkOwn,ownTemplates:preferences.ownTemplates,builtins:defaults});}
  // Fills the "My templates" group with the own templates sorted by name, then the own template of a share link while
  // the page has one; names show as typed, untranslated.
  function showOwnTemplates(){
    const items=FlexOwnTemplates.sorted(preferences.ownTemplates).map(own=>({key:FlexOwnTemplates.menuKey(own.id),label:own.name}));
    if(linkOwn)items.push({key:FlexOwnTemplates.linkKey,label:linkOwn.name});
    typeMenu.setItems(FlexOwnTemplates.groupId,items);
  }
  // The editor's working copy of the active template: the email and the share link are built from it. Loading the
  // editor resets it to the active template; each valid edit replaces it for this email only, nothing is stored.
  let workingTemplate;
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
  // The raw values of the field inputs by key, as FlexEmailModel.emailModel takes them.
  function fieldValues(){return Object.fromEntries([...fieldInputs].map(([key,input])=>[key,input.value]));}
  // Shows the badge and "Update from template" next to the subject and body for the state of the email.
  function showDraftState(){setUiText('draftBadge',email.edited?'Edited by you':'Template');$('resetEdits').hidden=!email.edited;}
  // Shows the email's subject and body, and the badge and "Update from template" next to it for its state.
  function showDraft(){
    const {subject,body}=email.text();
    $('subject').value=subject;
    $('body').value=body;
    showDraftState();
  }
  // Builds a new email without manual edits from the working template and the field inputs, so every value is bound.
  function render(){
    email=FlexEmailModel.emailModel(workingTemplate,fieldValues(),emailText);textOnlyEdits=false;showDraft();
    pending=PendingCause.none;$('pendingNotice').hidden=true;setUiText('error','');setUiText('actionStatus','');
    writeShareLink();
  }
  // Sets the text of the open notice (error false) or of the send error (error true) by pending: the template
  // text when the template changed, else the details text, which only a field change of textOnlyEdits leaves open.
  function setPendingText(error){
    const template=pending===PendingCause.template;
    if(error)setUiText('error',template?'The template has changed. Select “Update from template”, then review the email.':'The details have changed. Select “Update from template”, then review the email.');
    else setUiText('pendingText',template?'The template has changed. Update the email to use it. This will replace your manual edits.':'The block details have changed. Update the email to use them. This will replace your manual edits.');
  }
  // Shows the notice that offers "Update from template" and keeps sending until then. cause is PendingCause.template or
  // PendingCause.details; an open template notice stays, as a template change wins over a details change.
  function showPending(cause){
    if(pending!==PendingCause.template)pending=cause;
    $('pendingNotice').hidden=false;setPendingText(false);
  }
  // The email's bound values follow the field inputs and the email is shown.
  function followFields(){email.follow(fieldValues());showDraft();}
  // The start of every change of the template or the fields: clears the action status and builds an email without
  // manual edits again. Returns true when it did, so the caller has nothing left to do; false for an edited email.
  function renderUnlessEdited(){
    setUiText('actionStatus','');
    if(email.edited)return false;
    render();return true;
  }
  // After a change of the template (or the fields it set): an email without manual edits is built again; one with
  // manual edits is kept, follows the fields and shows the notice.
  function parametersChanged(){
    if(renderUnlessEdited())return;
    if(!textOnlyEdits)followFields();
    showPending(PendingCause.template);
  }
  // After a field change the email's bound values follow the fields; manual edits without bound values only show the
  // notice.
  function fieldsChanged(){
    if(renderUnlessEdited())return;
    if(textOnlyEdits)showPending(PendingCause.details);
    else followFields();
  }
  function fieldChanged(event){editedFields.add(event.target.dataset.fieldKey||event.target.id);event.target.setCustomValidity('');fieldsChanged();}
  // Enables or disables both save buttons: a template that fails the check cannot be saved either way.
  function setSaveEnabled(enabled){for(const id of ['saveOwnTemplate','saveAsTemplate'])$(id).disabled=!enabled;}
  // Loads the active template into the editor and the working copy and rebuilds the fields; shows the own template's (or a
  // share link's own template's) name or the type's label and hint, hides Save, Rename and Delete unless a stored own
  // template is selected and shows the loaded text's check result (checkEditor): the status and the save buttons.
  function loadEditor(){
    const {template:t,own,builtin,name}=templateChoice();
    $('templateSubject').value=t.subject;$('templateBody').value=t.body;
    workingTemplate={subject:t.subject,body:t.body};updateFields(t);
    // A named template shows its name as typed and has no issue-type hint.
    if(name!==undefined)setPlainText('typeButtonText',name);else setUiText('typeButtonText',builtin.label);
    setUiText('typeHint',builtin?builtin.hint:'');for(const id of ['saveOwnTemplate','renameOwnTemplate','deleteOwnTemplate'])$(id).hidden=!own;
    checkEditor();showBase();
  }
  // Shows, for the selected own template with a live base (FlexOwnTemplates.baseSource), the editor's "Made from" line with
  // the base's name (a built-in label translated, an own name as typed) and its "Use base template text" button; hides
  // them for built-in and link templates and for own templates without a live base. The note under the type menu shows
  // while FlexOwnTemplates.baseNoteShown holds for the selected own template. Called whenever the selection or the stored
  // list changes, so the line, the button and the note stay in step.
  function showBase(){
    const {own}=templateChoice(),source=own&&FlexOwnTemplates.baseSource(own,preferences.ownTemplates,defaults);
    $('baseNotice').hidden=!own||!FlexOwnTemplates.baseNoteShown(own,preferences.ownTemplates,defaults);
    $('baseInfo').hidden=!source;
    if(!source)return;
    if(FlexOwnTemplates.isOwnBase(own.base))setPlainText('baseName',source.name);else setUiText('baseName',source.label);
  }
  $('type').addEventListener('change',()=>{loadEditor();parametersChanged();});
  // Checks the editor's current subject and body: an empty one (after trim) or one that fails FlexTemplating.check shows
  // why in #templateStatus and disables both save buttons, valid text clears the status and enables them. Returns
  // whether the text is valid.
  function checkEditor(){
    const subject=$('templateSubject').value,body=$('templateBody').value;
    const problem=!subject.trim()||!body.trim()?{message:'Enter a template subject and body.'}:FlexTemplating.check(subject,body);
    if(problem)setUiText('templateStatus',problem.message,problem.detail);else setUiText('templateStatus','');
    setSaveEnabled(!problem);
    return !problem;
  }
  // Each valid edit of the template editor becomes the working copy and rebuilds the email like a details change.
  // A template that fails the check only shows why in #templateStatus and cannot be saved: the working copy and the
  // email keep their last valid form.
  function templateEdited(){
    if(!checkEditor())return;
    workingTemplate={subject:$('templateSubject').value,body:$('templateBody').value};updateFields(workingTemplate);parametersChanged();
  }
  for(const id of ['templateSubject','templateBody'])$(id).addEventListener('input',templateEdited);
  // The own template editor actions (Save as a separate template, Save, Rename, Delete, the base buttons and the New
  // template dialog, see own-template-actions.js) are wired here, where every handler around them is wired; the page's
  // state reaches them through these deps, so this file stays its owner. preferences and linkTemplates are never
  // rebound, so the objects are passed; linkOwn and workingTemplate are rebound, so they go through functions.
  const ownTemplateActions=FlexOwnTemplateActions.create({
    preferences,savePreferences,linkTemplates,dropLinkOwn:()=>{linkOwn=undefined;},workingTemplate:()=>workingTemplate,templateChoice,
    builtins:defaults,nameMaxLength:config.ownTemplates.nameMaxLength,typeMenu,typeTree,t,format,setUiText,setPlainText,
    showOwnTemplates,loadEditor,parametersChanged,showBase,
  });
  // Puts the editor and the working copy back to the active template; the email follows as after an edit.
  $('discardTemplateEdits').addEventListener('click',()=>{loadEditor();parametersChanged();});
  for(const id of fieldIds)$(id).addEventListener('input',fieldChanged);
  // Each input in the subject or the body is a manual edit of the draft. Its range comes from the selection the edit
  // event changes, recorded before the input (see FlexEmailModel.editRange).
  for(const id of ['subject','body']){
    let selection;
    $(id).addEventListener('beforeinput',()=>{selection={start:$(id).selectionStart,end:$(id).selectionEnd};});
    $(id).addEventListener('input',event=>{
      const range=FlexEmailModel.editRange(email.text()[id],$(id).value,selection,event.inputType);selection=undefined;
      email.edit(id,range);
      showDraftState();setUiText('error','');setUiText('actionStatus','');
    });
  }
  $('name').addEventListener('change',savePreferences);
  for(const {checkbox,email:emailInput} of recipientRows){
    $(checkbox).addEventListener('change',()=>{updateRecipientHint();setUiText('error','');setUiText('actionStatus','');});
    $(emailInput).addEventListener('input',()=>{updateRecipientHint();setUiText('error','');setUiText('actionStatus','');});
    $(emailInput).addEventListener('change',()=>{$(emailInput).value=$(emailInput).value.trim();updateRecipientHint();savePreferences();});
  }
  $('emailCustom').addEventListener('input',()=>{linkAddress=false;});
  $('language').addEventListener('change',()=>{language=$('language').value==='en'?'en':'ru';applyLanguage();savePreferences();});
  for(const id of ['regenerate','resetEdits'])$(id).addEventListener('click',render);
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
    if(pending!==PendingCause.none){setPendingText(true);$('regenerate').focus();return false;}
    if(!email.edited)render();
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
  // The state a share link carries (see share-link.js). The working template of a built-in type travels as a
  // fingerprint while it equals the built-in text and as its text otherwise; with an own template (stored, or opened from
  // a share link) selected it travels as its name, id (the stored template's, or the one the opened link carried, if any)
  // and text under FlexShareLink.ownTemplateKey, without its base. Only touched fields
  // travel, and the sender's name is replaced with {{name}} in field values, edits and the email; the name and
  // language never travel.
  function shareState(){
    const key=$('type').value,active=workingTemplate,choice=templateChoice(),{builtin}=choice;
    const id=choice.own?.id??linkOwn?.id;
    const template=choice.name!==undefined?{key:FlexShareLink.ownTemplateKey,name:choice.name,...id&&{id},subject:active.subject,body:active.body}:
      FlexTemplateChoice.same(active,builtin)?{key,builtin:FlexShareLink.fingerprint(builtin.subject,builtin.body)}:{key,subject:active.subject,body:active.body};
    const withoutName=text=>FlexShareLink.replaceName(text,$('name').value);
    const fields={};
    for(const field of editedFields)if(field!=='name')fields[field]=withoutName(fieldInputs.get(field).value);
    const subject=withoutName($('subject').value),body=withoutName($('body').value);
    const state={template,fields};
    if(email.edited){
      state.edits={subject,body};
      if(!textOnlyEdits)state.edits.model=FlexShareLink.replaceModelName(email.toJSON(),$('name').value);
    }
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
  // recipient's stored name, custom address and language stay as they were. Resolves to whether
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
      // A built-in marker opens the current built-in text; the text of a type that no longer exists opens as the
      // built-in “Other issue” template (key 'custom'); a template that is not restored leaves a known type with its built-in template. A named
      // template (the sender's own template) whose id names an own template stored on this page opens as a page-only edit
      // of that template: the link's text replaces its stored text until the page closes, nothing is saved. Any other
      // named template opens under its name as the last item of "My templates", for this page only, and keeps its id so
      // that a link made from it carries the id on.
      const opened=FlexShareLink.openTemplate(template,defaults);
      if(opened.name!==undefined){
        const stored=opened.id!==undefined&&preferences.ownTemplates.some(own=>own.id===opened.id);
        if(stored){const key=FlexOwnTemplates.menuKey(opened.id);linkTemplates[key]=opened.template;$('type').value=key;}
        else{linkOwn={name:opened.name,...opened.id!==undefined&&{id:opened.id},template:opened.template};showOwnTemplates();$('type').value=FlexOwnTemplates.linkKey;}
        typeMenu.sync();
      }
      else if(opened.template)linkTemplates[opened.key]=opened.template;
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
    // Manual edits with their bound values follow this page's fields, its saved name included; without them (a link
    // made before bound values, or a model that failed its check) they open as text.
    if(edits){
      textOnlyEdits=!edits.model;
      email=textOnlyEdits?FlexEmailModel.textModel(FlexShareLink.fillName(edits.subject,name),FlexShareLink.fillName(edits.body,name)):
        FlexEmailModel.restoreModel(FlexShareLink.fillModelName(edits.model,name),fieldValues(),emailText);
      showDraft();
    }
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
  applyLanguage();updateRecipientHint();showOwnTemplates();loadEditor();render();
  // Once the link is processed, user edits write the draft; only an applied draft replaces the link at once,
  // so an unreadable link stays in the address (and shows its notice on reload) until the first edit.
  const shareLinkOpening=openShareLink().then(applied=>{linkOpened=true;if(applied)return writeShareLink();});
})();
