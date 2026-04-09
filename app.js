(function(){
  const STORAGE_KEY = 'bible_app_state_v1';
  const OTTO_API_BASE = window.OTTO_API_BASE || '/api';
  const state = {
    bookOrder: window.BIBLE_BOOK_ORDER,
    translations: { KJV: window.KJV_BIBLE },
    currentTranslation: 'KJV',
    currentBook: 'John',
    currentChapter: 1,
    currentVerseRef: null,
    searchIndex: null,
    notes: {},
    highlights: {},
    savedVerses: [],
    voices: [],
    speechUnlocked: false,
    ottoLiveCache: {},
    ottoApiHealthy: null,
    ottoPendingRef: null,
  };

  const els = {};
  const $ = (id) => document.getElementById(id);

  document.addEventListener('DOMContentLoaded', init);

  async function init(){
    bindEls();
    loadState();
    populateBookSelect();
    bindEvents();
    refreshChapterSelect();
    syncSelectors();
    renderChapter();
    renderSaved();
    renderNotesTab();
    renderOtto();
    primeVoices();
    registerSW();
    await checkOttoBackend();
  }

  function bindEls(){
    [
      'bookSelect','chapterSelect','translationSelect','chapterTitle','verseList','searchInput','searchBtn','searchStatus','searchResults',
      'savedVerses','savedHighlights','allNotes','versePanel','panelRef','panelVerse','variantCard','liveVariantCard','crossRefs',
      'noteInput','saveVerseBtn','saveNoteBtn','deleteNoteBtn','speakVerseBtn','ottoLiveVerseBtn','closePanelBtn','prevChapterBtn',
      'nextChapterBtn','speakChapterBtn','stopSpeechBtn','ottoVariantCount','ottoBookCount','ottoCurrentCount','ottoFindings',
      'ottoStatus','ottoRefreshBtn','ottoChapterLive','exportBtn','importInput','clearSpeechBtn'
    ].forEach(id => els[id] = $(id));
    els.tabs = Array.from(document.querySelectorAll('.tab'));
    els.pages = Array.from(document.querySelectorAll('.page'));
    els.highlightBtns = Array.from(document.querySelectorAll('.highlight-btn'));
  }

  function bindEvents(){
    els.bookSelect.addEventListener('change', () => { state.currentBook = els.bookSelect.value; state.currentChapter = 1; refreshChapterSelect(); renderChapter(); });
    els.chapterSelect.addEventListener('change', () => { state.currentChapter = Number(els.chapterSelect.value); renderChapter(); });
    els.translationSelect.addEventListener('change', () => { state.currentTranslation = els.translationSelect.value; renderChapter(); saveState(); });
    els.prevChapterBtn.addEventListener('click', prevChapter);
    els.nextChapterBtn.addEventListener('click', nextChapter);
    els.speakChapterBtn.addEventListener('click', () => speakChapter());
    els.stopSpeechBtn.addEventListener('click', stopSpeech);
    els.searchBtn.addEventListener('click', doSearch);
    els.searchInput.addEventListener('keydown', (e) => { if(e.key === 'Enter') doSearch(); });
    els.closePanelBtn.addEventListener('click', closePanel);
    els.versePanel.addEventListener('click', (e) => { if(e.target === els.versePanel) closePanel(); });
    els.saveVerseBtn.addEventListener('click', toggleSaveCurrentVerse);
    els.saveNoteBtn.addEventListener('click', saveCurrentNote);
    els.deleteNoteBtn.addEventListener('click', deleteCurrentNote);
    els.speakVerseBtn.addEventListener('click', speakCurrentVerse);
    els.ottoLiveVerseBtn.addEventListener('click', () => { if(state.currentVerseRef) fetchAndRenderLiveVariant(state.currentVerseRef, true); });
    els.ottoRefreshBtn.addEventListener('click', async () => { await checkOttoBackend(true); renderOtto(); });
    els.exportBtn.addEventListener('click', exportData);
    els.importInput.addEventListener('change', importData);
    els.clearSpeechBtn.addEventListener('click', () => { stopSpeech(); state.voices = []; primeVoices(true); });
    els.highlightBtns.forEach(btn => btn.addEventListener('click', () => setHighlight(btn.dataset.color)));
    els.tabs.forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
    bindSwipe();
  }

  function populateBookSelect(){
    els.bookSelect.innerHTML = state.bookOrder.map(book => `<option value="${escapeHtml(book)}">${escapeHtml(book)}</option>`).join('');
  }

  function refreshChapterSelect(){
    const chapters = Object.keys(state.translations[state.currentTranslation][state.currentBook] || {}).map(Number).sort((a,b)=>a-b);
    els.chapterSelect.innerHTML = chapters.map(ch => `<option value="${ch}">${ch}</option>`).join('');
    if(!chapters.includes(state.currentChapter)) state.currentChapter = chapters[0] || 1;
    syncSelectors();
  }

  function syncSelectors(){
    els.bookSelect.value = state.currentBook;
    els.chapterSelect.value = String(state.currentChapter);
    els.translationSelect.value = state.currentTranslation;
  }

  function getChapterData(book=state.currentBook, chapter=state.currentChapter){
    return state.translations[state.currentTranslation][book]?.[chapter] || state.translations[state.currentTranslation][book]?.[String(chapter)] || {};
  }

  function makeRef(book, chapter, verse){ return `${book} ${chapter}:${verse}`; }

  function renderChapter(){
    syncSelectors();
    const chapter = getChapterData();
    els.chapterTitle.textContent = `${state.currentBook} ${state.currentChapter}`;
    const entries = Object.keys(chapter).map(Number).sort((a,b)=>a-b);
    els.verseList.innerHTML = entries.map(num => renderVerseHtml(num, chapter[num])).join('');
    els.verseList.querySelectorAll('.verse').forEach(node => node.addEventListener('click', () => openVersePanel(Number(node.dataset.verse))));
    saveState();
    renderOtto();
  }

  function renderVerseHtml(num, text){
    const ref = makeRef(state.currentBook, state.currentChapter, num);
    const variant = window.LOCAL_VARIANTS[ref];
    const hl = state.highlights[ref];
    const classes = ['verse'];
    if(variant) classes.push(`variant-${variant.severity}`);
    if(hl) classes.push(`hl-${hl}`);
    const badge = variant ? `<span class="variant-chip ${escapeHtml(variant.severity)}">${escapeHtml(variant.severity)} variant</span>` : '';
    return `<div class="${classes.join(' ')}" data-verse="${num}"><span class="vnum">${num}</span>${escapeHtml(text)}${badge}</div>`;
  }

  function openVersePanel(verseNum){
    const ref = makeRef(state.currentBook, state.currentChapter, verseNum);
    state.currentVerseRef = ref;
    const text = getChapterData()[verseNum] || getChapterData()[String(verseNum)] || '';
    els.panelRef.textContent = ref;
    els.panelVerse.textContent = text;
    renderVariantCard(ref);
    renderCrossRefs(ref);
    renderLiveVariantPlaceholder(ref);
    els.noteInput.value = state.notes[ref] || '';
    els.saveVerseBtn.textContent = state.savedVerses.includes(ref) ? 'Unsave verse' : 'Save verse';
    els.versePanel.classList.add('open');
    els.versePanel.setAttribute('aria-hidden','false');
    fetchAndRenderLiveVariant(ref);
  }

  function closePanel(){
    els.versePanel.classList.remove('open');
    els.versePanel.setAttribute('aria-hidden','true');
  }

  function renderVariantCard(ref){
    const data = window.LOCAL_VARIANTS[ref];
    if(!data){
      els.variantCard.classList.add('hidden');
      els.variantCard.innerHTML = '';
      return;
    }
    const resources = buildVariantResources(ref, data);
    els.variantCard.classList.remove('hidden');
    els.variantCard.innerHTML = `
      <div class="card-title">Local textual variant record</div>
      <div class="severity ${data.severity}">${data.severity.toUpperCase()}</div>
      <p><strong>Variant phrase:</strong> ${escapeHtml(data.phrase || 'See summary below.')}</p>
      <p><strong>Summary:</strong> ${escapeHtml(data.summary)}</p>
      <p><strong>Likely reading:</strong> ${escapeHtml(data.reading)}</p>
      <p><strong>Why it matters:</strong> ${escapeHtml(data.details)}</p>
      <p><strong>Witnesses:</strong> ${escapeHtml((data.witnesses||[]).join(', '))}</p>
      <div class="timeline-block">
        <div class="mini-title">When and why this change appears</div>
        ${resources.timeline.map(item => `<div class="timeline-item"><strong>${escapeHtml(item.label)}:</strong> ${escapeHtml(item.text)}</div>`).join('')}
      </div>
      <div class="link-block">
        <div class="mini-title">Built-in research links</div>
        <div class="resource-links">${resources.links.map(link => `<a class="resource-link" href="${escapeAttr(link.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`).join('')}</div>
      </div>
      <small class="tag">Sources in local dataset: ${escapeHtml((data.sources||[]).join(' · '))}</small>
    `;
  }

  function renderLiveVariantPlaceholder(ref){
    const cached = state.ottoLiveCache[ref];
    els.liveVariantCard.classList.remove('hidden');
    if(cached && cached.ok){
      els.liveVariantCard.innerHTML = renderLiveVariantHtml(cached, ref);
      bindLiveResultActions(els.liveVariantCard);
      return;
    }
    if(cached && cached.error){
      els.liveVariantCard.innerHTML = `
        <div class="card-title">Otto live variant finder</div>
        <p class="subtle">Live search failed: ${escapeHtml(cached.error)}</p>
        <div class="card-actions">
          <button class="pill otto-live-trigger" data-ref="${escapeHtml(ref)}">Try again</button>
        </div>
      `;
      bindLiveResultActions(els.liveVariantCard);
      return;
    }
    els.liveVariantCard.innerHTML = `
      <div class="card-title">Otto live variant finder</div>
      <p class="subtle">Otto can query the backend for live scholarly and web results for ${escapeHtml(ref)}.</p>
      <div class="card-actions">
        <button class="pill otto-live-trigger" data-ref="${escapeHtml(ref)}">Run live search</button>
      </div>
    `;
    bindLiveResultActions(els.liveVariantCard);
  }

  function renderCrossRefs(ref){
    const refs = window.CROSS_REFS[ref] || [];
    els.crossRefs.innerHTML = refs.length ? refs.map(r => `<button class="pill" data-ref="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('') : '<div class="empty">No cross references stored yet for this verse.</div>';
    els.crossRefs.querySelectorAll('.pill').forEach(btn => btn.addEventListener('click', () => jumpToRef(btn.dataset.ref)));
  }

  function jumpToRef(ref){
    const m = ref.match(/^(.*) (\d+):(\d+)$/);
    if(!m) return;
    state.currentBook = m[1];
    state.currentChapter = Number(m[2]);
    refreshChapterSelect();
    renderChapter();
    switchTab('read');
    setTimeout(() => openVersePanel(Number(m[3])), 60);
  }

  function toggleSaveCurrentVerse(){
    if(!state.currentVerseRef) return;
    const i = state.savedVerses.indexOf(state.currentVerseRef);
    if(i >= 0) state.savedVerses.splice(i,1); else state.savedVerses.unshift(state.currentVerseRef);
    saveState();
    renderSaved();
    openVersePanel(Number(state.currentVerseRef.split(':')[1]));
  }

  function setHighlight(color){
    if(!state.currentVerseRef) return;
    if(state.highlights[state.currentVerseRef] === color) delete state.highlights[state.currentVerseRef]; else state.highlights[state.currentVerseRef] = color;
    saveState();
    renderChapter();
    renderSaved();
    const verseNum = Number((state.currentVerseRef.split(':')[1]||'').trim());
    if(verseNum) openVersePanel(verseNum);
  }

  function saveCurrentNote(){
    if(!state.currentVerseRef) return;
    const val = els.noteInput.value.trim();
    if(val) state.notes[state.currentVerseRef] = val; else delete state.notes[state.currentVerseRef];
    saveState();
    renderNotesTab();
  }

  function deleteCurrentNote(){
    if(!state.currentVerseRef) return;
    delete state.notes[state.currentVerseRef];
    els.noteInput.value = '';
    saveState();
    renderNotesTab();
  }

  function renderSaved(){
    els.savedVerses.innerHTML = state.savedVerses.length ? state.savedVerses.map(ref => renderStoredRef(ref)).join('') : '<div class="empty">No saved verses yet.</div>';
    els.savedHighlights.innerHTML = Object.keys(state.highlights).length ? Object.entries(state.highlights).map(([ref,color]) => renderStoredRef(ref, `Highlight: ${color}`)).join('') : '<div class="empty">No highlights yet.</div>';
    bindStoredRefClicks();
  }

  function renderNotesTab(){
    const refs = Object.keys(state.notes);
    els.allNotes.innerHTML = refs.length ? refs.map(ref => `<div class="result-card" data-open-ref="${escapeHtml(ref)}"><h3>${escapeHtml(ref)}</h3><p>${escapeHtml(state.notes[ref])}</p></div>`).join('') : '<div class="empty">No notes yet.</div>';
    bindStoredRefClicks();
  }

  function renderStoredRef(ref, meta=''){
    const text = verseTextByRef(ref);
    return `<div class="result-card" data-open-ref="${escapeHtml(ref)}"><h3>${escapeHtml(ref)}</h3><p>${escapeHtml(text)}</p>${meta?`<div class="meta">${escapeHtml(meta)}</div>`:''}</div>`;
  }

  function bindStoredRefClicks(){
    document.querySelectorAll('[data-open-ref]').forEach(node => {
      node.addEventListener('click', () => jumpToRef(node.dataset.openRef));
    });
  }

  function bindLiveResultActions(scope=document){
    scope.querySelectorAll('.otto-live-trigger').forEach(btn => {
      btn.addEventListener('click', () => fetchAndRenderLiveVariant(btn.dataset.ref, true));
    });
  }

  function verseTextByRef(ref){
    const m = ref.match(/^(.*) (\d+):(\d+)$/);
    if(!m) return '';
    const data = state.translations[state.currentTranslation][m[1]] || state.translations.KJV[m[1]] || {};
    return data[m[2]]?.[m[3]] || data[m[2]]?.[String(m[3])] || data[String(m[2])]?.[m[3]] || data[String(m[2])]?.[String(m[3])] || '';
  }

  async function doSearch(){
    const q = els.searchInput.value.trim().toLowerCase();
    if(!q) return;
    if(!state.searchIndex){
      els.searchStatus.textContent = 'Building search index…';
      await new Promise(r => setTimeout(r));
      buildSearchIndex();
      els.searchStatus.textContent = 'Search index ready.';
    }
    const results = state.searchIndex.filter(item => item.text.toLowerCase().includes(q)).slice(0,120);
    els.searchResults.innerHTML = results.length ? results.map(item => `<div class="result-card" data-open-ref="${escapeHtml(item.ref)}"><h3>${escapeHtml(item.ref)}</h3><p>${escapeHtml(item.text)}</p></div>`).join('') : '<div class="empty">No matches found.</div>';
    bindStoredRefClicks();
  }

  function buildSearchIndex(){
    const list = [];
    for(const book of state.bookOrder){
      const chapters = state.translations.KJV[book] || {};
      Object.keys(chapters).forEach(ch => {
        Object.keys(chapters[ch]).forEach(v => {
          list.push({ ref: `${book} ${ch}:${v}`, text: chapters[ch][v] });
        });
      });
    }
    state.searchIndex = list;
  }

  function renderOtto(){
    const currentPrefix = `${state.currentBook} ${state.currentChapter}:`;
    const currentBookPrefix = `${state.currentBook} `;
    const current = Object.entries(window.LOCAL_VARIANTS).filter(([ref]) => ref.startsWith(currentPrefix));
    const currentBook = Object.entries(window.LOCAL_VARIANTS).filter(([ref]) => ref.startsWith(currentBookPrefix));
    const all = Object.entries(window.LOCAL_VARIANTS);
    const books = new Set(all.map(([ref]) => getBookFromRef(ref))).size;
    const findings = current.length ? current : currentBook;
    els.ottoVariantCount.textContent = String(all.length);
    els.ottoBookCount.textContent = String(books);
    els.ottoCurrentCount.textContent = String(current.length);
    renderOttoStatus();

    if(!findings.length){
      const fallbackRef = makeRef(state.currentBook, state.currentChapter, 1);
      els.ottoFindings.innerHTML = `
        <div class="empty">No local variant records are stored for ${escapeHtml(state.currentBook)} ${state.currentChapter}. Otto can still run a live search from the backend.</div>
        <div class="result-card">
          <h3>${escapeHtml(fallbackRef)}</h3>
          <p>Run a live scholarly search for the current chapter starting point.</p>
          <div class="card-actions">
            <button class="pill otto-live-trigger" data-ref="${escapeHtml(fallbackRef)}">Run live search</button>
            <a class="pill external" href="${escapeAttr(buildFallbackOttoLink())}" target="_blank" rel="noopener noreferrer">Search web manually</a>
          </div>
        </div>
      `;
      els.ottoChapterLive.innerHTML = '';
      bindLiveResultActions(els.ottoFindings);
      return;
    }

    els.ottoFindings.innerHTML = findings.map(([ref,data]) => {
      const live = state.ottoLiveCache[ref];
      return `
        <div class="result-card">
          <h3>${escapeHtml(ref)}</h3>
          <p>${escapeHtml(data.summary)}</p>
          <div class="meta">${escapeHtml((data.witnesses||[]).join(', '))}</div>
          <div class="card-actions">
            <button class="pill" data-open-ref="${escapeHtml(ref)}">Open verse</button>
            <button class="pill otto-live-trigger" data-ref="${escapeHtml(ref)}">Live search</button>
            <a class="pill external" href="${escapeAttr(buildVariantResources(ref, data).links[0].href)}" target="_blank" rel="noopener noreferrer">Manual search</a>
          </div>
          ${live && live.ok ? `<div class="live-inline">${renderLiveInlineSummary(live)}</div>` : ''}
        </div>`;
    }).join('');
    bindStoredRefClicks();
    bindLiveResultActions(els.ottoFindings);

    els.ottoChapterLive.innerHTML = `
      <div class="info-card">
        <div class="card-title">Current chapter live research</div>
        <p class="subtle">Otto can run live backend lookups for the highlighted chapter records one verse at a time. Open any verse or press Live search on a card below.</p>
      </div>
    `;
  }

  function renderOttoStatus(){
    if(state.ottoApiHealthy === true){
      els.ottoStatus.innerHTML = '<span class="status-dot ok"></span> Backend connected. Otto can run live searches.';
      return;
    }
    if(state.ottoApiHealthy === false){
      els.ottoStatus.innerHTML = '<span class="status-dot bad"></span> Backend offline. Otto is using local data only.';
      return;
    }
    els.ottoStatus.innerHTML = '<span class="status-dot warn"></span> Checking backend status…';
  }

  function renderLiveInlineSummary(payload){
    const scholarly = payload.results?.scholarly || [];
    const web = payload.results?.web || [];
    return `
      <div class="mini-title">Live results cached</div>
      <div class="meta">${scholarly.length} scholarly result(s) · ${web.length} web result(s)</div>
    `;
  }

  async function checkOttoBackend(force){
    if(state.ottoApiHealthy === true && !force) return true;
    try{
      const response = await fetch(`${OTTO_API_BASE}/health`, { cache: 'no-store' });
      state.ottoApiHealthy = response.ok;
    }catch(_err){
      state.ottoApiHealthy = false;
    }
    renderOttoStatus();
    return state.ottoApiHealthy;
  }

  async function fetchAndRenderLiveVariant(ref, force){
    if(!ref) return;
    if(state.ottoPendingRef === ref && !force) return;
    if(state.ottoLiveCache[ref]?.ok && !force){
      if(state.currentVerseRef === ref) {
        els.liveVariantCard.innerHTML = renderLiveVariantHtml(state.ottoLiveCache[ref], ref);
        bindLiveResultActions(els.liveVariantCard);
      }
      renderOtto();
      return;
    }

    const healthy = await checkOttoBackend();
    if(!healthy){
      state.ottoLiveCache[ref] = { ok:false, error:'Backend is offline. Start the Node backend to enable live searches.' };
      if(state.currentVerseRef === ref) renderLiveVariantPlaceholder(ref);
      renderOtto();
      return;
    }

    state.ottoPendingRef = ref;
    if(state.currentVerseRef === ref){
      els.liveVariantCard.classList.remove('hidden');
      els.liveVariantCard.innerHTML = `
        <div class="card-title">Otto live variant finder</div>
        <p class="subtle">Searching Crossref, OpenAlex, and live web results for ${escapeHtml(ref)}…</p>
      `;
    }

    const localData = window.LOCAL_VARIANTS[ref] || {};
    const params = new URLSearchParams({
      ref,
      phrase: localData.phrase || '',
      summary: localData.summary || '',
      verseText: verseTextByRef(ref)
    });

    try{
      const response = await fetch(`${OTTO_API_BASE}/variant-search?${params.toString()}`, { cache: 'no-store' });
      const payload = await response.json();
      if(!response.ok || !payload.ok) throw new Error(payload.error || 'Live search failed.');
      state.ottoLiveCache[ref] = payload;
      if(state.currentVerseRef === ref){
        els.liveVariantCard.innerHTML = renderLiveVariantHtml(payload, ref);
        bindLiveResultActions(els.liveVariantCard);
      }
    }catch(err){
      state.ottoLiveCache[ref] = { ok:false, error: err.message || 'Live search failed.' };
      if(state.currentVerseRef === ref) renderLiveVariantPlaceholder(ref);
    }finally{
      state.ottoPendingRef = null;
      renderOtto();
    }
  }

  function renderLiveVariantHtml(payload, ref){
    if(!payload?.ok){
      return `
        <div class="card-title">Otto live variant finder</div>
        <p class="subtle">${escapeHtml(payload?.error || 'Live search failed.')}</p>
        <div class="card-actions">
          <button class="pill otto-live-trigger" data-ref="${escapeHtml(ref)}">Try again</button>
        </div>
      `;
    }

    const scholarly = payload.results?.scholarly || [];
    const web = payload.results?.web || [];
    const curated = payload.results?.curated || [];

    return `
      <div class="card-title">Otto live variant finder</div>
      <div class="live-summary">Live search for <strong>${escapeHtml(ref)}</strong></div>
      <div class="meta">Query: ${escapeHtml(payload.query?.scholarlyQuery || '')}</div>
      <div class="mini-title">Scholarly results</div>
      ${scholarly.length ? scholarly.map(renderLiveResultCard).join('') : '<div class="empty">No scholarly results came back from the live APIs for this query.</div>'}
      <div class="mini-title">Live web results</div>
      ${web.length ? web.map(renderLiveResultCard).join('') : '<div class="empty">No live web results came back from the backend search.</div>'}
      <div class="mini-title">Curated tools</div>
      <div class="resource-links">${curated.map(link => `<a class="resource-link" href="${escapeAttr(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`).join('')}</div>
      <div class="card-actions">
        <button class="pill otto-live-trigger" data-ref="${escapeHtml(ref)}">Refresh live search</button>
      </div>
    `;
  }

  function renderLiveResultCard(item){
    return `
      <div class="live-result-card">
        <a class="live-result-title" href="${escapeAttr(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title || 'Untitled result')}</a>
        <div class="meta">${escapeHtml([item.provider, item.journal, item.year].filter(Boolean).join(' · '))}</div>
        ${item.authors?.length ? `<div class="meta">${escapeHtml(item.authors.join(', '))}</div>` : ''}
        ${item.snippet ? `<p class="live-snippet">${escapeHtml(item.snippet)}</p>` : ''}
      </div>
    `;
  }

  function switchTab(name){
    els.tabs.forEach(tab => tab.classList.toggle('active', tab.dataset.tab === name));
    els.pages.forEach(page => page.classList.toggle('active', page.id === `tab-${name}`));
  }

  function prevChapter(){
    const chapters = Object.keys(getBookData()).map(Number).sort((a,b)=>a-b);
    const idx = chapters.indexOf(state.currentChapter);
    if(idx > 0){
      state.currentChapter = chapters[idx-1];
    } else {
      const bidx = state.bookOrder.indexOf(state.currentBook);
      if(bidx > 0){
        state.currentBook = state.bookOrder[bidx-1];
        const prevChs = Object.keys(getBookData()).map(Number).sort((a,b)=>a-b);
        state.currentChapter = prevChs[prevChs.length-1] || 1;
      }
      refreshChapterSelect();
    }
    renderChapter();
  }

  function nextChapter(){
    const chapters = Object.keys(getBookData()).map(Number).sort((a,b)=>a-b);
    const idx = chapters.indexOf(state.currentChapter);
    if(idx >= 0 && idx < chapters.length-1){
      state.currentChapter = chapters[idx+1];
    } else {
      const bidx = state.bookOrder.indexOf(state.currentBook);
      if(bidx < state.bookOrder.length-1){
        state.currentBook = state.bookOrder[bidx+1];
        state.currentChapter = 1;
      }
      refreshChapterSelect();
    }
    renderChapter();
  }

  function getBookData(){ return state.translations[state.currentTranslation][state.currentBook] || {}; }

  function loadState(){
    try{
      const raw = localStorage.getItem(STORAGE_KEY);
      if(!raw) return;
      const saved = JSON.parse(raw);
      Object.assign(state, {
        currentTranslation: saved.currentTranslation || state.currentTranslation,
        currentBook: saved.currentBook || state.currentBook,
        currentChapter: saved.currentChapter || state.currentChapter,
        notes: saved.notes || {},
        highlights: saved.highlights || {},
        savedVerses: saved.savedVerses || []
      });
    }catch(err){ console.warn('loadState failed', err); }
  }

  function saveState(){
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      currentTranslation: state.currentTranslation,
      currentBook: state.currentBook,
      currentChapter: state.currentChapter,
      notes: state.notes,
      highlights: state.highlights,
      savedVerses: state.savedVerses
    }));
  }

  function exportData(){
    const blob = new Blob([JSON.stringify({notes:state.notes,highlights:state.highlights,savedVerses:state.savedVerses}, null, 2)], {type:'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'bible-app-backup.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importData(e){
    const file = e.target.files && e.target.files[0];
    if(!file) return;
    file.text().then(text => {
      const data = JSON.parse(text);
      state.notes = data.notes || {};
      state.highlights = data.highlights || {};
      state.savedVerses = data.savedVerses || [];
      saveState();
      renderChapter();
      renderSaved();
      renderNotesTab();
      alert('Import complete.');
    }).catch(() => alert('Import failed. Make sure the JSON file is valid.'));
  }

  function bindSwipe(){
    let x0 = null;
    document.addEventListener('touchstart', (e) => {
      const t = e.target.closest('input,textarea,select,.drawer-sheet');
      if(t && t.closest('.drawer-sheet')) return;
      x0 = e.changedTouches[0].clientX;
    }, {passive:true});
    document.addEventListener('touchend', (e) => {
      if(x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if(Math.abs(dx) < 90 || !document.getElementById('tab-read').classList.contains('active')) return;
      if(dx < 0) nextChapter(); else prevChapter();
    }, {passive:true});
  }

  function primeVoices(force){
    if(force || !state.voices.length){
      state.voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    }
    if(window.speechSynthesis){
      window.speechSynthesis.onvoiceschanged = () => { state.voices = window.speechSynthesis.getVoices(); };
    }
  }

  function getVoice(){
    const voices = state.voices.length ? state.voices : (window.speechSynthesis ? window.speechSynthesis.getVoices() : []);
    return voices.find(v => /en(-|_)?(US|GB)/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang)) || voices[0] || null;
  }

  function unlockSpeech(){
    if(state.speechUnlocked || !window.speechSynthesis) return;
    try{
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
      window.speechSynthesis.cancel();
      state.speechUnlocked = true;
    }catch(err){ console.warn(err); }
  }

  function speakText(text){
    if(!window.speechSynthesis || !window.SpeechSynthesisUtterance){ alert('Speech is not available in this browser.'); return; }
    unlockSpeech();
    stopSpeech();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.92;
    utter.pitch = 1;
    utter.voice = getVoice();
    try{ window.speechSynthesis.speak(utter); }catch(err){ alert('Speech could not start on this device.'); }
  }

  function speakChapter(){
    const chapter = getChapterData();
    const entries = Object.keys(chapter).map(Number).sort((a,b)=>a-b).map(v => chapter[v]).filter(Boolean);
    speakText(cleanSpeechText(entries.join(' ')));
  }

  function speakCurrentVerse(){
    if(!state.currentVerseRef) return;
    speakText(cleanSpeechText(verseTextByRef(state.currentVerseRef)));
  }

  function stopSpeech(){
    if(window.speechSynthesis) window.speechSynthesis.cancel();
  }

  function cleanSpeechText(text){
    return String(text || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*\[[^\]]*\]\s*/g, ' ')
      .trim();
  }

  function getBookFromRef(ref){
    const m = String(ref).match(/^(.*) \d+:\d+$/);
    return m ? m[1] : String(ref);
  }

  function buildFallbackOttoLink(){
    return `https://www.google.com/search?q=${encodeURIComponent(`${state.currentBook} ${state.currentChapter} textual variants manuscript evidence`)}`;
  }

  function buildVariantResources(ref, data){
    const query = `${ref} textual variant manuscript evidence`;
    const phraseQuery = data.phrase ? `${ref} "${data.phrase}" textual variant` : query;
    const links = [
      { label: 'Search this variant', href: `https://www.google.com/search?q=${encodeURIComponent(query)}` },
      { label: 'Search exact phrase', href: `https://www.google.com/search?q=${encodeURIComponent(phraseQuery)}` },
      { label: 'Open BibleHub commentaries', href: `https://biblehub.com/commentaries/${refToBibleHubPath(ref)}.htm` },
      { label: 'Open NET Bible notes', href: `https://netbible.org/bible/${encodeURIComponent(ref)}` }
    ];
    const timeline = [
      {
        label: 'Earliest witness window',
        text: deriveWitnessWindow(data.witnesses || [])
      },
      {
        label: 'Why the wording shifts',
        text: data.details || data.summary || 'The local dataset does not yet include a more detailed transmission note.'
      },
      {
        label: 'Otto next step',
        text: 'Use the live backend search to compare commentary, journal articles, and manuscript-focused web results for this verse.'
      }
    ];
    return { links, timeline };
  }

  function deriveWitnessWindow(witnesses){
    const text = witnesses.join(', ');
    if(/P66|P75|P45|P46|Papyrus/i.test(text)) return 'This reading is discussed in very early papyrus evidence alongside later codices.';
    if(/Sinaiticus|Vaticanus/i.test(text)) return 'The local dataset ties this variant to major early codices and later transmission streams.';
    if(/Byzantine|later manuscripts|late/i.test(text)) return 'The local dataset suggests the wording spread in later manuscript tradition.';
    return 'The local dataset lists witnesses, but not a tighter date range yet.';
  }

  function refToBibleHubPath(ref){
    const match = String(ref).match(/^(.*) (\d+):(\d+)$/);
    if(!match) return 'john/1-1';
    const book = match[1].toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return `${book}/${match[2]}-${match[3]}`;
  }

  function escapeAttr(value){
    return String(value).replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
  }

  function registerSW(){
    if('serviceWorker' in navigator){
      window.addEventListener('load', () => navigator.serviceWorker.register('service-worker.js').catch(() => {}));
    }
  }

  function escapeHtml(value){
    return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
})();
