varying vec2 vUv;
uniform float sec,aspect,dawn;
uniform sampler2D noiseMap,heights,shore;
float fb(vec2 a){return texture2D(noiseMap,a*.23).g;}
float sq(float x){return x*x;}
void main(){
 vec2 uv=vec2(vUv.x,1.-vUv.y);
 float y=uv.y;
 vec2 p=vec2((uv.x-.5)*aspect,y);
 float x=p.x, phase=smoothstep(0.,10.,sec);
 float mist=smoothstep(3.3,10.,sec);
 float fire=smoothstep(5.1,12.,sec)*(1.-.58*smoothstep(13.,18.,sec));
 vec3 zen=mix(vec3(.016,.043,.102),vec3(.165,.377,.498),phase);
 zen=mix(zen,vec3(.53,.704,.74),dawn);
 vec3 belt=mix(vec3(.095,.24,.337),vec3(.85,.66,.51),mist);
 belt=mix(belt,vec3(1.,.912,.724),dawn);
 vec3 pale=mix(vec3(.32,.50,.585),vec3(1.,.87,.622),mist);
 vec3 sky=mix(zen,belt,pow(clamp(y*1.89,0.,1.),1.1));
 sky=mix(sky,pale,.63*smoothstep(.36,.565,y));
 // Lift a cool moon over the city, let dawn break over a different valley.
 vec2 m=vec2(-.285*aspect+.011*sec,.22+.01*sec);
 float moon=length(p-m),night=1.-smoothstep(1.,7.,sec);
 float lunar=1.-smoothstep(.023,.0239,moon);
 sky+=night*vec3(.48,.61,.67)*(.34*exp(-moon*7.)+.41*exp(-moon*34.)+1.13*lunar);
 sky+=night*vec3(.17,.28,.33)*exp(-sq((moon-.048)*46.))*.23;
 vec2 s=vec2(.23*aspect+.05-.009*sec,.627-.398*smoothstep(4.9,16.,sec));
 s.x+=.186*sin(3.14159*smoothstep(7.,16.,sec));
 if(aspect<1.1)s.x=mix(s.x,aspect*.225,smoothstep(9.,14.,sec));
 float sun=length(p-s);
 float halo=exp(-length((p-s)*vec2(.88,1.26))*3.7);
 sky+=vec3(.73,.358,.138)*halo*fire;
 // Star field, variable size, gentle scintillation.
 vec2 q=p*65.;
 vec2 tile=floor(q);
 vec3 star=texture2D(noiseMap,(tile+.5)/256.).rba;
 float dist=length(fract(q)-star.yz);
 sky+=night*vec3(.77,.91,1.)*pow(star.x,12.)*(1.-smoothstep(.01,.102,dist))*(.7+.22*cos(2.4*sec+tile.x))*(1.-smoothstep(.13,.49,y));
 // Stretched swirls and a tilted, broken cloud ceiling.
 vec2 v=vec2(x*.54+sec*.003,y*1.87+x*.095);
 float low=fb(v*1.12+vec2(.37,1.));
 vec2 clouds=v*(.72+.72*y)+.22*low;
 float wisps=fb(clouds*1.21)+.23*fb(clouds*vec2(2.1,6.7)-.0018*sec);
 float sh=smoothstep(.49,.823,wisps);
 float rim=smoothstep(.537,.65,wisps)*(1.-smoothstep(.65,.735,wisps));
 vec3 cloud=mix(zen*.72,belt*.89,smoothstep(.06,.55,y))+halo*vec3(.46,.23,.15)*fire;
 sky=mix(sky,cloud,.58*sh);
 sky+=rim*(.016+.19*fire*halo)*vec3(1.,.82,.67);
 float disc=1.-smoothstep(.030,.0315,sun);
 sky+=vec3(1.,.842,.48)*smoothstep(5.9,9.,sec)*(disc*(1.-.57*sh)+.68*exp(-sun*19.)+.16*exp(-sun*6.));
 sky=min(sky,vec3(1.,.996,.95));
 float ray=fb(vec2(atan(p.x-s.x,max(y-s.y,.001))*.56+.004*sec,.69));
 sky+=smoothstep(s.y,s.y+.18,y)*halo*fire*ray*.105;
 vec3 colour=sky;float blocked=0.;
 // Six ridges, progressively coarser foothills and moving valley fog.
 for(int i=0;i<6;i++){
   float k=float(i)/5.;
   float u=.455+x*.21+sec*(.0012+.0028*k)+.017*sin(sec*.49+k);
   vec4 field=texture2D(heights,vec2(u,(float(i)+.5)/6.));
   float flank=smoothstep(.06,.98,abs(uv.x-.51)*2.);
   float hill=(.09+.111*(1.-k)+(.084+.19*k)*flank)*(.29+field.r*1.06);
   hill+=.027*flank*sin(21.*u+6.1*k);
   hill*=.4+.6*mist;
   float top=.571-hill+.062*k;
   float depth=y-top;
   float coverage=smoothstep(-.0016,.0004,depth);
   blocked=max(blocked,coverage);
   vec3 peak=mix(vec3(.016,.079,.121),vec3(.075,.207,.239),phase);
   peak=mix(peak,vec3(.14,.282,.27),dawn*.78);
   // 山脊以下由斜向皴纹接管明暗，避免把高度图纵向拉成条纹。
   float grit=fb(vec2(u*15.-y*.88,y*1.77));
   float fold=fb(vec2(u*86.+y*4.*sign(x)+.52*grit,y*8.));
   peak+=.18*(grit-.44)+.14*(fold-.5)+.043*(field.g-.5)*exp(-max(0.,depth)*56.);
   float veil=clamp(.74-.76*k+.41*halo*fire,0.,.98);
   vec3 haze=mix(pale,belt,.47)+.19*vec3(1.,.72,.26)*halo*fire;
   float bank=fb(vec2(x*.77+sec*.004+k,y*7.+2.*k));
   float hazeLine=.406+.124*k-.124*bank+.021*grit;
   vec3 rock=mix(peak,haze,veil);
   float fog=.89*smoothstep(.213+.12*k,.578,y+.22*bank+.075*grit-.135);
   rock=mix(rock,haze,fog*(.6+.4*mist));
   colour=mix(colour,rock,coverage);
   float ribbon=exp(-sq((y-hazeLine)*47.))*.55*bank;
   colour=mix(colour,haze,ribbon*(.61+.39*mist));
 }
 float city=1.-smoothstep(3.24,6.68,sec);
 if(city>.0){
   vec4 blocks=texture2D(shore,vec2(.45+x*.249+sec*.012,clamp((.57-y)/.37,.001,.999)));
   colour=mix(colour,blocks.rgb,blocks.a*.91*city*smoothstep(.17,.26,y));
   colour+=vec3(.147,.085,.038)*city*exp(-sq((y-.558)*84.))*
           smoothstep(.26,.76,fb(vec2(x*6.+sec*.29,.6)));
 }
 float fringe=fb(vec2(x*.85+.01*sec,y*11.));
 colour=mix(colour,pale,(.28*fringe+.075)*smoothstep(.49,.581,y));
 // 逆光透过山口，光束只落在有雾的远景。
 colour+=mist*fire*halo*vec3(.15,.103,.044)*smoothstep(.39,.69,ray)
         *smoothstep(s.y,s.y+.21,y)*smoothstep(.37,.64,fringe);
 colour+=vec3(1.,.637,.32)*fire*halo*halo*.18;
 float clearway=smoothstep(9.9,13.2,sec);
 colour=mix(colour,vec3(1.,.762,.465),.58*exp(-sun*6.)*clearway);
 colour=mix(colour,vec3(1.,1.,.89),disc*clearway*(1.-blocked));
 // Swifts moving through the morning air in the valley.
 if(sec>5.75&&sec<13.7){
   float shot=smoothstep(5.75,6.83,sec)*(1.-smoothstep(12.3,13.7,sec));
   for(int k=0;k<6;k++){
     float id=float(k);
     vec2 b=vec2(.278-.086*(sec-6.)+.038*id,.258+.036*cos(1.47*id)-.026*sin(sec*.66+id*.51));
     vec2 d=(p-vec2(b.x*aspect,b.y))/(.007+.004*sin(4.*id+2.4));
     float f=abs(d.x);
     float flap=.33+.37*sin(6.*sec+id*3.);
     float wing=(1.-smoothstep(.82,1.,f))*(1.-smoothstep(.05,.23,abs(d.y+f*flap+.17*sin(f*3.14)-.24*d.x)));
     colour=mix(colour,vec3(.065,.114,.134),shot*wing*.81);
   }
 }
 colour=mix(colour,vec3(.966,.897,.749),smoothstep(15.87,17.41,sec)*.83*(aspect<1.1?.38:1.-smoothstep(.28,.603,uv.x)));
 gl_FragColor=vec4(colour,1.);
}
