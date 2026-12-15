// These controls only configure the browser renderer. A fixed size is never
// silently rescaled by the adaptive budget. Preserve the viewport aspect ratio.
const $=id=>document.getElementById(id);
const key='crane-hall.graphics.v2';
const defaults={
  resolution:'native',fps:true,wetFloor:true,exposure:0,
  shadows:2048,reflections:'balanced',filtering:4,normals:true,workLights:true,
  ao:true,bloom:true,fxaa:true
};
const presets={
  fast: {shadows:1024,reflections:'off',filtering:1,normals:true,workLights:true,ao:false,bloom:false,fxaa:true},
  balanced: {shadows:2048,reflections:'balanced',filtering:4,normals:true,workLights:true,ao:true,bloom:true,fxaa:true},
  quality: {shadows:4096,reflections:'full',filtering:16,normals:true,workLights:true,ao:true,bloom:true,fxaa:true}
};

function saved() {
  try {
    const current=localStorage.getItem(key);
    if(current)return JSON.parse(current)||{};
    // Old builds saved the default Auto mode even if only FPS changed.
    // Migrate that default, retaining any explicit fixed-size selection.
    const old=JSON.parse(localStorage.getItem('crane-hall.graphics.v1'))||{};
    if(old.resolution==='auto')delete old.resolution;
    return old;
  } catch {return {}}
}

export function settings(gl,canvas,dirty,dry) {
  const prefs={...defaults};
  const ext=gl.getExtension('EXT_texture_filter_anisotropic');
  const aniso=ext ? gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
  const maxEdge=Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
                         ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  for (const style of [defaults,...Object.values(presets)]) {
    style.filtering=Math.min(style.filtering,aniso);
    if (style.shadows>maxEdge) style.shadows=2048;
  }
  for (const o of $('filtering').options) o.disabled=Number(o.value)>aniso;
  for (const o of $('shadows').options) o.disabled=Number(o.value)>maxEdge;
  let sizes=new Map(),scale=1,windowStart=0,count=0,observations=0,elapsed=0;
  let priorWidth=0, priorHeight=0;
  function refreshSizes() {
    const w=Math.max(1,canvas.clientWidth), h=Math.max(1,canvas.clientHeight);
    const dpr=window.devicePixelRatio||1;
    const size=(factor)=>[Math.max(2,Math.round(w*factor)),Math.max(2,Math.round(h*factor))];
    const autoPixels=w<750?1050000:2073600;
    const limit=Math.min(maxEdge/Math.max(w,h),Math.sqrt(12582912/(w*h)));
    const auto=size(Math.min(limit,dpr,Math.sqrt(autoPixels/(w*h))));
    const nativeScale=Math.min(dpr,maxEdge/Math.max(w,h));
    const nativeSize=size(nativeScale);
    sizes=new Map([['native',nativeSize],['auto',auto]]);
    const el=$('resolution');
    const label=nativeScale<dpr?'Device limit':'Native';
    el.replaceChildren(new Option(label+' · '+nativeSize.join(' × '),'native'),new Option('Auto · adaptive','auto'));
    function option(value,ratio,label) {
      if (ratio>limit+.0001) return;
      const dims=size(ratio);
      sizes.set(value,dims);
      el.add(new Option(label+dims.join(' × '),value));
    }
    for(const edge of [540,720,900,1080,1440,2160]) option(String(edge),edge/Math.min(w,h),'');
    if (!sizes.has(prefs.resolution)) prefs.resolution='native';
    el.value=prefs.resolution;
    scale=1;measureReset();
  }
  refreshSizes();
  function valid(id,value) {
    if(typeof value!==typeof defaults[id]) return false;
    if(id==='exposure')return Number.isFinite(value)&&value>=-1.5&&value<=1.5;
    if(typeof value==='boolean')return true;
    return [...$(id).options].some(o=>!o.disabled && o.value===String(value));
  }
  Object.assign(prefs,defaults);
  for (const [id,value] of Object.entries(saved())) {
    if(Object.hasOwn(defaults,id) && valid(id,value))prefs[id]=value;
  }
  if(dry) prefs.wetFloor=false;
  function reflect() {
    for (const [id,value] of Object.entries(prefs)) {
      const el=$(id);
      if (typeof value==='boolean')el.checked=value;
      else el.value=value;
    }
    $('ev').textContent=(prefs.exposure>0?'+':'')+prefs.exposure.toFixed(1)+' EV';
    $('counter').hidden=!prefs.fps;
    let custom=true;
    for (const [id,preset] of Object.entries(presets)) {
      const selected=Object.keys(preset).every(k=>preset[k]===prefs[k]);
      $(id).setAttribute('aria-pressed',String(selected));
      if(selected)custom=false;
    }
    $('custom').hidden=!custom;
  }
  function change(options) {
    Object.assign(prefs,options);
    if ('resolution' in options) scale=1;
    reflect();
    measureReset();
    dirty();
    try {localStorage.setItem(key,JSON.stringify(prefs))} catch { /* Private browsing can disable storage. */ }
  }
  for(const [id,base] of Object.entries(defaults)) {
    const el=$(id);
    el.addEventListener(id==='exposure'?'input':'change',()=>{
      const value=typeof base==='boolean'?el.checked:typeof base==='number'?Number(el.value):el.value;
      if(valid(id,value))change({[id]:value});
    });
  }
  for(const [id,preset] of Object.entries(presets)) $(id).onclick=()=>change(preset);
  $('defaults').onclick=()=>change(defaults);
  $('exposure').ondblclick=()=>change({exposure:0});
  reflect();

  // FPS is computed from completed animation frame intervals. It includes
  // browser scheduling and vsync. Use real elapsed time, never the clamped dt
  // used to guard the simulation after backgrounding a tab.
  function measureReset() {windowStart=count=observations=elapsed=0}
  function measure(now,paused) {
    if(paused) {
      $('counterValue').textContent='Paused';
      $('counterUnit').hidden=true;
      $('rate').textContent=$('frameTime').textContent='–';
      measureReset();
      return;
    }
    if(!windowStart) {windowStart=now;return}
    count++;
    const span=now-windowStart;
    if (span<500) return;
    const ms=span/count;
    const fps=String(Math.round(1000/ms));
    $('counterValue').textContent=$('rate').textContent=fps;
    $('counterUnit').hidden=false;
    $('frameTime').textContent=ms.toFixed(1)+' ms';
    observations+=count;elapsed+=span;
    windowStart=now;count=0;
    if (elapsed>=1550 && prefs.resolution==='auto') {
      const avg=elapsed/observations;
      if (avg>29) scale=Math.max(.6,scale-.1);
      if (avg<18.8) scale=Math.min(1,scale+.05);
      elapsed=observations=0;
    }
  }
  function outputSize() {
    const [w,h]=sizes.get(prefs.resolution);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h}
    const factor=prefs.resolution==='auto'?scale:1;
    const width=Math.round(w*factor),height=Math.round(h*factor);
    if(width!==priorWidth || height!==priorHeight) {
      $('renderSize').textContent=width+' × '+height;
      priorWidth=width;priorHeight=height;
    }
    return [width,height];
  }
  return {prefs,change,refreshSizes,outputSize,measure,measureReset};
}
