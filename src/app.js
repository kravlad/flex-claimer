(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const STORAGE_KEY = 'flex-claimer.preferences.v1';
  const {config,translations,templates} = window.FLEX_CLAIMER_DATA;
  const russian = translations.ru;
  // Issue type menu: groups sorted by name, each with its templates in file-name order, then the templates
  // without a group, then the "My templates" group (id 'own'): its first leaf is the "New template…" action, the own
  // templates follow through setItems. Built before the translatable text is collected below, so its labels get translated.
  const groups = new Map(), ungrouped = [];
  for (const [key,{label,group}] of Object.entries(templates)) {
    if (!group) ungrouped.push({key,label});
    else { if (!groups.has(group)) groups.set(group,[]); groups.get(group).push({key,label}); }
  }
  const typeTree = [...[...groups].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([label,items])=>({label,items})),...ungrouped,{id:'own',label:'My templates',items:[{key:'own:new',label:'New template…',action:true}]}];
  const typeMenu = FlexTypeMenu.create({container:$('typeMenu'),input:$('type'),labelId:'typeLabel',tree:typeTree,onAction:openNewTemplate});
  $('type').value = typeMenu.firstKey;typeMenu.sync();
  let language = 'en';
  const staticText = [...document.querySelectorAll('[data-i18n]')].map(el=>({el,source:el.textContent}));
  const translatedAttributes = [['data-i18n-placeholder','placeholder'],['data-i18n-aria','aria-label'],['data-i18n-title','title']]
    .flatMap(([selector,attribute])=>[...document.querySelectorAll(`[${selector}]`)].map(el=>({el,attribute,source:el.getAttribute(attribute)})));
  const dynamicText = new Map();
  const t = text => language === 'ru' ? (russian[text] ?? text) : text;
  // Fills the {key} placeholders of a translated text from values; a function replacer keeps "$" in a value literal.
  function format(text,values){return text.replace(/\{(\w+)\}/g,(match,key)=>Object.hasOwn(values,key)?values[key]:match);}
  function setUiText(id,source,suffix='') {
    dynamicText.set(id,{source,suffix});
    $(id).textContent=t(source)+suffix;
  }
  // Shows text as given, never translated, now or after a later language change (an own template's name).
  function setPlainText(id,text){dynamicText.delete(id);$(id).textContent=text;}
  function applyLanguage() {
    document.documentElement.lang=language;
    document.title=t('Flex Claimer — contact support');
    $('language').value=language;
    for(const {el,source} of staticText)el.textContent=t(source);
    for(const {el,attribute,source} of translatedAttributes)el.setAttribute(attribute,t(source));
    for(const [id,{source,suffix}] of dynamicText)$(id).textContent=t(source)+suffix;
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
    typeMenu.setItems('own',items);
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
  // Regenerates the subject and body from the working template and the field inputs (see FlexTemplating.email).
  function render(){
    const {subject,body}=FlexTemplating.email(workingTemplate,Object.fromEntries([...fieldInputs].map(([key,input])=>[key,input.value])),emailText);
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
  // Enables or disables both save buttons: a template that fails the check cannot be saved either way.
  function setSaveEnabled(enabled){for(const id of ['saveOwnTemplate','saveAsTemplate'])$(id).disabled=!enabled;}
  // Loads the active template into the editor and the working copy and rebuilds the fields; shows the own template's (or a
  // share link's own template's) name or the type's label and hint, hides Save, Rename and Delete unless a stored own
  // template is selected and clears the status.
  function loadEditor(){
    const {template:t,own,builtin,name}=templateChoice();
    $('templateSubject').value=t.subject;$('templateBody').value=t.body;
    workingTemplate=FlexTemplateChoice.text(t.subject,t.body);updateFields(t);
    // A named template shows its name as typed and has no issue-type hint.
    if(name!==undefined)setPlainText('typeButtonText',name);else setUiText('typeButtonText',builtin.label);
    setUiText('typeHint',builtin?builtin.hint:'');setUiText('templateStatus','');setSaveEnabled(true);for(const id of ['saveOwnTemplate','renameOwnTemplate','deleteOwnTemplate'])$(id).hidden=!own;
    showBase();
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
    if(own.base.key===undefined)setPlainText('baseName',source.name);else setUiText('baseName',source.label);
  }
  $('type').addEventListener('change',()=>{loadEditor();parametersChanged();});
  // Each valid edit of the template editor becomes the working copy and rebuilds the email like a details change.
  // A template that fails the check only shows why in #templateStatus and cannot be saved: the working copy and the
  // email keep their last valid form.
  function templateEdited(){
    const subject=$('templateSubject').value,body=$('templateBody').value;
    setSaveEnabled(false);
    if(!subject.trim()||!body.trim()){setUiText('templateStatus','Enter a template subject and body.');return;}
    const problem=FlexTemplating.check(subject,body);
    if(problem){setUiText('templateStatus',problem.message,problem.detail);return;}
    setUiText('templateStatus','');setSaveEnabled(true);workingTemplate=FlexTemplateChoice.text(subject,body);updateFields(workingTemplate);parametersChanged();
  }
  for(const id of ['templateSubject','templateBody'])$(id).addEventListener('input',templateEdited);
  // Tells where a saved own template lives: in this browser, or, when storage refused the write (stored is false), only
  // in this page's list until it is closed.
  function showTemplateSaved(stored){setUiText('templateStatus',stored?'Template saved in this browser.':'Template saved for this page only. Browser storage is unavailable, so it works only until the page is closed.');}
  // Tells when a deleted own template is gone only from this page's list because storage refused the write (stored is
  // false): it comes back when the page is reopened. A stored deletion shows no status.
  function showTemplateDeleted(stored){if(!stored)setUiText('templateStatus','Template deleted for this page only. Browser storage is unavailable, so it comes back when the page is reopened.');}
  // Checks a name the user typed for an own template (see FlexOwnTemplates.checkName): an empty or too long one only shows
  // why in the status element statusId, and a name of another own template (ignoring case) asks whether to replace it,
  // naming on a new line the templates based on it (menu order, the renamed one left out) as the ones that will follow the
  // new text. The own template with id exceptId (when given) is the one being renamed, so its own name is no clash.
  // Returns {name, clash?} to save under, or undefined when nothing is to be saved.
  function checkedTemplateName(input,statusId,exceptId){
    const maxLength=config.ownTemplates.nameMaxLength,checked=FlexOwnTemplates.checkName(input,preferences.ownTemplates,{maxLength,exceptId});
    if(checked.problem==='empty'){setUiText(statusId,'Enter a template name.');return;}
    if(checked.problem==='tooLong'){setPlainText(statusId,format(t('The template name can be at most {max} characters long.'),{max:maxLength}));return;}
    if(checked.clash){
      const dependents=FlexOwnTemplates.dependents(preferences.ownTemplates,checked.clash.id).filter(other=>other.id!==exceptId);
      const warning=dependents.length?'\n'+format(t('It is the base template of: {names}. They will follow the new text.'),{names:dependents.map(other=>other.name).join(', ')}):'';
      if(!window.confirm(format(t('An own template named “{name}” already exists. Replace it?'),{name:checked.clash.name})+warning))return;
    }
    return checked;
  }
  // Stores template {name, subject, body, base?} as a new own template, or in place of clash (same id) when given,
  // refreshes the menu and selects it; the email follows as after an edit, so manual email edits stay.
  function storeOwnTemplate(template,clash){
    const {list,template:saved}=FlexOwnTemplates.saveAs(preferences.ownTemplates,template,{replace:clash,id:FlexOwnTemplates.newId()});
    preferences.ownTemplates=list;const stored=savePreferences();showOwnTemplates();
    $('type').value=FlexOwnTemplates.menuKey(saved.id);typeMenu.sync();loadEditor();parametersChanged();
    showTemplateSaved(stored);
  }
  // Saves the working copy (trimmed) as a new own template under a name the user types, stores it and selects it; the
  // email follows as after an edit, so manual email edits stay. Made from a built-in template or a share link's edit
  // of one, it is based on that type's shipped text; made from an own template, on that template's stored text. Made from a
  // share link's own template, the name is prefilled with its name, the template has no base, and the link's item leaves
  // the menu once it is saved. An empty
  // or too long name only shows why in #templateStatus; a name of another own template (ignoring case) replaces it in
  // place (same id) once the user confirms, and Cancel saves nothing.
  $('saveAsTemplate').addEventListener('click',()=>{
    const choice=templateChoice();
    const input=window.prompt(t('Template name:'),choice.shared?choice.name:'');
    if(input===null)return;
    const checked=checkedTemplateName(input,'templateStatus');
    if(!checked)return;
    if(choice.shared)linkOwn=undefined;
    storeOwnTemplate({name:checked.name,...FlexTemplateChoice.trimmed(workingTemplate),base:choice.base},checked.clash);
  });
  // Overwrites the selected own template's subject and body with the working copy (trimmed), keeping its name, id and
  // base, stores it and reloads the editor from the stored text; the email follows as after an edit. No prompt.
  $('saveOwnTemplate').addEventListener('click',()=>{
    const {own}=templateChoice();
    preferences.ownTemplates=FlexOwnTemplates.overwrite(preferences.ownTemplates,own.id,FlexTemplateChoice.trimmed(workingTemplate));
    const stored=savePreferences();loadEditor();parametersChanged();
    showTemplateSaved(stored);
  });
  // Renames the selected own template to the name the user types (prefilled with the current one); its id and text stay,
  // and so does its base unless that is the template it replaces. The template is not reloaded, so unsaved edits in the
  // editor and the email stay; only the menu button, the base line and the base note follow.
  $('renameOwnTemplate').addEventListener('click',()=>{
    const {own}=templateChoice(),input=window.prompt(t('Template name:'),own.name);
    if(input===null)return;
    const checked=checkedTemplateName(input,'templateStatus',own.id);
    if(!checked)return;
    // A replaced template is removed and the templates based on it follow the renamed one (see FlexOwnTemplates.rename).
    preferences.ownTemplates=FlexOwnTemplates.rename(preferences.ownTemplates,own.id,checked.name,{replace:checked.clash});
    const stored=savePreferences();showOwnTemplates();setPlainText('typeButtonText',checked.name);showBase();
    showTemplateSaved(stored);
  });
  // Deletes the selected own template once the user confirms; the question names it and, when other own templates are
  // based on it, lists them (menu order) as the ones that lose their link.
  $('deleteOwnTemplate').addEventListener('click',()=>{
    const {own}=templateChoice(),dependents=FlexOwnTemplates.dependents(preferences.ownTemplates,own.id);
    const question=format(t('Delete the own template “{name}”?'),{name:own.name});
    const warning=dependents.length?'\n'+format(t('It is the base template of: {names}. They keep their text but lose the link to it.'),{names:dependents.map(other=>other.name).join(', ')}):'';
    if(!window.confirm(question+warning))return;
    preferences.ownTemplates=FlexOwnTemplates.remove(preferences.ownTemplates,own.id);
    const stored=savePreferences();showOwnTemplates();
    // The deleted template's base is selected while it still exists, otherwise the first issue type.
    const baseMenuKey=own.base&&FlexOwnTemplates.baseMenuKey(own.base);
    $('type').value=FlexOwnTemplates.baseText(own,preferences.ownTemplates,defaults)?baseMenuKey:typeMenu.firstKey;typeMenu.sync();loadEditor();parametersChanged();
    showTemplateDeleted(stored);
  });
  // "Use base template text": at once, with no question, the selected own template and its recorded base text take the base's
  // current text (FlexOwnTemplates.takeBase), stored at once; the editor reloads and the email follows as after an edit,
  // so manual email edits stay.
  function useBaseText(){
    const {own}=templateChoice();
    preferences.ownTemplates=FlexOwnTemplates.takeBase(preferences.ownTemplates,own.id,defaults);
    const stored=savePreferences();loadEditor();parametersChanged();
    showTemplateSaved(stored);
  }
  $('useBaseText').addEventListener('click',useBaseText);
  // "Hide" in the base note: stores the base's current text as hidden (FlexOwnTemplates.hideBaseNote), so the note stays
  // away until the base changes again; the editor and the email stay as they are, and no status is shown.
  $('hideBaseNotice').addEventListener('click',()=>{
    preferences.ownTemplates=FlexOwnTemplates.hideBaseNote(preferences.ownTemplates,templateChoice().own.id,defaults);
    savePreferences();showBase();
  });
  // The choices of the New template dialog's base select, in the current language: "Blank" (value ''), the built-in
  // templates as the type menu holds them (a group as an optgroup, an ungrouped one as an option, values the menu keys),
  // then the own templates in menu order under "My templates" (left out without own templates), names untranslated.
  function baseOptions(){
    const group=(label,options)=>{const node=document.createElement('optgroup');node.label=label;node.append(...options);return node;};
    const own=FlexOwnTemplates.sorted(preferences.ownTemplates).map(template=>new Option(template.name,FlexOwnTemplates.menuKey(template.id)));
    const builtins=typeTree.filter(node=>node.id!=='own').map(node=>node.items?group(t(node.label),node.items.map(leaf=>new Option(t(leaf.label),leaf.key))):new Option(t(node.label),node.key));
    return [new Option(t('Blank'),''),...builtins,...own.length?[group(t('My templates'),own)]:[]];
  }
  // Opens the New template dialog ("New template…" in the type menu) with an empty name, no status and the base choices
  // built for the current language and own templates, the current template (the menu's selected key) preselected; a share
  // link's own template is no base choice (it is not stored and carries no base), so Blank is preselected for it.
  function openNewTemplate(){$('newTemplateName').value='';setUiText('newTemplateStatus','');$('newTemplateBase').replaceChildren(...baseOptions());$('newTemplateBase').value=templateChoice().shared?'':$('type').value;$('newTemplateDialog').showModal();}
  $('newTemplateCancel').addEventListener('click',()=>$('newTemplateDialog').close());
  // Create in the New template dialog: under the name rules of checkedTemplateName (problems shown in the dialog, which
  // stays open, as it does when a replacement is declined) it stores the own template made from the chosen base, selects it
  // and opens it in the editor. A built-in base gives its shipped text, based on it by key; an own one its stored text,
  // based on it by id (see FlexTemplateChoice.resolve); Blank gives an empty subject and body and no base.
  $('newTemplateForm').addEventListener('submit',event=>{
    event.preventDefault();
    const checked=checkedTemplateName($('newTemplateName').value,'newTemplateStatus');
    if(!checked)return;
    const key=$('newTemplateBase').value;
    const {base}=key?FlexTemplateChoice.resolve(key,{linkTemplates:{},linkOwn:undefined,ownTemplates:preferences.ownTemplates,builtins:defaults}):{};
    $('newTemplateDialog').close();$('templateEditor').open=true;
    storeOwnTemplate({name:checked.name,subject:base?.subject??'',body:base?.body??'',base},checked.clash);
  });
  // Puts the editor and the working copy back to the active template; the email follows as after an edit.
  $('discardTemplateEdits').addEventListener('click',()=>{loadEditor();parametersChanged();});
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
  // The state a share link carries (see share-link.js). The working template of a built-in type travels as a
  // fingerprint while it equals the built-in text and as its text otherwise; with an own template (stored, or opened from
  // a share link) selected it travels as its name, id (the stored template's, or the one the opened link carried, if any)
  // and text under the custom key, without its base. Only touched fields
  // travel, and the sender's name is
  // replaced with {{name}} in field values, edits and the email; the name and language never travel.
  function shareState(){
    const key=$('type').value,active=workingTemplate,choice=templateChoice(),{builtin}=choice;
    const id=choice.own?.id??linkOwn?.id;
    const template=choice.name!==undefined?{key:'custom',name:choice.name,...id&&{id},subject:active.subject,body:active.body}:
      FlexTemplateChoice.same(active,builtin)?{key,builtin:FlexShareLink.fingerprint(builtin.subject,builtin.body)}:{key,subject:active.subject,body:active.body};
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
  copyMenu.addEventListener('toggle',()=>setCopyMore(false));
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
  // The links the copy menu puts on the clipboard, by kind: the id of the menu item that copies it, the view the link
  // opens (none: the form; json, text: the machine view of an agent link as JSON or plain text) and the status the page
  // then shows (texts in share-link.js, checked for translations).
  const copiedLinks={
    share:{button:'copyShareLink',status:linkTexts.copied.share},
    agent:{button:'copyAgentLink',view:'json',status:linkTexts.copied.agent},
    text:{button:'copyTextLink',view:'text',status:linkTexts.copied.text},
  };
  // Copies the page address with the current draft as a link of the given kind of copiedLinks.
  // Unlike the email copies it does not check the draft: a share link may carry unfinished work.
  async function copyShareLink(kind){
    const {view,status}=copiedLinks[kind];
    copyMenu.open=false;copyToggle.focus();
    await shareLinkOpening;await writeShareLink();
    // The page's own query (another view, tracking parameters) does not travel; a link carries only its own view.
    const url=new URL(location.href);url.search='';
    if(view)url.searchParams.set('view',view);
    if(await writeClipboard(url.href)){setUiText('actionStatus',status);return;}
    window.prompt(t('Copy this link using Ctrl/Cmd+C:'),url.href);
    setUiText('actionStatus','Automatic copying is unavailable. Copy the link from the dialog.');
  }
  for(const [kind,{button}] of Object.entries(copiedLinks))$(button).addEventListener('click',()=>copyShareLink(kind));
  $('blockForm').addEventListener('submit',event=>{event.preventDefault();$('createEmail').click();});
  applyLanguage();updateRecipientHint();showOwnTemplates();loadEditor();render();
  // Once the link is processed, user edits write the draft; only an applied draft replaces the link at once,
  // so an unreadable link stays in the address (and shows its notice on reload) until the first edit.
  const shareLinkOpening=openShareLink().then(applied=>{linkOpened=true;if(applied)return writeShareLink();});
})();
