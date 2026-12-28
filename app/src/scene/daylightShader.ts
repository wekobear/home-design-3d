// All illumination and the highlight shoulder are linear. Three applies
// the output colour space once, after opaque_fragment.
export const daylightShader = `
  varying vec3 daylightWorld;
  varying vec3 surfaceNormal;
  uniform vec3 dayAmbient, dayBeam, lampTint, sunRay, skyBounds;
  uniform mat4 solarMatrix;
  uniform highp sampler2DShadow solarDepth;
  uniform sampler2D solarGate, heightMap, skyMap;
  uniform vec2 solarTexel;
  uniform float fabric, glaze, stone;
  uniform vec4 heightBounds, fixtures[3];

  float sunlight(vec3 p, vec3 n, float incidence) {
    if(incidence<=.001 || sunRay.y<=.005)return 0.;
    // Move the receiver along its normal, not along the viewing direction.
    // A larger bias at grazing incidence prevents stripes on long floor rays.
    float offset = solarTexel.y*(.52+1.25*(1.-incidence));
    vec3 q=(solarMatrix*vec4(p+n*offset,1.)).xyz*.5+.5;
    float gate=texture2D(solarGate,q.xy).r;
    if(gate<.002)return 0.;
    #ifdef SMALL_SUN_MAP
      return gate*texture(solarDepth,q);
    #else
      vec3 d=vec3(.81*solarTexel.x,.39*solarTexel.x,0.);
      return gate*.25*(texture(solarDepth,q+d)+texture(solarDepth,q-d)
        +texture(solarDepth,q+vec3(d.y,-d.x,0.))+texture(solarDepth,q-vec3(d.y,-d.x,0.)));
    #endif
  }

  float contactShade(vec3 p,vec3 n) {
    vec2 uv=(p.xz+.04*n.xz-heightBounds.xy)*vec2(1.,-1.)/heightBounds.z+.5;
    float level=max(0.,log2(.098*heightBounds.w));
    float close=textureLod(heightMap,uv,level).r*3.-p.y;
    float wide=textureLod(heightMap,uv,level+1.65).r*3.-p.y;
    // A cup or basin on a worktop only rises a few centimetres. Preserve
    // those small steps without tracing a hard outline around rugs on floors.
    float relief=mix(.26,.052,smoothstep(.08,.38,p.y));
    return 1.-.31*smoothstep(.008,relief,close)-.24*smoothstep(.035,.57,wide);
  }

  vec2 fixtureLight(vec3 p,vec3 n,vec3 ray) {
    vec2 value=vec2(0.);
    for(int i=0;i<3;i++) {
      vec4 light=fixtures[i];
      if(light.w<0.)continue;
      vec3 d=light.xyz-p;
      d.x-=clamp(d.x,-light.w,light.w);
      float r=dot(d,d);
      float weight=.24+.76*max(0.,dot(n,d)*inversesqrt(r+.004));
      value.x+=weight*(1.-smoothstep(.09,2.4,r))/(.38+4.65*r);
      // Closest point along a luminous strip to the reflection ray.
      vec3 delta=light.xyz-p;
      float t=max(0.,dot(delta.yz,ray.yz)/max(.001,dot(ray.yz,ray.yz)));
      delta.x-=clamp(delta.x-t*ray.x,-light.w,light.w);
      float highlight=max(0.,dot(delta,ray)*inversesqrt(dot(delta,delta)+.0001));
      value.y+=smoothstep(.89,1.,highlight)*(.35+smoothstep(.985,1.,highlight))/(.46+r);

    }
    return value;
  }

  vec3 expose(vec3 rgb) {
    // A continuous knee compresses bright textiles, ceramics and direct sun
    // without lifting the black point or applying a second gamma correction.
    vec3 x=max(rgb-.55,vec3(0.));
    return min(rgb,vec3(.55))+x/(1.+x/.45);
  }
`;

export type Receiver = 'wall'|'floor'|'furnishing'|'glass'|'outlook';

export function lightingPass(kind:Receiver,standard:boolean) {
  if(kind==='glass')return `
    vec3 V=normalize(cameraPosition-daylightWorld);
    float rim=pow(max(0.,1.-abs(dot(V,normalize(surfaceNormal)))),5.);
    outgoingLight=dayAmbient*vec3(.84,1.,1.11)+lampTint*.32;
    diffuseColor.a=.057+.54*rim+.063*glaze;
  `;
  if(kind==='outlook')return `
      vec3 P=daylightWorld, N=inverseTransformDirection(normal,viewMatrix);
      // The illustrative buildings and trees are outside the home.
      float haze=smoothstep(7.,44.,length(cameraPosition-P));
      vec3 air=dayAmbient*(.055+.26*haze);
      #ifdef USE_ALPHATEST
        // Local canopy sprites retain the original model's green palette.
        outgoingLight=expose(dayAmbient*diffuseColor.rgb*vec3(1.73,1.81,1.34)+air*.61);
      #else
        float lit=max(0.,dot(N,sunRay));
        vec3 outdoor=dayAmbient*(.66+.46*max(0.,N.y)+.12*abs(N.z))+dayBeam*.26*lit;
        float bay=fract((P.y+10.4)/2.94);
        float reveal=smoothstep(.02,.19,1.-bay);
        vec3 facade=diffuseColor.rgb*mix(outdoor,outdoor.brg,.26);
        if(P.x>28.8 && P.x<29.1 && abs(N.x)>.99){
          float paneY=fract((P.y+9.65)/2.94);
          float roomId=floor((P.y+9.65)/2.94);
          // Vary reflected sky and blind height per existing bay. The
          // projected window openings and their original lit set stay fixed.
          float bayId=floor((P.z+1.)/1.19);
          float variation=fract(sin(roomId*13.37+bayId*41.15)*311.18);
          float sky=smoothstep(.0,.6,paneY);
          facade*=mix(vec3(.63,.72,.81),vec3(1.01,1.14,1.27),sky*variation);
          float curtain=smoothstep(.36+.35*variation,.4+.35*variation,paneY);
          facade+=dayAmbient*.15*sky*variation;
          facade=mix(facade,dayAmbient*vec3(.61,.565,.49),curtain*.31);
          facade*=.84+.16*smoothstep(.0,.13,paneY);
        }
        if(P.y< -10.)facade=mix(facade,dayAmbient*.88,haze*haze);
        vec3 light=${standard?'totalEmissiveRadiance':'vec3(0.)'};
        float pane=fract(floor((P.y+9.65)/2.94)*.724+floor((P.z+1.)*1.69)*.318);
        light*=mix(vec3(.39,.49,.66),vec3(1.,.90,.75),pane);
        outgoingLight=expose((facade+light)*(.79+.21*reveal)+air);
      #endif
  `;
  const normal=kind==='furnishing' ? 'inverseTransformDirection(normal,viewMatrix)' : 'normalize(surfaceNormal)';
  const base=kind==='wall' ? 'vec3(.84,.808,.758)' : kind==='floor' ? 'outgoingLight' : 'diffuseColor.rgb';
  return `
    vec3 P=daylightWorld, N=${normal};
    vec3 V=normalize(cameraPosition-P);
    vec2 uv=(P.xz+N.xz*.075-skyBounds.xy)/skyBounds.z;
    {
      vec4 field=texture2D(skyMap,uv);
      vec2 bearing=field.ba*2.-1.;
      float openness=clamp(length(bearing),.62,1.);
      vec3 windowDir=normalize(vec3(bearing.x,.41*openness,bearing.y));
      float facing=max(dot(N,windowDir),0.);
      float up=max(N.y,0.);
      float ao=mix(1.,contactShade(P,N),.18+.82*up);
      float distanceToFloor=smoothstep(.0,.23,P.y);
      ao*=1.-.2*(1.-distanceToFloor)*(1.-up);
      float incidence=max(0.,dot(N,sunRay));
      float beam=sunlight(P,N,incidence);
      vec3 reflection=reflect(-V,N);
      vec2 fixture=fixtureLight(P,N,reflection);
      float pool=.068+.07*up+field.g*(.37+.85*up)+.54*field.g*field.g+1.54*fixture.x;
      vec3 bounce=dayAmbient*(.52+.17*up+.16*N.y+field.r*(.39+.87*facing));
      bounce+=lampTint*pool;
      // Illustrative tile joints use the floor's existing 600 mm module.
      // Keep the joints below a full pixel at a distance.
      #ifdef ORIGINAL_WALLS
        if((abs(P.z+7.955)<.002 && P.x<.66 && N.z>.99) ||
           (abs(P.z+6.782)<.002 && P.x> -2.83 && N.z<-.99) ||
           (abs(P.z+6.124)<.002 && N.z<-.99) ||
           (abs(P.x+1.09)<.002 && P.z< -6.12 && N.x>.99) ||
           (abs(P.x+2.826)<.002 && N.x>.99) ||
           (abs(P.x-.654)<.002 && N.x<-.99)){
          vec2 tile=vec2(abs(N.z)>.5?P.x:P.z,P.y)/.6;
          vec2 width=max(fwidth(tile),vec2(.0001));
          vec2 line=1.-smoothstep(vec2(0.),width+.0018,abs(fract(tile+.5)-.5));
          vec2 grout=line*min(vec2(1.),.004/width);
          bounce*=1.-.23*max(grout.x,grout.y);
          bounce+=lampTint*(.11*fixture.y+.027*smoothstep(.15,.88,reflection.y));
        }
      #endif
      ${kind==='wall' ? `
        // The height map cannot resolve the undersides of wall art. Keep
        // contact near the skirting and a soft ceiling return on verticals.
        ao=mix(.87,1.,smoothstep(0.,.32,P.y))*(1.-.13*smoothstep(2.3,2.85,P.y)*(1.-up));
        bounce*=.78+.32*smoothstep(.04,2.2,P.y);
      ` : ''}
      ao*=mix(1.,openness,.87);
      vec3 albedo=${base};
      ${kind==='floor' ? `
        // Keep the contact component of the existing painted floor map;
        // remove most of its warm/cool room tint in the simulation.
        float shadow=dot(lightMapTexel.rgb,vec3(.22,.70,.08))*1.26;
        albedo=diffuseColor.rgb*mix(1.,shadow,.63);
      ` : ''}
      ${standard ? `
        // The GLB uses physical shading. Only direct terms depend on the
        // visibility of the solar disc. Do not shadow the luminous panels.
        outgoingLight=material.diffuseColor*bounce*ao+totalEmissiveRadiance;
        outgoingLight+=(reflectedLight.directDiffuse+reflectedLight.directSpecular)*beam;
        float align=max(dot(reflection,windowDir),0.);
        float gloss=1.-roughnessFactor;
        float spec=pow(align,4.+24.*gloss)*field.r*(.4+gloss);
        float rim=pow(1.-clamp(dot(N,V),0.,1.),4.);
        vec3 fresnel=mix(material.specularColor,vec3(1.),rim*gloss);
        float skyReturn=smoothstep(.08,.57,reflection.y);
        float ceiling=1.-smoothstep(.88,1.,reflection.y);
        float stripe=smoothstep(.25,.33,reflection.y)*ceiling;
        float polished=smoothstep(.35,.79,gloss);
        vec3 room=dayAmbient*(.2+spec*3.45+.43*skyReturn);
        room+=lampTint*(.29*pool+.32*skyReturn+fixture.y*6.*polished);
        // A warm ceiling reveal above the darker room and a cool window
        // return give brushed fittings a legible edge in indirect light.
        room+=polished*(dayAmbient+lampTint)*stripe*(.27+1.09*metalnessFactor);
        outgoingLight+=fresnel*ao*room;
        outgoingLight+=fabric*rim*.084*bounce*ao;
      ` : `
        outgoingLight=albedo*(bounce*ao+dayBeam*beam*incidence);
      `}
      ${kind==='floor' ? `
        // Broad, faint window reflection on sealed wood, tighter on glaze.
        float lobe=pow(max(dot(reflect(-V,N),windowDir),0.),mix(5.,16.,glaze));
        float fresnel=.035+.38*pow(1.-clamp(dot(V,N),0.,1.),5.);
        outgoingLight+=dayAmbient*field.r*ao*lobe*fresnel*mix(.67,1.48,glaze);
      ` : ''}
      outgoingLight=expose(outgoingLight*.91);
    }
  `;
}
