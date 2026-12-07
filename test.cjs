// Node 18+: run with node --test test.cjs. Obsidian API mocked, no network.
const {test}=require('node:test'); const assert=require('node:assert/strict'); const fs=require('node:fs'); const vm=require('node:vm'); const path=require('node:path');
function setup(){
 const events={}, notices=[], calls=[], timers=new Map(); let id=0, response, hook; const files=new Map();
 class TFile {constructor(path){this.path=path; this.basename=path; this.extension='md';}}
 class Plugin {registerEvent(){} addCommand(c){this.cmd=c.callback;}}
 const obs={Plugin,TFile,Notice:class {constructor(msg){notices.push(msg)}},requestUrl:async args=>{calls.push(args); if(hook) await hook(); if(response instanceof Error) throw response; return response;}};
 const app={workspace:{onLayoutReady:f=>{events.ready=f},getActiveFile:()=>app.current},vault:{on:(k,f)=>{events[k]=f},getAbstractFileByPath:p=>files.get(p)},metadataCache:{on:(k,f)=>{events[k]=f},getFileCache:f=>({frontmatter:f.fm})},fileManager:{processFrontMatter:async(f,cb)=>cb(f.fm)}};
 const ctx={module:{exports:{}},require:()=>obs,console:{warn(){}},setTimeout:(cb,ms)=>{timers.set(++id,{cb,ms});return id},clearTimeout:i=>timers.delete(i)};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'main.js'),'utf8'),ctx);const plugin=new ctx.module.exports();plugin.app=app;plugin.onload();events.ready();
 const fm=()=>({'zotero-key':'ABCD1234',DOI:'10.1234/test',last_author:'José Smith'});
 const work=()=>({doi:'https://doi.org/10.1234/test',authorships:[{raw_author_name:'Other',institutions:[{display_name:'Wrong'}]},{raw_author_name:'Smith, Jose',institutions:[{display_name:'National University of Singapore',country_code:'SG'},{display_name:'Stanford University',country_code:'US'},{display_name:'Stanford University',country_code:'US'}]}]});
 response={status:200,json:work()};
 const file=(metadata=fm())=>{const f=new TFile(`note${files.size}.md`);f.fm=metadata;files.set(f.path,f);app.current=f;return f};
 const fire=ms=>{for(const [i,t] of [...timers])if(t.ms===ms){timers.delete(i);t.cb()}};
 return {plugin,app,events,notices,calls,timers,files,fm,work,file,fire,setResponse:r=>response=r,setHook:h=>hook=h,finish:()=>plugin.queue};
}
const output='affiliation'; const plain=v=>JSON.parse(JSON.stringify(v));
test('create waits for metadata, writes deduplicated affiliations once',async()=>{const x=setup(),f=x.file({});x.events.create(f);assert.equal(x.calls.length,0);f.fm=x.fm();x.events.changed(f);x.events.changed(f);x.fire(600);await x.finish();assert.deepEqual(plain(f.fm[output]),['National University of Singapore, Singapore','Stanford University, United States']);x.events.changed(f);x.fire(60000);await x.finish();assert.equal(x.calls.length,1);assert.equal(x.timers.size,0);});
test('ordinary notes and existing notes are not automatically queried',async()=>{const x=setup();x.events.create(x.file({DOI:'10.1234/test'}));x.events.changed(x.file());x.fire(60000);await x.finish();assert.equal(x.calls.length,0)});
test('manual command fills an existing note with lowercase DOI',async()=>{const x=setup(),f=x.file();f.fm.doi=f.fm.DOI;delete f.fm.DOI;x.plugin.cmd();await x.finish();assert.equal(x.calls.length,1);assert.ok(f.fm[output]);});
test('pre-existing manual value is preserved',async()=>{const x=setup(),f=x.file({...x.fm(),[output]:['Manual']});x.events.create(f);x.plugin.cmd();await x.finish();assert.equal(x.calls.length,0);assert.deepEqual(f.fm[output],['Manual']);});
test('manual value added during lookup is preserved',async()=>{const x=setup(),f=x.file();x.setHook(()=>{f.fm[output]=['Manual']});x.plugin.cmd();await x.finish();assert.deepEqual(f.fm[output],['Manual']);});
test('DOI changed during lookup is rejected visibly',async()=>{const x=setup(),f=x.file();x.setHook(()=>{f.fm.DOI='10.1234/changed'});x.plugin.cmd();await x.finish();assert.equal(f.fm[output],undefined);assert.match(x.notices.at(-1),/metadata changed/);});
for(const [label,mutate,pattern] of [['DOI mismatch',w=>w.doi='10.9999/other',/DOI mismatch/],['author mismatch',w=>w.authorships.pop(),/author mismatch/],['no affiliation',w=>w.authorships.at(-1).institutions=[],/no indexed affiliation/],['truncated',w=>w.is_authors_truncated=true,/truncated/]])test(label,async()=>{const x=setup(),f=x.file(),w=x.work();mutate(w);x.setResponse({status:200,json:w});x.plugin.cmd();await x.finish();assert.equal(f.fm[output],undefined);assert.match(x.notices.at(-1),pattern);});
test('network failure is visible, manual retry works',async()=>{const x=setup(),f=x.file();x.setResponse({status:429});x.plugin.cmd();await x.finish();assert.match(x.notices.at(-1),/429/);assert.equal(f.fm[output],undefined);x.setResponse({status:200,json:x.work()});x.plugin.cmd();await x.finish();assert.ok(f.fm[output]);});
test('missing DOI is reported after finite wait',async()=>{const x=setup(),f=x.file();delete f.fm.DOI;x.events.create(f);x.fire(60000);assert.match(x.notices.at(-1),/missing DOI/);assert.equal(x.calls.length,0);});
test('unloading stops pending writes and clears timers',async()=>{const x=setup(),f=x.file();x.events.create(f);x.plugin.onunload();x.fire(600);x.fire(60000);await x.finish();assert.equal(x.calls.length,0);assert.equal(x.timers.size,0);});
test('deletion during lookup prevents writing',async()=>{const x=setup(),f=x.file();x.setHook(()=>{x.files.delete(f.path)});x.plugin.cmd();await x.finish();assert.equal(f.fm[output],undefined);});
test('country missing: retain institution, no guess',async()=>{const x=setup(),f=x.file(),w=x.work();delete w.authorships.at(-1).institutions[0].country_code;x.setResponse({status:200,json:w});x.plugin.cmd();await x.finish();assert.equal(f.fm[output][0],'National University of Singapore');});

test('works with any importer: no zotero-key needed',async()=>{const x=setup(),f=x.file({DOI:'10.1234/test',last_author:'José Smith'});x.events.create(f);x.fire(600);await x.finish();assert.equal(x.calls.length,1);assert.ok(f.fm[output]);});
test('legacy affiliation is preserved; no duplicate property or lookup',async()=>{const x=setup(),f=x.file({...x.fm(),last_author_affiliation:['Manual legacy'],[output]:[]});x.events.create(f);x.plugin.cmd();await x.finish();assert.equal(x.calls.length,0);assert.deepEqual(f.fm.last_author_affiliation,['Manual legacy']);assert.deepEqual(f.fm[output],[]);});
test('preallocated empty affiliation fills in its existing position',async()=>{const x=setup(),f=x.file({DOI:'10.1234/test',last_author:'José Smith',affiliation:[],tags:[]});const before=Object.keys(f.fm);x.events.create(f);x.fire(600);await x.finish();assert.deepEqual(Object.keys(f.fm),before);assert.equal(f.fm[output].length,2);});
test('manual command reports missing inputs without a Zotero key',async()=>{const x=setup(),f=x.file({title:'A note'});x.plugin.cmd();await x.finish();assert.match(x.notices.at(-1),/missing DOI or last_author/);assert.equal(x.calls.length,0);});
test('legacy value entered while looking up is preserved',async()=>{const x=setup(),f=x.file();x.setHook(()=>{f.fm.last_author_affiliation=['Legacy']});x.plugin.cmd();await x.finish();assert.deepEqual(f.fm.last_author_affiliation,['Legacy']);assert.equal(f.fm[output],undefined);});
