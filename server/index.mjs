import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARMENIAN_LOWER,
  ARMENIAN_UPPER
} from './armenian.mjs';
import {
  browseAlphabetical,
  compareDatasets,
  compareWordLists,
  exploreRoot,
  findAnagrams,
  findSubwords,
  getDataset,
  getLexemeDetail,
  getRandomWords,
  preloadDefaultDataset,
  searchPatterns,
  searchWords,
  validateWordList
} from './lexiconEngine.mjs';

const PORT = Number(process.env.PORT) || 3456;
const PUBLIC_DIR = path.resolve('public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${filePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404);
        res.end('Not found');
      } else {
        res.writeHead(500);
        res.end('Internal server error');
      }
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;
  const dataset = url.searchParams.get('dataset') === 'sample' ? 'sample' : 'full';
  const scope = url.searchParams.get('scope') === 'forms' ? 'forms' : 'lemmas';

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/alphabet' && req.method === 'GET') {
      return sendJson(res, 200, {
        upper: ARMENIAN_UPPER,
        lower: ARMENIAN_LOWER
      });
    }

    if (pathname === '/api/stats' && req.method === 'GET') {
      const ds = getDataset(dataset);
      return sendJson(res, 200, {
        dataset: ds.key,
        loadTimeMs: ds.loadTimeMs,
        metadata: ds.metadata,
        lemmas: ds.stats.lemmas,
        forms: ds.stats.forms,
        activeStats: ds.stats[scope]
      });
    }

    if (pathname === '/api/search' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = searchWords(body.dataset || dataset, body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/patterns' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = searchPatterns(body.dataset || dataset, body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/subwords' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = findSubwords(body.dataset || dataset, body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/anagrams' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = findAnagrams(body.dataset || dataset, body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/validate' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = validateWordList(body.dataset || dataset, body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/roots' && req.method === 'GET') {
      const query = url.searchParams.get('query') || '';
      const result = exploreRoot(dataset, { query });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/random' && req.method === 'GET') {
      const result = getRandomWords(dataset, {
        count: url.searchParams.get('count') || 10,
        minLength: url.searchParams.get('minLength') || 2,
        maxLength: url.searchParams.get('maxLength') || 30,
        partOfSpeech: url.searchParams.get('partOfSpeech') || '',
        scope,
        unlimited: url.searchParams.get('unlimited') === 'true'
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/browse' && req.method === 'GET') {
      const result = browseAlphabetical(dataset, {
        letter: url.searchParams.get('letter') || 'ա',
        partOfSpeech: url.searchParams.get('partOfSpeech') || '',
        dedup: url.searchParams.get('dedup') === 'true',
        scope,
        page: url.searchParams.get('page') || 1,
        pageSize: url.searchParams.get('pageSize') || 60,
        unlimited: url.searchParams.get('unlimited') === 'true'
      });
      return sendJson(res, 200, result);
    }

    if (pathname.startsWith('/api/lexeme/') && req.method === 'GET') {
      const lexemeId = decodeURIComponent(pathname.slice('/api/lexeme/'.length));
      const detail = getLexemeDetail(dataset, lexemeId);
      if (!detail) return sendJson(res, 404, { error: 'Lexeme not found' });
      return sendJson(res, 200, detail);
    }

    if (pathname === '/api/compare-lists' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = compareWordLists(body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/compare-datasets' && req.method === 'GET') {
      const result = compareDatasets();
      return sendJson(res, 200, result);
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Endpoint not found' });
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

console.log('Preloading Full Lexicon (default dataset)...');
const fullDs = preloadDefaultDataset();
console.log(
  `Full Lexicon ready in ${fullDs.loadTimeMs}ms — ${fullDs.lemmas.length} lemmas, ${fullDs.formWords.length} unique word forms (${fullDs.totalWordFormsRaw} raw).`
);

server.listen(PORT, () => {
  console.log(`Արեւ (Arev) running at http://localhost:${PORT}`);
});
