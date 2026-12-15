import * as source from './programs.js?v=ca5c3091241b';

function program(gl, vertex, fragment) {
  const p = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(p,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  const uniforms = {};
  for (let i=0; i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(p,i).name.replace('[0]','');
    uniforms[name] = gl.getUniformLocation(p,name);
  }
  return {use(){gl.useProgram(p)}, ...uniforms};
}

function bind(gl, slot, object, target=gl.TEXTURE_2D) {
  gl.activeTexture(gl.TEXTURE0+slot);
  gl.bindTexture(target,object);
}

function texture(gl, w, h, format, filter) {
  const obj=gl.createTexture();
  const target=gl.TEXTURE_2D;
  bind(gl,0,obj);
  gl.texStorage2D(target,1,format,w,h);
  for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target,key,filter);
  for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(target,key,gl.CLAMP_TO_EDGE);
  return obj;
}

function target(gl, w, h, z=true, shadow=false) {
  const fb=gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
  const color=shadow ? null : texture(gl,w,h,gl.RGBA8,gl.LINEAR);
  const depth=z ? texture(gl,w,h,gl.DEPTH_COMPONENT24,shadow ? gl.LINEAR : gl.NEAREST) : null;
  if (color) gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
  if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depth,0);
  if (shadow) {
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
  }
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Cannot create viewport');
  return {
    color,depth,w,h,
    use() {gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(0,0,w,h)},
    close() {gl.deleteFramebuffer(fb);gl.deleteTexture(depth);gl.deleteTexture(color)}
  };
}

// A single request for both texture arrays. Decode a few layers at a time
// so mobile devices need no second full-sized copy of all 32 images.
async function maps(gl, bytes, count, progress) {
  const data=new DataView(bytes);
  if (data.getUint32(0,true)!==count) throw Error('Mismatched maps');
  const ext=gl.getExtension('EXT_texture_filter_anisotropic');
  const layers=[], t=gl.TEXTURE_2D_ARRAY;
  let start=12;
  for (const plane of [0,1]) {
    const edge=data.getUint32(4*(1+plane),true);
    const obj=gl.createTexture();
    bind(gl,0,obj,t);
    gl.texStorage3D(t,1+Math.log2(edge),plane?gl.RGBA8:gl.SRGB8_ALPHA8,edge,edge,count);
    gl.texParameteri(t,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    if (ext) gl.texParameterf(t,ext.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    for (let base=0;base<count;base+=4) {
      const group=[];
      for(let i=base; i<Math.min(count,base+4); i++) {
        const len=data.getUint32(start,true);
        start+=4;
        const blob=new Blob([new Uint8Array(bytes,start,len)],{type:'image/webp'});
        group.push(createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'}));
        start+=len;
      }
      const batch=await Promise.all(group);
      for (const [i,bitmap] of batch.entries()) {
        if (bitmap.width!==edge || bitmap.height!==edge) throw Error('Invalid surface resolution');
        gl.texSubImage3D(t,0,0,0,base+i,edge,edge,1,gl.RGBA,gl.UNSIGNED_BYTE,bitmap);
        bitmap.close();
      }
      progress((plane*count+base+batch.length)/(count*2));
    }
    gl.generateMipmap(t);
    layers.push(obj);
  }
  if (start!==bytes.byteLength) throw Error('Mismatched surface pack');
  return layers;
}

function geometry(gl, bytes, capacity) {
  const [magic,meshes,mats,nv,ni,layerCount,robot,bones]=new Uint32Array(bytes,0,8);
  const matStart=32+meshes*32, vertStart=matStart+48*mats, indexStart=vertStart+32*nv;
  if (magic!==0x314c4843 || indexStart+ni*4!==bytes.byteLength || robot>=meshes) throw Error('Invalid scene');
  const material=texture(gl,3,mats,gl.RGBA32F,gl.NEAREST);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,3,mats,gl.RGBA,gl.FLOAT,new Float32Array(bytes,matStart,mats*12));
  const joints=texture(gl,4,bones*9,gl.RGBA32F,gl.NEAREST);
  const vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Uint8Array(bytes,vertStart,32*nv),gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(bytes,indexStart,ni),gl.STATIC_DRAW);
  gl.vertexAttribPointer(0,3,gl.FLOAT,false,32,0);
  gl.vertexAttribIPointer(1,1,gl.UNSIGNED_INT,32,12);
  gl.vertexAttribPointer(2,2,gl.HALF_FLOAT,false,32,16);
  gl.vertexAttribIPointer(3,1,gl.UNSIGNED_INT,32,20);
  gl.vertexAttribIPointer(4,4,gl.UNSIGNED_BYTE,32,24);
  gl.vertexAttribPointer(5,4,gl.UNSIGNED_BYTE,true,32,28);
  for (let i=0;i<11;i++) {
    gl.enableVertexAttribArray(i);
    if(i>=6) gl.vertexAttribDivisor(i,1);
  }
  const batch=Array.from({length:meshes},(_,id)=>{
    const [first,indices]=new Uint32Array(bytes,32+id*32,2);
    const bounds=new Float32Array(bytes,40+id*32,6);
    const center=[0,1,2].map(i=>(bounds[i]+bounds[i+3])*.5);
    const radius=Math.hypot(...center.map((v,i)=>v-bounds[i]))+(id===robot?.4:0);
    return {first,indices,id,center,radius,ids:new Uint16Array(capacity),count:0};
  });
  const stream=gl.createBuffer(), data=new Float32Array(capacity*14);
  gl.bindBuffer(gl.ARRAY_BUFFER,stream);
  gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.STREAM_DRAW);
  gl.bindVertexArray(null);
  function upload(s) {
    for (const b of batch) b.count=0;
    for (let i=0;i<s.count;i++) {
      if (!s.ids[i*16+13]) continue;
      const b=batch[s.ids[i*16+15]];
      b.ids[b.count++]=i;
    }
    let offset=0;
    for (const b of batch) {
      b.offset=offset*4;
      for (let k=0;k<b.count;k++) {
        const id=b.ids[k];
        for (let j=0;j<12;j++) data[offset+j]=s.instances[16*id+j];
        data[offset+12]=(s.poses?.[id]||0)*bones;
        data[offset+13]=(b.id===robot && id!==s.lead) ? 1+((id*61)^(id>>1))%8 : 0;
        offset+=14;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,stream);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,offset);
    bind(gl,0,joints);
    if (s.bones.length) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,4,s.bones.length/16,gl.RGBA,gl.FLOAT,s.bones);
  }
  function draw(p, pass, view) {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,stream);
    for (const b of batch) {
      if (!b.count || (b.id===24 && pass==='wall')) continue;
      if ((b.id>=15 && b.id<=19) && view!==6) continue;
      if (view===6 && b.id!==6 && (b.id<15 || b.id>19)) continue;
      for (let a=0;a<5;a++) gl.vertexAttribPointer(6+a,a===4?2:3,gl.FLOAT,false,56,b.offset+12*a);
      gl.uniform1i(p.animated,b.id===robot);
      gl.drawElementsInstanced(gl.TRIANGLES,b.indices,gl.UNSIGNED_INT,b.first*4,b.count);
    }
    gl.bindVertexArray(null);
  }
  return {upload,draw,material,joints,layerCount};
}

// World to light clip space. A lamp behind the transfer partition gets its
// own perspective depth map, so opening the hatch lets light through it.
function shadowMatrix(s,sun) {
  if(s.view===7) {
    const [x,y,z]=s.lights;
    const a=1.007,b=-.14;
    return [ .56,0,0,0, 0,.56,0,0, 0,0,a,1, -x*.56,-y*.56,b-z*a,-z ];
  }
  const [x,y,z]=sun;
  const r=Math.hypot(x,z);
  const a=z/r,b=-x/r;
  return [ a/21,b*y/14,-x/66,0, 0,r/14,-y/66,0, b/21,-a*y/14,-z/66,0, 0,-3*r/14,3*y/66,1 ];
}

export async function renderer(gl, scene, images, capacity, progress) {
  const models=geometry(gl,scene,capacity);
  const [albedo,detail]=await maps(gl,images,models.layerCount,progress);
  const solid=program(gl,source.vertex,source.surface);
  const sky=program(gl,source.quad,source.sky);
  const z=program(gl,source.depthVertex,source.depth);
  const glow=program(gl,source.quad,source.glow);
  const resolve=program(gl,source.quad,source.resolve);
  const shadow=target(gl,2048,2048,true,true);
  const black=texture(gl,1,1,gl.RGBA8,gl.NEAREST);
  const surfaces={};
  for (const [p,names] of [[solid,['palettes','materials','colourMaps','detailMaps','shadowMap','floorView','wallView']],
                           [z,['palettes']],[glow,['src']],[resolve,['src','smallGlow','wideGlow','zBuffer']]]) {
    p.use();
    names.forEach((name,i)=>gl.uniform1i(p[name],i));
  }
  function resize(w,h) {
    if (surfaces.primary?.w===w && surfaces.primary?.h===h) return;
    for (const f of Object.values(surfaces)) f.close();
    surfaces.primary=target(gl,w,h);
    surfaces.floor=target(gl,Math.ceil(w*.53),Math.ceil(h*.53));
    surfaces.wall=target(gl,Math.ceil(w*.73),Math.ceil(h*.73));
    surfaces.small=target(gl,Math.ceil(w/4),Math.ceil(h/4),false);
    surfaces.wide=target(gl,Math.ceil(w/16),Math.ceil(h/16),false);
  }
  const drawQuad=()=>gl.drawArrays(gl.TRIANGLES,0,3);
  function draw(s,w,h) {
    resize(w,h);
    const {primary,floor,wall,small,wide}=surfaces;
    const sunLength=Math.hypot(...s.sun);
    const sun=s.sun.map(a=>a/sunLength);
    const vp=shadowMatrix(s,sun);
    const mirror=s.view===8 && !!s.ids[16*s.mirror+13];
    const wet=s.wet && s.view!==6;
    const mirrorX=s.instances[16*s.mirror+9];
    models.upload(s);
    z.use();
    gl.uniformMatrix4fv(z.shadowVP,false,vp);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.3,2);
    shadow.use();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if(s.view!==6) models.draw(z,'depth',s.view);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    bind(gl,1,models.material);
    bind(gl,2,albedo,gl.TEXTURE_2D_ARRAY);
    bind(gl,3,detail,gl.TEXTURE_2D_ARRAY);
    bind(gl,4,shadow.depth);
    bind(gl,5,black);
    bind(gl,6,black);
    for (const p of [sky,solid]) {
      p.use();
      gl.uniformMatrix4fv(p.cam,false,s.camera);
      gl.uniform3fv(p.sun,sun);
      gl.uniform1f(p.night,s.night);
      gl.uniform1f(p.time,s.time);
    }
    gl.uniform1i(solid.wet,wet);
    gl.uniform1i(solid.mirror,mirror);
    gl.uniform1i(solid.bay,s.view===7);
    gl.uniform1i(solid.booth,s.view===6);
    gl.uniformMatrix4fv(solid.shadowVP,false,vp);
    gl.uniform2f(solid.viewport,w,h);
    // Set up the full work-light rig and lead helmet. Extra workers' tiny
    // emitters use the glow pass instead of growing the per-pixel loop.
    gl.uniform1i(solid.lightCount,Math.min(44,s.lights.length/12));
    gl.uniform4fv(solid.lights,s.lights,0,Math.min(132*4,s.lights.length));
    function scenePass(dest,clip,pass) {
      dest.use();
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      sky.use();
      gl.uniform4fv(sky.plane,clip);
      drawQuad();
      gl.enable(gl.DEPTH_TEST);
      solid.use();
      gl.uniform4fv(solid.plane,clip);
      models.draw(solid,pass,s.view);
    }
    if (wet) scenePass(floor,[0,1,0,-.014],'floor');
    if (mirror) scenePass(wall,[1,0,0,-mirrorX-.001],'wall');
    if (wet) bind(gl,5,floor.color);
    if (mirror) bind(gl,6,wall.color);
    scenePass(primary,[0,0,0,0],'primary');

    gl.disable(gl.DEPTH_TEST);
    glow.use();
    small.use();
    bind(gl,0,primary.color);
    gl.uniform1f(glow.scale,0);
    drawQuad();
    wide.use();
    bind(gl,0,small.color);
    gl.uniform1f(glow.scale,1.39);
    drawQuad();
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
    resolve.use();
    gl.uniform1f(resolve.exposure,1.17+.45*s.night);
    gl.uniform1f(resolve.lens,s.camera[3]);
    bind(gl,0,primary.color);
    bind(gl,1,small.color);
    bind(gl,2,wide.color);
    bind(gl,3,primary.depth);
    drawQuad();
  }
  return draw;
}
