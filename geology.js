import * as T from 'three'
import { randomStream } from './planet-data.js'

// Use the same body-fixed vents for surface deposits and erupting particles.
const vents = `
  vec3 vent(float i) {
    float y=(i-2.5)*.30+.12*sin(seed*2.+i*7.);
    float a=i*2.39996+seed+.36*cos(seed+i*11.);
    return vec3(cos(a)*sqrt(1.-y*y),y,sin(a)*sqrt(1.-y*y));
  }
`

export const geology = `
  uniform int activity;
  uniform float clock;
  ${vents}

  // A bowl and a raised, weathered rim in each occupied cell. Sample the
  // eight surrounding centres in 3D to avoid a seam or polar pinching.
  float basins(vec3 p) {
    vec3 base=floor(p);
    float height=0.;
    for(int i=0;i<8;i++){
      vec3 cell=base+vec3(i%2,(i/2)%2,i/4);
      float size=hash(cell);
      if(size<.48) continue;
      vec3 offset=vec3(hash(cell+11.),hash(cell-8.),hash(cell+23.))-.5;
      float d=length(p-cell-.6*offset)/(.09+.36*size*size);
      height+=.38*exp(-90.*(d-.89)*(d-.89))-.49*(1.-smoothstep(.5,.88,d));
    }
    return height;
  }

  vec3 crust(vec3 p,vec3 tint,float broad,float relief,bool basalt) {
    vec3 q=p*4.5+seed;
    float pits=basins(q+.09*relief);
    if(detail) pits+=.65*basins(q*2.9);
    float dust=layers(q*8.);
    float plate=smoothstep(.36,.56,broad+.21*(relief-.5));
    return tint*(.32+.33*plate+.38*relief+.29*dust+pits*(basalt?.25:1.));
  }

  vec3 glacier(vec3 p,vec3 tint,float relief) {
    vec3 q=p*3.+seed;
    float fault=abs(layers(q+.12*relief)-.5);
    float hairline=abs(layers(q*2.7+.25*relief)-.49);
    float cracks=.69*(1.-smoothstep(.0,.021,fault))+.36*(1.-smoothstep(.0,.016,hairline));
    vec3 snow=mix(tint,vec3(.92,.98,1.),smoothstep(.2,.71,relief));
    return mix(snow*(.78+.31*relief),vec3(.09,.24,.35),cracks);
  }

  vec3 eruptions(vec3 p,vec3 rgb) {
    if(activity==0) return rgb;
    for(int i=0;i<6;i++){
      vec3 axis=vent(float(i));
      float d=length(p-axis);
      if(d>.65) continue;
      vec3 east=normalize(cross(vec3(0.,1.,0.),axis));
      vec2 uv=vec2(dot(p,east),dot(p,cross(axis,east)));
      float grain=layers(p*15.+seed);
      float caldera=d+.04*(grain-.5);
      float cone=1.-smoothstep(.015,.18,caldera);
      float rim=exp(-100.*abs(caldera-.064));
      if(activity==1) {
        // Branching channels cool to a dark crust away from the vent.
        float phase=clock*.8+float(i)*3.;
        float front=.46+.12*sin(phase);
        float f=atan(uv.y,uv.x)*3.+seed+layers(p*6.+seed)*2.+grain*.6+d*4.;
        float width=abs(sin(f))*d;
        float flow=(1.-smoothstep(front-.18,front,d+.12*grain))*(.56+.44*sin(phase-d*16.));
        float magma=(1.-smoothstep(.002,.029,width))*flow+1.-smoothstep(.018,.058,caldera);
        float glow=exp(-18.*width)*flow+cone;
        rgb*=1.-.58*cone-.42*exp(-33.*width)*(1.-smoothstep(.32,.61,d));
        rgb+=vec3(1.,.115,.008)*glow*.81+vec3(1.5,.56,.045)*magma;
      } else {
        vec3 deposit=activity==2 ? vec3(.83,.59,.24) : vec3(.76,.95,1.);
        rgb=mix(rgb,deposit,cone*grain*.68)+deposit*rim*.24;
        rgb*=.54+.46*smoothstep(.024,.055,caldera);
      }
    }
    return rgb;
  }
`

// Jets follow the rotation of their parent. Ice grains and incandescent
// ejecta fall back on ballistic arcs. Gas expands and fades as it rises.
export function createPlumes(uniforms, detail) {
  const count = detail ? 1152 : 288
  const geometry = new T.BufferGeometry()
  const samples = new Float32Array(count * 3)
  const draw = randomStream('ejecta')
  for (let i = 0; i < count; i++) {
    samples.set([i % 6, draw(), draw()], 3 * i)
  }
  geometry.setAttribute('position', new T.BufferAttribute(samples, 3))
  const material = new T.ShaderMaterial({
    uniforms: { seed: uniforms.seed, clock: uniforms.clock, activity: uniforms.activity },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float seed, clock;
      uniform int activity;
      varying vec4 shade;
      ${vents}
      void main(){
        vec3 axis=vent(position.x);
        vec3 east=normalize(cross(vec3(0.,1.,0.),axis));
        float t=fract(position.y+clock*(.35+.18*position.z));
        float a=position.z*6.283+seed;
        float speed=fract(position.y*53.+position.z*13.);
        float pulse=.69+.31*sin(clock*1.4+position.x);
        bool gas=activity==2;
        float h=gas ? .42*t : (activity==3?.44:.15)*4.*t*(1.-t);
        float spread=gas ? .16 : .09;
        vec3 fan=east*cos(a)+cross(axis,east)*sin(a);
        vec3 point=axis*(1.01+h*(.55+.45*speed)*pulse)+fan*(.012+spread*t)*speed;
        if(gas) point+=east*t*t*.12;
        vec4 mv=modelViewMatrix*vec4(point,1.);
        gl_Position=projectionMatrix*mv;
        float projected=length(modelViewMatrix[0].xyz)*projectionMatrix[1][1]/gl_Position.w;
        gl_PointSize=clamp(projected*(gas ? 13.+t*29. : activity==3 ? 9.+t*5. : 3.),1.,52.);
        vec3 tint=gas ? vec3(.93,.83,.68) : activity==3 ? vec3(.74,.92,1.) : vec3(1.,.39,.055);
        shade=vec4(tint,(gas?.115:.68)*(1.-smoothstep(.3,1.,t))*smoothstep(.012,.07,projected));
      }`,
    fragmentShader: `
      varying vec4 shade;
      void main() {
        vec2 q=gl_PointCoord*2.-1.;
        gl_FragColor=vec4(shade.rgb,shade.a*exp(-3.8*dot(q,q)));
      }`,
  })
  const plume = new T.Points(geometry, material)
  plume.frustumCulled = false
  return plume
}
