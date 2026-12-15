// WebGL 2 passes. Planar views share the primary material and lighting path.
// The two depth views (sun and transfer motor) are mutually exclusive.
const header = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;
const projection = `
uniform mat4 cam;
uniform vec4 plane;
vec3 reflected(vec3 p) {return p-2.*plane.xyz*dot(plane,vec4(p,1.));}
vec4 project(vec3 p) {
  vec3 r=reflected(p)-cam[0].xyz;
  vec2 q=vec2(dot(r,cam[1].xyz)/cam[1].w,dot(r,cam[2].xyz))/cam[0].w;
  float d=dot(r,cam[3].xyz);
  return vec4(q,1.0004*d-.060012,d);
}
`;

export const vertex = header + projection + `
layout(location=0) in vec3 position;
layout(location=1) in uint normalBits;
layout(location=2) in vec2 uv;
layout(location=3) in uint material;
layout(location=4) in uvec4 joints;
layout(location=5) in vec4 weights;
layout(location=6) in vec3 axisX;
layout(location=7) in vec3 axisY;
layout(location=8) in vec3 axisZ;
layout(location=9) in vec3 origin;
layout(location=10) in vec2 instance;
uniform sampler2D palettes;
uniform mat4 shadowVP;
uniform bool animated;
out vec3 pos;
out vec3 norm;
out vec2 st;
flat out int matID;
flat out int suit;

mat4 joint(uint n) {
  int row=int(instance.x)+int(n);
  return mat4(texelFetch(palettes,ivec2(0,row),0),texelFetch(palettes,ivec2(1,row),0),
              texelFetch(palettes,ivec2(2,row),0),texelFetch(palettes,ivec2(3,row),0));
}

void main() {
  vec3 p=position;
  vec3 n=vec3((uvec3(normalBits)>>uvec3(0,10,20))&1023u)/511.-1.;
  if (animated) {
    mat4 skin=joint(joints.x)*weights.x;
    if (weights.y>0.) skin+=joint(joints.y)*weights.y;
    if (weights.z>0.) skin+=joint(joints.z)*weights.z;
    if (weights.w>0.) skin+=joint(joints.w)*weights.w;
    p=(skin*vec4(p,1.)).xyz;
    n=mat3(skin)*n;
  }
  mat3 model=mat3(axisX,axisY,axisZ);
  pos=model*p+origin;
  norm=normalize(model*n);
  st=uv;
  matID=int(material);
  suit=int(instance.y);
#ifdef DEPTH
  gl_Position=shadowVP*vec4(pos,1.);
#else
  gl_Position=project(pos);
#endif
}`;

export const depthVertex = vertex.replace('precision highp float;', '#define DEPTH\nprecision highp float;');
export const depth = header + 'void main(){}';
export const quad = header + `
out vec2 tex;
void main() {
  tex=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(tex*2.-1.,0,1);
}`;

const color = `
// Bounded, filterable HDR on devices without floating point render targets.
vec4 encode(vec3 c) {c=max(vec3(0.),c);return vec4(sqrt(c/(1.+c)),1.);}
vec3 decode(vec3 c) {c*=c;return c/max(1.-c,vec3(.035));}
float lum(vec3 c) {return dot(c,vec3(.24,.65,.11));}
`;

const environment = `
uniform vec3 sun;
uniform float night;
uniform float time;
float sat(float v){return clamp(v,0.,1.);}
float hash(vec2 p) {
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
float noise2(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float fbm(vec2 p) {return .56*noise2(p)+.28*noise2(p*2.09+8.)+.16*noise2(p*4.31+5.);}
vec3 skylight(vec3 d) {
  float k=exp2(-max(d.y,0.)*4.83);
  float a=pow(sat(dot(d,sun)),6.);
  vec3 c=mix(vec3(.097,.219,.37),vec3(.672,.747,.845),k);
  return mix(c+vec3(1.3,.606,.234)*a,vec3(.067,.117,.228)*(.32+k),night);
}
vec3 sunColor() {return mix(vec3(6.91,4.251,2.286),vec3(.084,.213,.534),night);}
`;

export const sky = header + projection + color + environment + `
in vec2 tex;
out vec4 result;
void main() {
  vec2 p=(2.*tex-1.)*cam[0].w;
  vec3 d=normalize(cam[3].xyz+p.x*cam[1].xyz*cam[1].w+p.y*cam[2].xyz);
  d-=2.*plane.xyz*dot(plane.xyz,d);
  float a=sat(dot(d,sun));
  vec2 coord=d.xz/max(.055,d.y+.096)*vec2(.891,2.49)+vec2(.005*time,0.);
  float lay=fbm(coord), cover=fbm(coord*4.+lay);
  vec3 cloud=mix(vec3(.204,.241,.284),vec3(1.49,.78,.43),pow(a,4.));
  vec3 c=mix(skylight(d),cloud*(.68+cover)*mix(1.,.05,night),smoothstep(.381,.712,lay+.084*cover));
  result=encode(c+sunColor()*(.164*pow(a,79.)+4.*smoothstep(.99987,.99995,a)));
}`;

export const surface = header + projection + color + environment + `
uniform sampler2D materials;
uniform sampler2DArray colourMaps;
uniform sampler2DArray detailMaps;
uniform sampler2DShadow shadowMap;
uniform sampler2D floorView;
uniform sampler2D wallView;
uniform vec2 viewport;
uniform mat4 shadowVP;
uniform vec4 lights[132];
uniform int lightCount;
uniform bool bay;
uniform bool wet;
uniform bool booth;
uniform bool mirror;
uniform bool floorMirror;
uniform bool shadows;
uniform bool normalMaps;
in vec3 pos;
in vec3 norm;
in vec2 st;
flat in int matID;
flat in int suit;
out vec4 result;

float visibility(vec3 ng) {
  if (!shadows) return 1.;
  vec4 p=shadowVP*vec4(pos+ng*(bay?.007:.021),1.);
  if (p.w<=0.) return 1.;
  vec3 q=.5+.5*p.xyz/p.w;
  if (any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))) return 1.;
  q.z-=bay?.00012:.00012;
  vec2 o=.72/vec2(textureSize(shadowMap,0));
  return .25*(texture(shadowMap,q+vec3(o,0.))+texture(shadowMap,q-vec3(o,0.))
       +texture(shadowMap,q+vec3(o.x,-o.y,0.))+texture(shadowMap,q+vec3(-o.x,o.y,0.)));
}

vec3 fresnel(vec3 f0,float h) {return f0+(1.-f0)*pow(1.-sat(h),5.);}
vec3 brdf(vec3 l,vec3 n,vec3 v,vec3 diff,vec3 f0,float a2,float width) {
  float ndl=sat(dot(n,l));
  if (ndl<=0.) return vec3(0.);
  vec3 h=normalize(l+v);
  float ndv=max(.015,dot(n,v)), ndh=sat(dot(n,h));
  float aa=min(1.,a2+width);
  float b=ndh*ndh*(aa-1.)+1.;
  float d=aa/(b*b);
  float g=ndl*sqrt(ndv*ndv*(1.-aa)+aa)+ndv*sqrt(ndl*ndl*(1.-aa)+aa);
  vec3 f=fresnel(f0,dot(h,v));
  return (diff*(1.-f)+f*min(85.,.5*d/max(.02,g)))*(.31831*ndl);
}

vec3 suitColour(int k) {
  if (k<3) return vec3(.029,.269,.395);
  if (k<5) return vec3(.693,.706,.647);
  if (k<7) return vec3(.038,.325,.258);
  return k==7 ? vec3(.273,.074,.039) : vec3(.648,.394,.066);
}
void main() {
  vec2 dx=dFdx(st),dy=dFdy(st);
  vec3 px=dFdx(pos),py=dFdy(pos);
  if (dot(vec4(pos,1.),plane)<-.001) discard;
  vec3 eye=reflected(cam[0].xyz);
  vec3 v=eye-pos;
  float dist=length(v);
  v/=dist;
  vec3 ng=normalize(norm);
  if (dot(ng,v)<0.) ng=-ng;
  vec3 n=ng;
  vec4 m=texelFetch(materials,ivec2(0,matID),0);
  vec4 emit=texelFetch(materials,ivec2(1,matID),0);
  vec4 extra=texelFetch(materials,ivec2(2,matID),0);
  vec3 c=m.rgb;
  float rough=m.w,metal=emit.w;
  if (extra.w>.5) {
    vec3 uv=vec3(st,extra.w-1.);
    vec4 a=textureGrad(colourMaps,uv,dx,dy);
    vec4 b=textureGrad(detailMaps,uv,dx,dy);
    c*=a.rgb*mix(.44,1.,sat((a.a*255.-128.)/127.));
    metal*=sat((b.a*255.-128.)/127.);
    rough*=b.b;
    vec3 t=px*dy.y-py*dx.y;
    t-=ng*dot(t,ng);
    if (normalMaps && dot(t,t)>1e-20) {
      t=normalize(t)*sign(dx.x*dy.y-dx.y*dy.x);
      vec3 bitan=cross(ng,t);
      bitan*=sign(dot(bitan,py*dx.x-px*dy.x)*(dx.x*dy.y-dx.y*dy.x));
      vec2 d=b.xy*2.-1.;
      n=normalize(ng*sqrt(max(.04,1.-dot(d,d)))+t*d.x+bitan*d.y);
    }
  } else if (extra.y>.01) {
    float grit=fbm((pos.xz+pos.y*vec2(.75,1.))*3.87);
    c*=1.+(grit-.5)*extra.y*.66;
    rough+=(grit-.5)*extra.y*.24;
  }
  if (suit>0 && matID==26) c=suitColour(suit);
  if (matID==13) emit.rgb*=.13+.87*pow(.5+.5*cos(time*4.1),3.);
  bool mainPass=dot(plane.xyz,plane.xyz)==0.;
  bool paving=(matID==0 || matID==5) && ng.y>.93 && pos.y<.07;
  float film=0.,puddle=0.;
  if (paving && wet) {
    float field=fbm(pos.xz*vec2(.49,.79)+1.44)+.067*noise2(pos.xz*8.3);
    film=smoothstep(.354,.444,field);
    puddle=smoothstep(.424,.483,field);
    rough=mix(rough,mix(.274,.071,puddle),film);
    c*=1.-.46*film;
    n=normalize(mix(n,ng,film*(.57+.426*puddle)));
  }
  rough=clamp(rough,.07,1.);
  vec3 diff=c*(1.-metal),f0=mix(vec3(.04),c,metal);
  float a2=rough*rough; a2*=a2;
  vec3 r=reflect(-v,n);
  vec3 f=fresnel(f0,dot(n,v));
  float inHall=1.-smoothstep(15.,21.,abs(pos.z));
  float indoors=bay||booth?1.:inHall*(1.-smoothstep(5.8,7.5,abs(pos.x)));
  vec3 ambient=mix(vec3(.245,.276,.344),vec3(.028,.053,.104),night);
  ambient=mix(ambient,mix(vec3(.105,.132,.178),vec3(.038,.061,.098),night),indoors);
  ambient*=.74+.34*ng.y;
  if (bay) ambient*=.42;
  if (booth) ambient=vec3(.032);
  vec3 env=skylight(r)*mix(.67,.186,indoors)*(.58+.42*r.y);
  if (bay||booth) env*=.29;
  if (mainPass && floorMirror && film>.01) {
    vec2 u=gl_FragCoord.xy/viewport;
    vec2 warp=(n.xz-ng.xz)*.066;
    vec3 reflectedColor=decode(texture(floorView,clamp(u+warp,0.,1.)).rgb);
    env=mix(env,reflectedColor,film*(.49+.51*puddle));
    f=mix(f,vec3(.045)+(1.-.045)*pow(1.-sat(dot(v,n)),4.),film);
  } else if (mainPass && matID==21 && mirror && ng.x>.95) {
    env=decode(texture(wallView,gl_FragCoord.xy/viewport).rgb);
  }
  vec3 total=ambient*diff+env*f*(1.-.71*rough);
  if (!bay && !booth && dot(n,sun)>0.) {
    total+=sunColor()*visibility(ng)*brdf(sun,n,v,diff,f0,a2,.00014);
  }
  for (int i=0;i<44;i++) {
    if (i>=lightCount) break;
    vec4 bulb=lights[i*3],power=lights[i*3+1];
    vec3 delta=bulb.xyz-pos;
    float radius2=bulb.w*bulb.w;
    if (dot(delta,delta)>radius2*1.6) continue;
    vec3 axis=lights[i*3+2].xyz;
    delta-=axis*clamp(dot(delta,axis)/(dot(axis,axis)+.000001),-1.,1.);
    float dl=dot(delta,delta);
    if (dl>radius2 || dot(delta,n)<=0.) continue;
    float w=1.-dl/radius2;
    float width=power.w*power.w/(dl+.01);
    float fall=w*w/(dl+power.w*power.w+.025);
    if (bay && i==0 && pos.z>-3.45) fall*=visibility(ng);
    if (matID==21 && mirror) fall*=.073;
    total+=power.rgb*fall*brdf(normalize(delta),n,v,diff,f0,a2,width*.42);
  }
  total+=emit.rgb;
  float len=max(0.,dist-1.5);
  float haze=len*(.0054+.0041*exp2(-max(pos.y,0.)*.44))+len*len*.000062;
  vec3 fog=skylight(-v)*(.096+.39*smoothstep(14.,77.,dist));
  total=mix(total,fog,1.-exp2(-haze));
  result=encode(total);
}`;

export const glow = header + color + `
uniform sampler2D src;
uniform float scale;
in vec2 tex;
out vec4 result;
void main(){
  vec2 d=vec2(1.)/vec2(textureSize(src,0));
  vec3 c=vec3(0.);
  for(int i=0;i<4;i++)for(int j=0;j<4;j++){
    vec2 p=tex+(vec2(float(i),float(j))-1.5)*d*max(1.,scale);
    vec3 k=decode(texture(src,p).rgb);
    if (scale==0.) k*=smoothstep(.42,1.54,lum(k));
    c+=k;
  }
  result=encode(c/16.);
}`;

export const resolve = header + color + `
uniform sampler2D src;
uniform sampler2D smallGlow;
uniform sampler2D wideGlow;
uniform sampler2D zBuffer;
uniform float exposure;
uniform bool useAO;
uniform bool useFXAA;
uniform bool useBloom;
uniform float lens;
in vec2 tex;
out vec4 result;
float zAt(vec2 t) {return .030006/(1.0002-texture(zBuffer,t).x);}
vec3 point(vec2 uv, float z) {
  vec2 aspect=vec2(textureSize(src,0));
  return vec3((uv*2.-1.)*lens*vec2(aspect.x/aspect.y,1.)*z,z);
}
vec3 slope(vec3 origin,vec2 d) {
  float a=zAt(tex+d),b=zAt(tex-d);
  return abs(a-origin.z)<abs(b-origin.z)?point(tex+d,a)-origin:origin-point(tex-d,b);
}
// Restrict the depth test to the nearby hemisphere. Avoid dark outlines
// when the inspector crosses a distant wall or the view cuts to the sky.
float contact(vec2 px) {
  float z=zAt(tex);
  if (z>24.) return 1.;
  vec3 p=point(tex,z);
  vec3 n=-normalize(cross(slope(p,vec2(px.x,0)),slope(p,vec2(0,px.y))));
  float sum=0.;
  vec2 dir=vec2(.707,.707);
  float radius=clamp(.18/(lens*z*px.y),4.,58.);
  for(int i=1;i<=12;i++) {
    dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    vec2 u=tex+round(dir*(1.+radius*float(i*i)/144.))*px;
    vec3 dv=point(u,zAt(u))-p;
    float len2=dot(dv,dv);
    sum+=max(0.,dot(n,dv)*inversesqrt(len2+.00001)-.12)*max(0.,1.-len2*5.);
  }
  return max(.36,1.-sum*.164);
}
vec3 edgeAA(vec2 px) {
  vec3 c=texture(src,tex).rgb;
  vec2 h=px*.75;
  float tl=lum(texture(src,tex+vec2(-h.x,h.y)).rgb);
  float tr=lum(texture(src,tex+h).rgb);
  float bl=lum(texture(src,tex-h).rgb);
  float br=lum(texture(src,tex+vec2(h.x,-h.y)).rgb);
  float lo=min(lum(c),min(min(tl,tr),min(bl,br)));
  float hi=max(lum(c),max(max(tl,tr),max(bl,br)));
  if (hi-lo<.046) return c;
  vec2 d=vec2(bl+br-tl-tr,tl+bl-tr-br);
  d=px*clamp(d/(min(abs(d.x),abs(d.y))+.033*(tl+tr+bl+br)+.008),-6.,6.);
  vec3 a=.5*(texture(src,tex-d*.167).rgb+texture(src,tex+d*.167).rgb);
  vec3 b=a*.5+.25*(texture(src,tex-d*.5).rgb+texture(src,tex+d*.5).rgb);
  return mix(c,lum(b)<lo||lum(b)>hi?a:b,.79);
}
void main() {
  vec2 px=1./vec2(textureSize(src,0));
  vec3 c=decode(useFXAA ? edgeAA(px) : texture(src,tex).rgb);
  if(useAO) c*=contact(px);
  vec3 glow=vec3(0.);
  if(useBloom) glow=decode(texture(smallGlow,tex).rgb)*.061+decode(texture(wideGlow,tex).rgb)*.145;
  vec2 d=tex-.5;
  c=(c+glow)*exposure*(1.-.58*dot(d,d));
  c=max(c,vec3(0.));
  vec3 aces=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
  vec3 mapped=pow(clamp(aces,0.,1.),vec3(.45455));
  mapped=mix(vec3(lum(mapped)),mapped,1.04);
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))-.5;
  result=vec4(mapped+noise/255.,1.);
}`;
