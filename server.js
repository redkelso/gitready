import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = Number(process.env.PORT || 3000);
const CONTACT_EMAIL = process.env.APP_CONTACT_EMAIL || 'otto@example.com';
const ALLOW_DDG_SCRAPE = String(process.env.OTTO_ALLOW_DDG_SCRAPE || 'true').toLowerCase() !== 'false';
const FRONTEND_ROOT = path.resolve(__dirname, '..');

app.use(express.json({ limit: '1mb' }));
app.use(express.static(FRONTEND_ROOT, { extensions: ['html'] }));

app.get('/api/health', async (_req, res) => {
  res.json({
    ok: true,
    service: 'otto-live-variant-backend',
    providers: {
      crossref: true,
      openalex: true,
      duckduckgo_html: ALLOW_DDG_SCRAPE
    },
    timestamp: new Date().toISOString()
  });
});

app.get('/api/variant-search', async (req, res) => {
  const ref = String(req.query.ref || '').trim();
  const phrase = String(req.query.phrase || '').trim();
  const summary = String(req.query.summary || '').trim();
  const verseText = String(req.query.verseText || '').trim();

  if (!ref) {
    return res.status(400).json({ ok: false, error: 'Missing ref query parameter.' });
  }

  const scholarlyQuery = buildScholarlyQuery({ ref, phrase, summary, verseText });
  const webQuery = buildWebQuery({ ref, phrase, summary });

  try {
    const [crossref, openAlex, webResults] = await Promise.all([
      searchCrossref(scholarlyQuery),
      searchOpenAlex(scholarlyQuery),
      ALLOW_DDG_SCRAPE ? searchDuckDuckGo(webQuery) : Promise.resolve([])
    ]);

    res.json({
      ok: true,
      ref,
      query: { scholarlyQuery, webQuery },
      results: {
        scholarly: dedupeByUrl([...crossref, ...openAlex]).slice(0, 8),
        web: dedupeByUrl(webResults).slice(0, 8),
        curated: buildCuratedLinks(ref)
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error instanceof Error ? error.message : 'Variant search failed.'
    });
  }
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(FRONTEND_ROOT, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Otto backend running on http://localhost:${PORT}`);
});

function buildScholarlyQuery({ ref, phrase, summary, verseText }) {
  return [
    ref,
    phrase,
    summary,
    compactText(verseText).slice(0, 120),
    'textual variant manuscript'
  ].filter(Boolean).join(' ');
}

function buildWebQuery({ ref, phrase, summary }) {
  return [
    ref,
    phrase,
    summary,
    'textual variant manuscript evidence'
  ].filter(Boolean).join(' ');
}

async function searchCrossref(query) {
  const url = `https://api.crossref.org/works?rows=5&query.bibliographic=${encodeURIComponent(query)}&mailto=${encodeURIComponent(CONTACT_EMAIL)}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': `OttoVariantFinder/1.0 (${CONTACT_EMAIL})` }
  });
  if (!response.ok) throw new Error(`Crossref request failed with ${response.status}.`);
  const data = await response.json();
  const items = Array.isArray(data?.message?.items) ? data.message.items : [];
  return items.map((item) => ({
    provider: 'Crossref',
    title: normalizeTitle(item.title),
    url: item.URL || firstTruthy(item.link?.map((entry) => entry.URL)),
    year: item.published?.['date-parts']?.[0]?.[0] || item.created?.['date-parts']?.[0]?.[0] || null,
    journal: normalizeTitle(item['container-title']),
    authors: (item.author || []).map(formatAuthor).filter(Boolean).slice(0, 4),
    doi: item.DOI || null,
    score: item.score || null,
    snippet: item.abstract ? stripHtml(item.abstract).slice(0, 280) : ''
  })).filter((item) => item.title && item.url);
}

async function searchOpenAlex(query) {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=5&mailto=${encodeURIComponent(CONTACT_EMAIL)}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': `OttoVariantFinder/1.0 (${CONTACT_EMAIL})` }
  });
  if (!response.ok) throw new Error(`OpenAlex request failed with ${response.status}.`);
  const data = await response.json();
  const items = Array.isArray(data?.results) ? data.results : [];
  return items.map((item) => ({
    provider: 'OpenAlex',
    title: item.display_name || '',
    url: item.primary_location?.landing_page_url || item.primary_location?.pdf_url || item.ids?.doi || item.id,
    year: item.publication_year || null,
    journal: item.primary_location?.source?.display_name || '',
    authors: (item.authorships || []).map((entry) => entry.author?.display_name).filter(Boolean).slice(0, 4),
    doi: item.doi || null,
    score: item.relevance_score || item.cited_by_count || null,
    snippet: compactText(item.abstract_inverted_index ? abstractFromInvertedIndex(item.abstract_inverted_index) : '').slice(0, 280)
  })).filter((item) => item.title && item.url);
}

async function searchDuckDuckGo(query) {
  const url = 'https://html.duckduckgo.com/html/';
  const body = new URLSearchParams({ q: query });
  const response = await fetch(url, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': `OttoVariantFinder/1.0 (${CONTACT_EMAIL})`
    }
  });
  if (!response.ok) throw new Error(`DuckDuckGo search failed with ${response.status}.`);
  const html = await response.text();
  const results = [];
  const anchorPattern = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)<\/a>/gi;
  let match;
  while ((match = anchorPattern.exec(html)) && results.length < 8) {
    const rawUrl = decodeHtmlEntities(match[1]);
    const urlValue = normalizeDuckDuckGoTarget(rawUrl);
    const title = stripHtml(match[2]);
    if (!urlValue || !title) continue;
    results.push({
      provider: 'DuckDuckGo',
      title,
      url: urlValue,
      year: null,
      journal: '',
      authors: [],
      doi: null,
      score: null,
      snippet: ''
    });
  }
  return results;
}

function buildCuratedLinks(ref) {
  const encodedRef = encodeURIComponent(ref);
  const bibleHubPath = refToBibleHubPath(ref);
  return [
    {
      label: 'NET Bible notes',
      url: `https://netbible.org/bible/${encodedRef}`,
      provider: 'NET Bible'
    },
    {
      label: 'BibleHub commentaries',
      url: `https://biblehub.com/commentaries/${bibleHubPath}.htm`,
      provider: 'BibleHub'
    },
    {
      label: 'Google Scholar query',
      url: `https://scholar.google.com/scholar?q=${encodeURIComponent(`${ref} textual variant manuscript`)}`,
      provider: 'Google Scholar'
    }
  ];
}

function refToBibleHubPath(ref) {
  const match = String(ref).match(/^(.*) (\d+):(\d+)$/);
  if (!match) return 'john/1-1';
  const book = match[1].toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `${book}/${match[2]}-${match[3]}`;
}

function normalizeTitle(value) {
  if (Array.isArray(value)) return value.find(Boolean) || '';
  return value || '';
}

function formatAuthor(author) {
  if (!author) return '';
  return [author.given, author.family].filter(Boolean).join(' ').trim();
}

function firstTruthy(values) {
  return Array.isArray(values) ? values.find(Boolean) || null : null;
}

function stripHtml(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function compactText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function dedupeByUrl(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = String(item.url || '').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function abstractFromInvertedIndex(index) {
  const slots = [];
  for (const [word, positions] of Object.entries(index || {})) {
    for (const position of positions) {
      slots[position] = word;
    }
  }
  return slots.filter(Boolean).join(' ');
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normalizeDuckDuckGoTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    return parsed.href;
  } catch {
    return '';
  }
}
