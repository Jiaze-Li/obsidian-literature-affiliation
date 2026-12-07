const { Plugin, TFile, Notice, requestUrl } = require('obsidian');
const FIELD = 'affiliation';
const LEGACY_FIELD = 'last_author_affiliation';
const LABEL = 'Literature Affiliation';
const blank = v => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0);
const nameKey = v => typeof v === 'string' ? v.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/).sort().join(' ') : '';
function doiKey(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i,'');
  return /^10\.\d{4,9}\/\S+$/i.test(s) ? s.toLowerCase() : '';
}
function info(fm) {
  if (!fm || typeof fm !== 'object') return null;
  return {
    candidate: Object.prototype.hasOwnProperty.call(fm, 'last_author'),
    doi: doiKey(fm.DOI) || doiKey(fm.doi),
    author: nameKey(fm.last_author),
    filled: !blank(fm[FIELD]) || !blank(fm[LEGACY_FIELD]),
  };
}
function affiliations(work, expected) {
  if (doiKey(work?.doi) !== expected.doi) throw Error('DOI mismatch');
  if (work.is_authors_truncated || work.authorships?.length >= 5000) throw Error('author list may be truncated');
  const a = Array.isArray(work.authorships) ? work.authorships.at(-1) : null;
  if (!a || ![a.raw_author_name, a.author?.display_name].some(n => nameKey(n) === expected.author)) throw Error('last author mismatch');
  const region = new Intl.DisplayNames(['en'], {type:'region', fallback:'none'});
  return [...new Set((a.institutions ?? []).filter(i => typeof i.display_name === 'string' && i.display_name.trim()).map(i => {
    let country;
    if (typeof i.country_code === 'string' && /^[A-Z]{2}$/i.test(i.country_code)) country = region.of(i.country_code.toUpperCase());
    const institution = i.display_name.trim();
    return country ? `${institution}, ${country}` : institution;
  }))];
}
module.exports = class LiteratureAffiliation extends Plugin {
  onload() {
    this.active = true; this.pending = new Map(); this.settle = new Map(); this.inflight = new Set(); this.queue = Promise.resolve();
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.registerEvent(this.app.vault.on('create', file => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        const timer = setTimeout(() => {
          this.clearPending(file);
          const m = info(this.app.metadataCache.getFileCache(file)?.frontmatter);
          if (m?.candidate && !m.filled) {
            if (m.doi && m.author) this.enqueue(file);
            else this.report(file,'missing DOI or last_author');
          }
        }, 60000);
        this.pending.set(file,timer);
        this.check(file);
      }));
      this.registerEvent(this.app.metadataCache.on('changed', file => this.check(file)));
      this.registerEvent(this.app.vault.on('delete', file => this.clearPending(file)));
    });
    this.addCommand({id:'fill-active-note',name:'Fill affiliation for current literature note',callback:() => {
      const file = this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== 'md') return;
      this.clearPending(file); this.enqueue(file);
    }});
  }
  clearPending(file) {
    if (this.pending.has(file)) { clearTimeout(this.pending.get(file)); this.pending.delete(file); }
    if (this.settle.has(file)) { clearTimeout(this.settle.get(file)); this.settle.delete(file); }
  }
  check(file) {
    if (!this.pending.has(file)) return;
    const m = info(this.app.metadataCache.getFileCache(file)?.frontmatter);
    if (this.settle.has(file)) { clearTimeout(this.settle.get(file)); this.settle.delete(file); }
    if (!m?.candidate) return;
    if (m.filled) return this.clearPending(file);
    if (m.doi && m.author) {
      // A note importer may create the file before finishing its metadata write.
      this.settle.set(file, setTimeout(() => {
        this.settle.delete(file);
        const latest = info(this.app.metadataCache.getFileCache(file)?.frontmatter);
        if (!this.active || !latest?.candidate || !latest.doi || !latest.author || latest.filled) return;
        this.clearPending(file); this.enqueue(file);
      }, 600));
    }
  }
  report(file, msg) { if(this.active) { console.warn(`[${LABEL}]`,file.path,msg); new Notice(`${LABEL}: ${file.basename} — ${msg}`,7000); } }
  enqueue(file) {
    if (!this.active || this.inflight.has(file)) return;
    this.inflight.add(file);
    this.queue = this.queue.then(() => this.fill(file)).catch(e => this.report(file,e.message ?? String(e))).finally(() => this.inflight.delete(file));
  }
  async fill(file) {
    if (!this.active || this.app.vault.getAbstractFileByPath(file.path) !== file) return;
    const m = info(this.app.metadataCache.getFileCache(file)?.frontmatter);
    if (!m) throw Error('missing DOI or last_author');
    if (m.filled) return;
    if (!m.doi || !m.author) throw Error('missing DOI or last_author');
    const url = `https://api.openalex.org/works/https://doi.org/${m.doi.split('/').map(encodeURIComponent).join('/')}?select=doi,authorships`;
    let timer;
    let r;
    try {
      r = await Promise.race([requestUrl({url,throw:false}), new Promise((_,reject) => {timer=setTimeout(() => reject(Error('network timeout')),12000);})]);
    } finally { clearTimeout(timer); }
    if (!this.active) return;
    if (r.status !== 200) throw Error(`OpenAlex HTTP ${r.status}`);
    const values = affiliations(r.json,m);
    if (!values.length) throw Error('no indexed affiliation');
    if (this.app.vault.getAbstractFileByPath(file.path) !== file) return;
    let changed = false, conflict = false, alreadyFilled = false;
    await this.app.fileManager.processFrontMatter(file, fm => {
      const current = info(fm);
      if (!this.active) return;
      if (!current || current.doi !== m.doi || current.author !== m.author) { conflict = true; return; }
      if (current.filled) { alreadyFilled = true; return; }
      fm[FIELD] = values; changed = true;
    });
    if (conflict) throw Error('note metadata changed during lookup; retry manually');
    if (alreadyFilled) return;
    if (changed && this.active) new Notice(`${LABEL}: ${file.basename} — filled`,3000);
  }
  onunload() { this.active=false; for(const file of this.pending.keys()) this.clearPending(file); }
};
