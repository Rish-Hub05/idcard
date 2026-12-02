/* Photo cropper: move, zoom (wheel / pinch / slider), rotate, brightness & contrast.
   openCropper(src, {outW, outH, title}) -> Promise<dataURL | null>   (JPEG, outW x outH, default 720 x 900 = passport 4:5) */
(function(){
  const css=`.pcrop{position:fixed;inset:0;background:rgba(10,12,16,.82);z-index:1000;display:flex;align-items:center;justify-content:center;padding:12px;font-family:Inter,system-ui,sans-serif}
.pcrop .pc-box{background:#fff;color:#14171c;border-radius:16px;width:100%;max-width:460px;max-height:100%;overflow:auto;padding:14px 16px 16px}
.pcrop h3{margin:0 0 2px;font-size:17px}.pcrop .pc-hint{color:#667085;font-size:12.5px;margin-bottom:8px}
.pcrop .pc-stage{position:relative;touch-action:none;user-select:none;margin:0 auto;border-radius:10px;overflow:hidden;background:#1b1e24;cursor:grab}
.pcrop .pc-stage:active{cursor:grabbing}.pcrop canvas{position:absolute;inset:0;width:100%;height:100%}
.pcrop .pc-row{display:flex;align-items:center;gap:10px;margin-top:10px;font-size:13px}.pcrop .pc-row span{width:84px;color:#475467}
.pcrop input[type=range]{flex:1}
.pcrop .pc-btns{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}
.pcrop button{border:1.5px solid #dfe3ea;background:#fff;color:#14171c;border-radius:10px;padding:10px 12px;font:inherit;font-weight:600;cursor:pointer}
.pcrop button.pc-ok{background:#12805c;border-color:#12805c;color:#fff;flex:1}
.pcrop .pc-tools{display:flex;gap:6px;justify-content:center;margin-top:10px}.pcrop .pc-tools button{padding:8px 10px;font-size:13px}`;
  let styled=false;
  function loadImage(src){return new Promise((ok,no)=>{const i=new Image();if(/^https?:/.test(src))i.crossOrigin='anonymous';i.onload=()=>ok(i);i.onerror=()=>no(new Error('Could not open this image'));i.src=src})}
  function adjust(ctx,w,h,br,ct){ // brightness/contrast in pixels (works in every browser)
    if(br===0&&ct===0)return;const d=ctx.getImageData(0,0,w,h);const p=d.data;const bf=1+br/160,cf=1+ct/120;  // same maths as CSS brightness()+contrast()
    for(let i=0;i<p.length;i+=4){for(let k=0;k<3;k++){let v=(p[i+k]*bf-128)*cf+128;p[i+k]=v<0?0:v>255?255:v}}ctx.putImageData(d,0,0)}
  window.openCropper=async function(src,opt={}){
    const outW=opt.outW||720,outH=opt.outH||900,AR=outW/outH;
    if(!styled){const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);styled=true}
    const img=await loadImage(src);
    return new Promise(resolve=>{
      const wrap=document.createElement('div');wrap.className='pcrop';
      const L=Object.assign({title:'Adjust your photo',hint:'Drag to move · pinch or use the slider to zoom · keep the face inside the oval',rl:'⟲ Rotate',rr:'⟳ Rotate',reset:'Reset',zoom:'Zoom',bright:'Brightness',contrast:'Contrast',cancel:'Cancel',ok:'✓ Use this photo'},opt.labels||{});
      if(opt.title)L.title=opt.title;
      const E=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      wrap.innerHTML=`<div class="pc-box" role="dialog" aria-label="${E(L.title)}"><h3>${E(L.title)}</h3>
        <div class="pc-hint">${E(L.hint)}</div>
        <div class="pc-stage"><canvas class="pc-img"></canvas><canvas class="pc-ov"></canvas></div>
        <div class="pc-tools"><button type="button" data-a="rl">${E(L.rl)}</button><button type="button" data-a="rr">${E(L.rr)}</button><button type="button" data-a="reset">${E(L.reset)}</button></div>
        <div class="pc-row"><span>${E(L.zoom)}</span><input type="range" class="pc-z" min="1" max="4" step="0.01" value="1"></div>
        <div class="pc-row"><span>${E(L.bright)}</span><input type="range" class="pc-b" min="-80" max="80" step="1" value="0"></div>
        <div class="pc-row"><span>${E(L.contrast)}</span><input type="range" class="pc-c" min="-60" max="80" step="1" value="0"></div>
        <div class="pc-btns"><button type="button" data-a="cancel">${E(L.cancel)}</button><button type="button" class="pc-ok" data-a="ok">${E(L.ok)}</button></div></div>`;
      document.body.appendChild(wrap);
      const stage=wrap.querySelector('.pc-stage'),cI=wrap.querySelector('.pc-img'),cO=wrap.querySelector('.pc-ov');
      const zR=wrap.querySelector('.pc-z'),bR=wrap.querySelector('.pc-b'),cR=wrap.querySelector('.pc-c');
      const SW=Math.min(420,window.innerWidth-56),SH=Math.round(SW/AR*1.0)+0;  // stage
      stage.style.width=SW+'px';stage.style.height=Math.min(SH+40,window.innerHeight*0.55)+'px';
      const W=stage.clientWidth,H=stage.clientHeight,dpr=window.devicePixelRatio||1;
      [cI,cO].forEach(c=>{c.width=W*dpr;c.height=H*dpr});
      const m=16;let fh=H-2*m,fw=fh*AR;if(fw>W-2*m){fw=W-2*m;fh=fw/AR}const fx=(W-fw)/2,fy=(H-fh)/2;
      let rot=0,zoom=1,ox=0,oy=0,br=0,ct=0;
      const dims=()=>rot%180===0?[img.width,img.height]:[img.height,img.width];
      const base=()=>{const [iw,ih]=dims();return Math.max(fw/iw,fh/ih)};
      function clamp(){const [iw,ih]=dims();const s=base()*zoom;const mx=Math.max(0,(iw*s-fw)/2),my=Math.max(0,(ih*s-fh)/2);ox=Math.max(-mx,Math.min(mx,ox));oy=Math.max(-my,Math.min(my,oy))}
      function drawImg(ctx,scaleOut,cx,cy){const s=base()*zoom*scaleOut;ctx.save();ctx.translate(cx+ox*scaleOut,cy+oy*scaleOut);ctx.rotate(rot*Math.PI/180);ctx.scale(s,s);ctx.drawImage(img,-img.width/2,-img.height/2);ctx.restore()}
      function render(){clamp();const x=cI.getContext('2d');x.setTransform(dpr,0,0,dpr,0,0);x.fillStyle='#1b1e24';x.fillRect(0,0,W,H);drawImg(x,1,fx+fw/2,fy+fh/2);
        cI.style.filter=`brightness(${1+br/160}) contrast(${1+ct/120})`;
        const o=cO.getContext('2d');o.setTransform(dpr,0,0,dpr,0,0);o.clearRect(0,0,W,H);o.fillStyle='rgba(0,0,0,.55)';o.beginPath();o.rect(0,0,W,H);o.rect(fx+fw,fy,-fw,fh);o.fill('evenodd');
        o.strokeStyle='#fff';o.lineWidth=2;o.strokeRect(fx,fy,fw,fh);if(!opt.noOval){o.setLineDash([6,5]);o.strokeStyle='rgba(255,255,255,.8)';o.beginPath();o.ellipse(fx+fw/2,fy+fh*0.42,fw*0.3,fh*0.3,0,0,Math.PI*2);o.stroke();o.setLineDash([]);}
        o.strokeStyle='rgba(255,255,255,.25)';o.lineWidth=1;for(let i=1;i<3;i++){o.beginPath();o.moveTo(fx+fw*i/3,fy);o.lineTo(fx+fw*i/3,fy+fh);o.moveTo(fx,fy+fh*i/3);o.lineTo(fx+fw,fy+fh*i/3);o.stroke()}}
      // pointer: drag + pinch
      const pts=new Map();let pinch=null;
      stage.addEventListener('pointerdown',e=>{stage.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y),z:zoom}}});
      stage.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;const p=pts.get(e.pointerId);
        if(pts.size===2&&pinch){pts.set(e.pointerId,{x:e.clientX,y:e.clientY});const [a,b]=[...pts.values()];zoom=Math.max(1,Math.min(4,pinch.z*Math.hypot(a.x-b.x,a.y-b.y)/pinch.d));zR.value=zoom}
        else{ox+=e.clientX-p.x;oy+=e.clientY-p.y;pts.set(e.pointerId,{x:e.clientX,y:e.clientY})}render()});
      const up=e=>{pts.delete(e.pointerId);if(pts.size<2)pinch=null};stage.addEventListener('pointerup',up);stage.addEventListener('pointercancel',up);
      stage.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(1,Math.min(4,zoom*(e.deltaY<0?1.06:1/1.06)));zR.value=zoom;render()},{passive:false});
      zR.oninput=()=>{zoom=+zR.value;render()};bR.oninput=()=>{br=+bR.value;render()};cR.oninput=()=>{ct=+cR.value;render()};
      const close=v=>{wrap.remove();document.removeEventListener('keydown',key);resolve(v)};
      const key=e=>{if(e.key==='Escape')close(null)};document.addEventListener('keydown',key);
      wrap.addEventListener('click',e=>{const a=e.target.closest('[data-a]');if(!a)return;const act=a.dataset.a;
        if(act==='rl'){rot=(rot+270)%360;ox=oy=0;render()}
        if(act==='rr'){rot=(rot+90)%360;ox=oy=0;render()}
        if(act==='reset'){rot=0;zoom=1;ox=oy=0;br=0;ct=0;zR.value=1;bR.value=0;cR.value=0;render()}
        if(act==='cancel')close(null);
        if(act==='ok'){const c=document.createElement('canvas');c.width=outW;c.height=outH;const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#fff';x.fillRect(0,0,outW,outH);
          drawImg(x,outW/fw,outW/2,outH/2);try{adjust(x,outW,outH,br,ct)}catch(err){}close(c.toDataURL('image/jpeg',0.88))}});
      render();
    });
  };
})();
