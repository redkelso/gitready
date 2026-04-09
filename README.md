# Otto live variant backend

This backend turns Otto into a real live search layer instead of a local-only card renderer.

## What it does
- Serves the app frontend and the API from one Node process
- Adds `GET /api/health`
- Adds `GET /api/variant-search?ref=John%201%3A1&phrase=...&summary=...&verseText=...`
- Pulls live results from:
  - Crossref
  - OpenAlex
  - DuckDuckGo HTML search results
- Returns both scholarly results and curated links for manuscript research

## Run it
```bash
cd backend
npm install
npm start
```

Then open:
```bash
http://localhost:3000
```

## Environment
Copy `.env.example` if you want custom values.

- `PORT` defaults to `3000`
- `APP_CONTACT_EMAIL` is used in API user-agent strings for OpenAlex/Crossref
- `OTTO_ALLOW_DDG_SCRAPE=false` disables DuckDuckGo HTML results if you only want formal APIs

## Notes
- This is a server-backed app now. Otto's live search will not work from `file://` or a static host that does not run the backend.
- The frontend still uses your bundled local variant dataset as a fallback when the live API is unavailable.
