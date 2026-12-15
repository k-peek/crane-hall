// Typed views borrow Wasm storage until the next simulation update.
export async function simulation(code, rig) {
  let api;
  const env = {
    sin: Math.sin, cos: Math.cos, exp: Math.exp, pow: Math.pow,
    tick_now: () => performance.now(),
    rand_bytes: (p,n) => crypto.getRandomValues(new Uint8Array(api.memory.buffer,p,n)),
    write: (_,p,n) => console.error(new TextDecoder().decode(new Uint8Array(api.memory.buffer,p,n)))
  };
  api = (await WebAssembly.instantiate(code,{odin_env:env})).instance.exports;
  api._start();
  const rigPtr = api.rig_buffer(rig.byteLength);
  if (!rigPtr) throw Error('Invalid motion data');
  new Uint8Array(api.memory.buffer,rigPtr,rig.byteLength).set(new Uint8Array(rig));
  const capacity = api.setup(rig.byteLength);
  if (!capacity) throw Error('The animation and scene versions differ');
  function update(view,cue,crew,flags,time,dt,aspect,zoom) {
    const p = api.frame(view,cue,crew,flags,time,dt,aspect,zoom);
    const mem = api.memory.buffer;
    const s = new Uint32Array(mem,p,16);
    const f = (ptr,n) => new Float32Array(mem,ptr,n);
    return {
      count:s[1], instances:f(s[0],16*s[1]), ids:new Uint32Array(mem,s[0],16*s[1]),
      lights:f(s[2],12*s[3]), camera:f(s[4],16), sun:f(s[5],3), bones:f(s[6],s[7]*16),
      poses:s[8] ? new Uint8Array(mem,s[8],s[1]) : null, lead:s[9], mirror:s[10],
      partition:s[11], fragments:s[12], deliveries:s[13], take:s[14], flying:!!s[15],
      view,time,night:flags&1,wet:!(flags&64)
    };
  }
  return {
    update, capacity, wall:api.wall, move:api.move, home:api.reset_camera, reset:api.restart,
    audio() {
      const ptr = api.mix();
      return new Float32Array(api.memory.buffer,ptr,8192);
    }
  };
}
