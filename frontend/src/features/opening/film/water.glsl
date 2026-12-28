varying vec2 vUv;
uniform sampler2D world,mirror,back,noiseMap;
uniform float sec,aspect,dawn,px,flight,unveil,imprint,night;
uniform vec4 contacts[5];
float n(vec2 p){return texture2D(noiseMap,p).g;}
float sq(float x){return x*x;}
void main(){
 vec2 uv=vec2(vUv.x,1.-vUv.y);
 float y=uv.y, x=(uv.x-.5)*aspect, D=y-.571;
 vec3 bg=texture2D(back,vUv).rgb;
 float mist=smoothstep(3.,9.5,sec);
 if(D>0.){
   float z=.057/(D+.059);
   vec2 p=vec2(x*z,1.2*z);
   float swell=n(p*.58+vec2(sec*.006,.003*sec));
   float fine=n(p*vec2(2.21,7.)+vec2(.018,-.014)*sec+.069*swell);
   float wave=swell+.44*fine+.24*n(p*vec2(5.,19.)+vec2(.03,.005)*sec);
   float w=wave-.83+.135*(n(vec2(x*.315+sec*.003,D*14.-sec*.05))-.5);
   float ripple=.0;
   for(int i=0;i<5;i++){
     vec4 f=contacts[i];vec2 q=uv-f.xy;q.y*=3.1;
     float r=length(q);
     ripple+=cos((r-.147*f.w)*131.)*exp(-abs(r-.16*f.w)*21.)*max(0.,1.-.58*f.w)*.31;
   }
   w+=ripple;
   vec2 lookup=uv+vec2(.038*(fine-.5),.115*w)*pow(D*2.,.84);
   vec2 skyUV=vec2(lookup.x,clamp(1.-1.142+lookup.y,.429,.999));
   float capillary=n(vec2(p.x*9.3+sec*.028,z*56.+.05*sec)+fine*.37);
   capillary+=.38*(n(vec2(x*29.-sec*.08,D*92.+.18*sec))-.5);
   skyUV.x+=(capillary-.5)*(.017+.032*D)/aspect;
   vec3 reflected=texture2D(back,skyUV).rgb;
   float city=1.-smoothstep(3.24,6.68,sec);
   reflected=mix(reflected,vec3(.038,.113,.16),.46*city*smoothstep(.0,.022,D));
   vec3 water=mix(vec3(.017,.079,.123),vec3(.154,.309,.32),mist);
   water=mix(water,vec3(.365,.492,.467),dawn);
   float horizon=smoothstep(.0,.45,D);
   bg=mix(reflected,water,.07+.71*horizon);
   bg+=vec3(.26,.32,.36)*w*(.35+.66*horizon);
   float spec=.23*aspect+.05-.009*sec+.186*sin(3.14159*smoothstep(7.,16.,sec));
   if(aspect<1.1)spec=mix(spec,aspect*.225,smoothstep(9.,14.,sec));
   float sun=exp(-abs(x-spec+.073*w)*13.)*smoothstep(5.3,9.8,sec);
   float moon=exp(-abs(x+.285*aspect-.011*sec)*22.)*(1.-smoothstep(2.,6.,sec));
   bg+=(vec3(1.,.69,.318)*sun+vec3(.36,.69,.94)*moon)*(.23+smoothstep(.085,.285,w)*.98);
   vec4 refl=texture2D(mirror,skyUV);
   vec3 rr=pow(max(refl.rgb,vec3(.0)),vec3(.45454));
   bg=mix(bg,rr*.86+water*.14,refl.a*(.98-.58*horizon)*(1.-smoothstep(.0,.104,flight)));
   // 碎金只出现在受光的波峰，避开主楼倒影的暗部。
   float fleck=smoothstep(.63,.79,capillary+.26*w)*smoothstep(.002,.057,D);
   bg+=(vec3(1.,.79,.37)*sun+vec3(.46,.79,1.)*moon)*fleck*(.67-.52*refl.a);
   for(int i=0;i<5;i++){
     vec4 f=contacts[i];vec2 q=uv-f.xy;
     bg*=1.-.3*(1.-smoothstep(.0,.082,flight))*exp(-sq(q.x/(.43*f.z+.0001))-sq(q.y*36.))*smoothstep(.04,.5,f.w);
     // 五座建筑在长卷中聚齐时，晨光依次掠过基座，荡开一圈圈金色水纹。
     float beat=sec-15.09-.148*float(i);
     if(beat>0.&&beat<.93){
       float a=beat/.93;
       vec2 lens=vec2(q.x*aspect,q.y*4.7);
       float r=length(lens);
       float radius=f.z*aspect*(.29+.68*sqrt(a));
       float d=r-radius+.009*(capillary-.5);
       float shell=exp(-sq(d*440.))+.29*exp(-sq((d+.024)*260.));
       float shine=smoothstep(.0,.22,a)*(1.-smoothstep(.32,1.,a));
       bg+=shine*vec3(1.,.69,.24)*(.85*shell+.22*exp(-abs(d)*35.))*smoothstep(.27,.61,capillary);
     }
   }
   bg=mix(texture2D(back,vec2(uv.x,.429)).rgb,bg,smoothstep(0.,.005,D));
 }
 vec4 obj=texture2D(world,vUv);
 vec3 rgb=pow(max(obj.rgb,vec3(0.)),vec3(1./2.2));
 vec3 outc=bg*(1.-obj.a)+rgb*pow(obj.a,.4);
 float haze=smoothstep(6.,14.,sec)*.12;
 float bloom=0.;
 for(int i=0;i<10;i++){
   float a=2.4*float(i);
   vec2 d=vec2(cos(a),sin(a))*px*(float(i)+2.)*1.6;
   vec3 glow=texture2D(world,vUv+d).rgb;
   bloom+=smoothstep(.36,.99,dot(glow,vec3(.47,.4,.13)))*.022;
 }
 outc+=vec3(1.,.77,.44)*bloom;
 outc+=haze*vec3(1.,.77,.5)*smoothstep(.56,.81,uv.x)*obj.a;
 outc=mix(outc,vec3(.953,.879,.73),smoothstep(16.,17.58,sec)*.39*(1.-smoothstep(.25,.47,uv.x))*(1.-smoothstep(.46,.84,y))*(1.-obj.a));
 float edge=smoothstep(.23,.75,length((uv-.5)*vec2(.95,1.09)));
 outc*=1.-edge*(.23-.1*dawn);
 outc+=.021*(texture2D(noiseMap,gl_FragCoord.xy/256.).r-.5);
 // 晨雾先收去倒影，再露出真实工作台。徽标由页面本身接手。
 float mistOut=smoothstep(.08,.72,flight)*.64;
 vec3 paper=mix(vec3(.952,.93,.848),vec3(.074,.162,.184),night);
 vec3 wash=mix(outc,paper,mistOut*(1.-obj.a));
 float tone=dot(rgb,vec3(.23,.6,.17));
 vec3 relief=mix(vec3(.46,.148,.086),vec3(1.,.932,.762),smoothstep(.18,.69,tone));
 vec3 ink=mix(rgb,relief,smoothstep(.55,.985,flight));
 float cover=1.-unveil;
 float alpha=mix(cover,1.-imprint,obj.a);
 vec3 paint=mix(wash,ink,smoothstep(.5,.9,flight)*obj.a);
 // 离屏画布交给合成器时必须预乘透明度，否则淡出后仍会把纸色叠加到工作台。
 gl_FragColor=vec4(clamp(paint,0.,1.)*alpha,alpha);
}
