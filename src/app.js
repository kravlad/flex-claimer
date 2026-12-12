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
  const translatedAttributes = [
    ...[...document.querySelectorAll('[data-i18n-placeholder]')].map(el=>({el,attribute:'placeholder',source:el.getAttribute('placeholder')})),
    ...[...document.querySelectorAll('[data-i18n-aria]')].map(el=>({el,attribute:'aria-label',source:el.getAttribute('aria-label')}))
  ];
  const dynamicText = new Map();
  const t = text => language === 'ru' ? (russian[text] ?? text) : text;
  function setUiText(id,source,suffix='') {
    dynamicText.set(id,{source,suffix});
    $(id).textContent=t(source)+suffix;
  }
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
  function formatDate(value){
    if (!value) return '';
    const [y,m,d] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US',{year:'numeric',month:'long',day:'numeric'}).format(new Date(y,m-1,d,12));
  }
  function formatTime(value){
    if (!value) return '';
    const [h,m] = value.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2,'0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  function values(){
    const value=id=>activeFields.has(id)?fieldInputs.get(id).value:'';
    const startValue=value('start'),endValue=value('end');
    const date=formatDate(value('date')),start=formatTime(startValue),end=formatTime(endValue);
    const overnight=endValue && startValue && endValue < startValue;
    const time=start ? `${start}${end ? `–${end}${overnight?` (${emailText.overnight})`:''}`:''}` : end ? `(${emailText.endingAt} ${end})` : '';
    const block=[date,time].filter(Boolean).join(start?', ':' ');
    const data={date,start,end,block,station:value('station').trim(),name:value('name').trim(),details:value('details').trim()};
    for(const key of activeFields)if(!fieldIds.includes(key))data[key]=value(key).trim();
    return data;
  }
  function fill(template,data){
    return FlexTemplating.render(template,data,{omitEmptyStartComma:true});
  }
  function contains(template,key){return FlexTemplating.interpolates(template,key);}
  function render(){
    const t=activeTemplate(),data=values();
    $('subject').value=fill(t.subject,data);
    let body=fill(t.body,data).trim();
    if(data.station&&!contains(t.body,'station')) body+=`\n\n${emailText.stationLabel} ${data.station}`;
    if(data.details&&!contains(t.body,'details')) body+=`\n\n${emailText.detailsLabel}\n${data.details}`;
    if(!contains(t.body,'name')) body+=`\n\n${emailText.signoff}${data.name?'\n'+data.name:''}`;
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
    if(/\{\{[^{}]+\}\}/.test($('subject').value+'\n'+$('body').value)){setUiText('error','The email still contains template variables. Replace them with actual values.');return false;}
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
  // only touched fields travel, and the sender's name is replaced with {{name}}; the name and language never travel.
  function shareState(){
    const key=$('type').value,active=activeTemplate(),builtin=defaults[key];
    const template=active.subject===builtin.subject&&active.body===builtin.body?{key,builtin:FlexShareLink.fingerprint(builtin.subject,builtin.body)}:{key,subject:active.subject,body:active.body};
    const fields={};
    for(const field of editedFields)if(field!=='name')fields[field]=fieldInputs.get(field).value;
    const withoutName=text=>FlexShareLink.replaceName(text,$('name').value);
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
  // before the link the page was opened with has been applied, so loading never overwrites it.
  async function writeShareLink(){
    if(!linkOpened)return;
    const sequence=++shareSequence,fragment=await FlexShareLink.encode(shareState());
    if(sequence===shareSequence)history.replaceState(history.state,'',`${location.pathname}${location.search}#${fragment}`);
  }
  // Any user edit may change the draft (fields, type, subject and body, recipients), so every input and change
  // event rewrites the link; the edit's own handlers have run by the time the event bubbles to the document.
  for(const type of ['input','change'])document.addEventListener(type,writeShareLink);
  // What the page tells about the opened share link, one line each; functions, so they read in the current language.
  const linkMessages=[];
  // A link that opens nothing, by the problem share-link.js reports for it.
  const unreadableLinks={
    link:'This link is damaged or incomplete and could not be opened.',
    version:'This link was made by an unknown version of the page and could not be opened.',
    compression:'This browser cannot decompress this link, so it could not be opened.'
  };
  // How the notice names a part of a link that could not be restored.
  const partNames={template:'template',fields:'field values',edits:'manual edits',recipients:'recipients',email:'generated email'};
  const problemName=({part,key})=>part==='field'?t('field “{key}”').replace('{key}',key):t(partNames[part]);
  function showLinkNotice(){
    $('linkNotice').replaceChildren(...linkMessages.map(message=>{const line=document.createElement('div');line.textContent=message();return line;}));
    $('linkNotice').hidden=!linkMessages.length;
  }
  // Opens the draft in the address fragment on this page only: nothing from a link is saved, so the
  // recipient's stored templates, name, custom address and language stay as they were.
  async function openShareLink(){
    const fragment=location.hash.slice(1);
    if(!fragment)return;
    const {state:{template,fields={},edits,recipients},problems}=await FlexShareLink.decode(fragment);
    const unreadable=unreadableLinks[problems[0]?.part];
    if(unreadable){linkMessages.push(()=>t(unreadable));showLinkNotice();return;}
    const known=template&&Object.hasOwn(defaults,template.key);
    const selectType=key=>{$('type').value=key;typeMenu.sync();};
    if(known&&template.builtin){
      // A built-in marker opens the current built-in text, even over the recipient's saved version.
      const builtin=defaults[template.key];
      linkTemplates[template.key]=builtin;selectType(template.key);
      if(template.builtin!==FlexShareLink.fingerprint(builtin.subject,builtin.body))linkMessages.push(()=>t('The template was updated after this link was made. The email may differ from what the sender saw.'));
    }else if(template&&!template.builtin&&!FlexTemplating.check(template.subject,template.body)){
      // The text of a type that no longer exists still opens, as the custom template.
      const key=known?template.key:'custom';
      linkTemplates[key]={subject:template.subject,body:template.body};selectType(key);
      if(!known)linkMessages.push(()=>t('The issue type from this link no longer exists. Its template opened as Custom.'));
    }else if(template){
      // Invalid text, or a built-in marker of a type that no longer exists: the template is not restored.
      // A known type still opens, with the recipient's usual template for it.
      problems.unshift({part:'template'});
      if(known)selectType(template.key);
    }
    // Restored fields count as touched, so the template's defaults do not replace them; a custom field gets
    // its input even when the template hides it, to keep the sender's hidden values.
    for(const [key,value] of Object.entries(fields)){
      if(!fieldInputs.has(key))addCustomField(key);
      editedFields.add(key);fieldInputs.get(key).value=value;
    }
    loadEditor();render();
    // The recipient's saved name fills {{name}}; without one the placeholder stays, showing what is missing.
    const name=preferences.name||'';
    if(edits){$('subject').value=FlexShareLink.fillName(edits.subject,name);$('body').value=FlexShareLink.fillName(edits.body,name);edited=true;setUiText('draftBadge','Edited by you');}
    if(recipients){
      $('sendSupport').checked=recipients.support;$('sendJeff').checked=recipients.jeff;$('sendCustom').checked=recipients.custom;
      $('emailCustom').value=recipients.address;linkAddress=true;updateRecipientHint();
    }
    if(problems.length)linkMessages.push(()=>t('Some parts of this link could not be restored: ')+problems.map(problemName).join(', '));
    showLinkNotice();
  }
  const copyMenu=$('copyMenu'),copyToggle=copyMenu.querySelector('summary');
  document.addEventListener('click',event=>{if(!copyMenu.contains(event.target))copyMenu.open=false;});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&copyMenu.open){event.preventDefault();copyMenu.open=false;copyToggle.focus();}
  });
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
    if(!validate())return;
    let text=$('body').value;
    if(format==='object'){
      const to=validatedRecipients();
      if(!to)return;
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
      return;
    }
    const message=format==='object'?'Email copied as a JSON object.':format==='line'?'Email body copied as a single-line JSON string.':'Email body copied.';
    setUiText('actionStatus',message);
  }
  $('copy').addEventListener('click',()=>copyEmail());
  $('copyOneLine').addEventListener('click',()=>copyEmail('line'));
  $('copyJson').addEventListener('click',()=>copyEmail('object'));
  // Copies the page address with the current draft. Unlike the email copies it does not check the draft:
  // a share link may carry unfinished work.
  async function copyShareLink(){
    copyMenu.open=false;copyToggle.focus();
    await opening;await writeShareLink();
    const url=location.href;
    if(await writeClipboard(url)){setUiText('actionStatus','Share link copied. It contains the data you entered, so share it only with people you trust.');return;}
    window.prompt(t('Copy this link using Ctrl/Cmd+C:'),url);
    setUiText('actionStatus','Automatic copying is unavailable. Copy the link from the dialog.');
  }
  $('copyShareLink').addEventListener('click',copyShareLink);
  $('blockForm').addEventListener('submit',event=>{event.preventDefault();$('createEmail').click();});
  applyLanguage();updateRecipientHint();loadEditor();render();
  const opening=openShareLink().then(()=>{linkOpened=true;return writeShareLink();});
})();
