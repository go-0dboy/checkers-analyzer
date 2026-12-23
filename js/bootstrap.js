/* Only startup faults are forwarded to the native recovery screen. */
(function(){
  window.__checkersBootReady=false;
  function report(message){
    if(window.__checkersBootReady)return;
    try{if(window.CheckersAndroid&&window.CheckersAndroid.startupError)window.CheckersAndroid.startupError(String(message).slice(0,400));}catch(e){}
  }
  window.addEventListener('error',function(e){
    if(e.message)report(e.message);
    else if(e.target&&e.target.tagName==='SCRIPT')report('Не удалось загрузить модуль '+(e.target.src||''));
  },true);
  window.addEventListener('unhandledrejection',function(e){report(e.reason&&e.reason.message?e.reason.message:e.reason);});
})();
