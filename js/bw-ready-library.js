/* Original Bedwright geometry, built on the device; no third-party model downloads. */
(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./bw-mesh.js') : root.BWMesh;
  const entries = [];
  const ring = (shape, w, d, inset = 0) => {
    if (shape === 'round') return M.circle(w/2, d/2, w/2-inset, 64);
    if (shape === 'hex') return M.hexagon(w/2, w/2, w/2-inset);
    return M.roundedRect(inset, inset, w-2*inset, d-2*inset, 5-inset/2, 5);
  };
  // A closed bottom, outer wall, lip, inward-facing cavity wall and cavity floor.
  // All surfaces meet at exactly the same ring vertices.
  function vessel(w, d, h, shape) {
    const mesh = new M.Mesh();
    const outer = ring(shape,w,d), inner = ring(shape,w,d,2.4);
    const flat = (contour, z, reverse) => M.triangulate(contour, []).forEach(f => {
      const a=f.map(p=>[p[0],p[1],z]); mesh.tri(a[0],a[reverse?2:1],a[reverse?1:2]);
    });
    flat(outer,0,true);
    M.loftRings(mesh,outer,outer,0,h);
    M.triangulate(outer,[inner]).forEach(f=>mesh.tri(...f.map(p=>[p[0],p[1],h])));
    M.loftRings(mesh,inner.slice().reverse(),inner.slice().reverse(),2.4,h);
    flat(inner,2.4,false);
    return mesh;
  }
  function flatModel(shape,w,d,h,holes) {
    const mesh=new M.Mesh();
    M.extrude(mesh,ring(shape,w,d),holes||[],0,h);
    return mesh;
  }
  function thumbnail(shape,w,d,h,hollow,holes) {
    const contour=ring(shape,w,d); const all=[contour];
    if(hollow) all.push(ring(shape,w,d,2.4));
    (holes||[]).forEach(x=>all.push(x));
    const scale=Math.min(70/w,44/d);
    const path=pts=>'M'+pts.map(([x,y])=>(50+(x-w/2)*scale).toFixed(2)+' '+(31+(y-d/2)*scale).toFixed(2)).join('L')+'Z';
    const top=all.map(path).join('');
    return ['<path d="'+path(contour)+'" transform="translate(0 6)" fill="#806a43" stroke="#573f24" stroke-width="1"/>',
      '<path d="'+top+'" fill-rule="evenodd" fill="#e1c28b" stroke="#916d35" stroke-width="1"/>'];
  }
  function add(id,name,category,shape,w,d,h,hollow,holes,desc) {
    const mesh=()=>hollow?vessel(w,d,h,shape):flatModel(shape,w,d,h,holes);
    const bounds=M.meshBounds(mesh());
    const dims=[bounds.w,bounds.d,bounds.h];
    const label=dims.map(x=>Number(x.toFixed(2))).join(' × ');
    entries.push({id,name,category:{Organize:'Desk & tech',Desk:'Desk & tech',Gifts:'Gifts & holidays'}[category]||category,
      family:id.replace(/-\d+$/,''),familyName:name.replace(/ \d+ mm$/,''),variant:w+' mm',desc:desc+' · '+label+' mm. Designed for flat-bed FDM printing; inspect the preview and material settings.',
      dims,thumb:thumbnail(shape,w,d,h,hollow,holes),
      build:()=>M.encodeStl(mesh(),name),mesh});
  }
  for(const s of [40,60,80]) {
    add('bw-round-coaster-'+s,'Round coaster '+s+' mm','Home','round',s,s,3,false,null,'Plain decorative coaster or craft blank');
    add('bw-hex-coaster-'+s,'Hexagon coaster '+s+' mm','Home','hex',s,s,3,false,null,'Geometric decorative tile or craft blank');
  }
  for(const [w,d] of [[60,40],[90,60],[120,80]]) {
    add('bw-desk-tray-'+w,'Desk catch-all tray '+w+' mm','Organize','rectangle',w,d,12,true,null,'Shallow tray for keys, clips and desk accessories');
    add('bw-drawer-bin-'+w,'Drawer organizer '+w+' mm','Organize','rectangle',w,d,25,true,null,'Open storage bin for small household items');
  }
  for(const [s,h] of [[40,55],[55,75],[70,90]]) {
    add('bw-pen-cup-'+s,'Pen cup '+s+' mm','Desk','round',s,s,h,true,null,'Open cylindrical desk organizer');
    add('bw-hex-cup-'+s,'Hex desk cup '+s+' mm','Desk','hex',s,s,h,true,null,'Faceted holder for pencils and brushes');
  }
  for(const s of [45,65,85]) {
    add('bw-ring-dish-'+s,'Round trinket dish '+s+' mm','Gifts','round',s,s,9,true,null,'Small jewelry and trinket dish');
    add('bw-hex-dish-'+s,'Hex trinket dish '+s+' mm','Gifts','hex',s,s,9,true,null,'Faceted storage dish for small keepsakes');
  }
  for(const w of [45,65,85]) {
    const d=22, holes=[M.circle(8,d/2,2.8,32),M.circle(w-8,d/2,2.8,32)];
    add('bw-label-'+w,'Two-hole label blank '+w+' mm','Workshop','rectangle',w,d,3,false,holes,'Reusable label blank for bins and craft projects');
  }
  for(const w of [30,45,60]) {
    const d=28, holes=[M.circle(w/2,d/2,4,32)];
    add('bw-hanging-tag-'+w,'Hanging tag '+w+' mm','Gifts','rectangle',w,d,3,false,holes,'Personalize with an engravable marking or label');
  }
  // Use the already configured host, never request print/start or select a job.
  async function uploadPrepared(config, gcode, filename, fetcher=fetch) {
    if (!config || !['octoprint','moonraker'].includes(config.type)) throw Error('Choose a supported printer host.');
    if (typeof gcode !== 'string' || !gcode.trim() || !/^[a-z0-9_-]+\.gcode$/i.test(filename)) throw Error('Prepare a new model first.');
    let addr=String(config.url||'').trim();
    if(!/^https?:\/\//i.test(addr)) addr='http://'+addr;
    const url=new URL(addr);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash) throw Error('Use the printer host address only.');
    const base=url.href.replace(/\/+$/,'');
    const fd=new FormData();fd.append('file',new Blob([gcode],{type:'text/plain'}),filename);
    fd.append('print','false');
    const moon=config.type==='moonraker';
    if(moon) fd.append('root','gcodes'); else fd.append('select','false');
    const r=await fetcher(base+(moon?'/server/files/upload':'/api/files/local'),{
      method:'POST',body:fd,headers:config.key?{'X-Api-Key':config.key}:{},redirect:'error',credentials:'omit',signal:AbortSignal.timeout(20000)
    });
    if(!r.ok) throw Error('Host rejected the upload ('+r.status+').');
    const json=await r.json(); const response=json.result||json;
    if(moon && (!response.item || response.item.path!==filename || response.print_started || response.print_queued)) throw Error('Host did not confirm an upload-only result. Check the printer dashboard.');
    if(!moon && response.files?.local?.name!==filename) throw Error('Host did not confirm the uploaded file. Check the printer dashboard.');
    return true;
  }
  const api={entries,uploadPrepared};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  root.BWReadyLibrary=api;
})(typeof globalThis!=='undefined'?globalThis:this);
