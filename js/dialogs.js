// App-owned choice and confirmation windows. Native SAF file pickers and
// keyboard are deliberately left to Android (document permissions).
const $=s=>document.querySelector(s);
function guardedDialog(modal,accept,initial){
 if(!modal.hidden)return Promise.resolve(null);
 const previous=document.activeElement;
 modal.hidden=false;
 return new Promise(resolve=>{
  const finish=value=>{
   modal.hidden=true;
   modal.removeEventListener('click',click);
   document.removeEventListener('keydown',key,true);
   if(previous?.isConnected&&!previous.closest('[hidden]'))previous.focus({preventScroll:true});
   resolve(value);
  };
  const click=e=>{const result=accept(e);if(result!==undefined)finish(result);};
  const key=e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();finish(null);}
   else if(e.key==='Tab'){
    const items=[...modal.querySelectorAll('button:not(:disabled)')];
    if(!items.length)return;
    const i=items.indexOf(document.activeElement);
    if((e.shiftKey&&i<=0)||(!e.shiftKey&&(i===-1||i===items.length-1))){
      e.preventDefault();items[e.shiftKey?items.length-1:0].focus();
    }
   }
  };
  modal.addEventListener('click',click);document.addEventListener('keydown',key,true);
  initial?.focus({preventScroll:true});
 });
}
export async function confirmDialog({title,message='',accept='Подтвердить'}){
 const modal=$('#replace-modal');if(!modal.hidden)return false;
 $('#replace-title').textContent=title;$('#replace-message').textContent=message;
 $('#replace-message').hidden=!message;$('#replace-accept').textContent=accept;
 return !!await guardedDialog(modal,e=>e.target.closest('#replace-accept')?true:e.target===modal||e.target.closest('[data-cancel]')?null:undefined,modal.querySelector('[data-cancel]'));
}
export function chooseDialog(title,options){
 const modal=$('#choice-modal');if(!modal.hidden)return Promise.resolve(null);
 $('#choice-title').textContent=title;
 const list=$('#choice-list');list.replaceChildren();
 for(const option of options){
  const b=document.createElement('button');b.type='button';b.className='btn-secondary choice-option';
  b.dataset.choiceValue=option.value;b.textContent=option.label;b.disabled=!!option.disabled;
  if(option.selected){b.classList.add('selected');b.setAttribute('aria-current','true');}
  list.append(b);
 }
 return guardedDialog(modal,e=>{
  const b=e.target.closest('[data-choice-value]');
  if(b&&!b.disabled)return b.dataset.choiceValue;
  if(e.target===modal||e.target.closest('[data-choice-cancel]'))return null;
 },list.querySelector('.selected:not(:disabled),button:not(:disabled)')||modal.querySelector('[data-choice-cancel]'));
}
const titles={'sm-f-result':'Результат партии','save-f-result':'Результат партии','gdb-base':'Выбор базы','archive-sort-order':'Сортировка','archive-result':'Результат','master-encoding':'Кодировка PDN'};
export function bindChoiceFields(){
 // Preserve native select values, validation, and change events. Intercept
 // opening before the Android WebView can display a platform list.
 document.querySelectorAll('select').forEach(select=>{
   let opening=false;
   async function open(){
    if(opening||select.disabled||!select.options.length)return;
    opening=true;
    try{
      const next=await chooseDialog(titles[select.id]||select.title||select.getAttribute('aria-label')||'Выбор',Array.from(select.options,o=>({value:o.value,label:o.textContent,selected:o.selected,disabled:o.disabled})));
      if(next!==null&&next!==select.value&&[...select.options].some(o=>o.value===next&&!o.disabled)){
       select.value=next;select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }finally{opening=false;}
   }
   // A transparent real button overlays the styled select. This avoids
   // native picker activation and accidental backdrop clicks from pointerdown
   // while preserving the select's actual value and existing layout.
   const wrapper=document.createElement('span');wrapper.className='choice-field';
   if(select.classList.contains('gdb-base-select'))wrapper.classList.add('gdb-base-select');
   select.before(wrapper);wrapper.append(select);
   select.tabIndex=-1;select.setAttribute('aria-hidden','true');
   const trigger=document.createElement('button');trigger.type='button';trigger.className='choice-trigger';
   trigger.setAttribute('aria-haspopup','dialog');trigger.dataset.choiceFor=select.id;
   const update=()=>{trigger.disabled=select.disabled||!select.options.length;trigger.setAttribute('aria-label',(titles[select.id]||select.title||'Выбор')+': '+(select.selectedOptions[0]?.textContent||''));};
   update();wrapper.append(trigger);
   new MutationObserver(update).observe(select,{childList:true,subtree:true,attributes:true});
   select.addEventListener('change',update);
   trigger.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();update();open();});
 });
}
