/**
 * Developer Export Toolkit — formats and downloads Armenian Unicode datasets.
 */

export function formatExportData(items, format, deduplicate = true) {
  let list = Array.isArray(items) ? items : [];
  if (deduplicate) {
    const seen = new Set();
    list = list.filter((it) => {
      const w = typeof it === 'string' ? it : it.word;
      if (!w || seen.has(w)) return false;
      seen.add(w);
      return true;
    });
  }

  const words = list.map((it) => (typeof it === 'string' ? it : it.word));

  if (format === 'json-array') {
    return {
      text: JSON.stringify(words, null, 2),
      ext: 'json',
      mime: 'application/json;charset=utf-8'
    };
  }

  if (format === 'json-objects') {
    const objs = list.map((it) => {
      if (typeof it === 'string') {
        return { word: it, length: Array.from(it).length, root: null };
      }
      return {
        word: it.word,
        length: it.length ?? Array.from(it.word).length,
        partOfSpeech: it.partOfSpeech ?? null,
        definition: it.definition ?? null,
        root: it.root ?? null
      };
    });
    return {
      text: JSON.stringify(objs, null, 2),
      ext: 'json',
      mime: 'application/json;charset=utf-8'
    };
  }

  if (format === 'js-const') {
    return {
      text: `const words = ${JSON.stringify(words, null, 2)};\n`,
      ext: 'js',
      mime: 'application/javascript;charset=utf-8'
    };
  }

  if (format === 'txt') {
    return {
      text: words.join('\n'),
      ext: 'txt',
      mime: 'text/plain;charset=utf-8'
    };
  }

  if (format === 'csv') {
    const escapeCsv = (val) => {
      if (val === null || val === undefined) return '';
      const s = String(val);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const header = 'word,length,partOfSpeech,definition,root';
    const rows = list.map((it) => {
      if (typeof it === 'string') {
        return [escapeCsv(it), Array.from(it).length, '', '', ''].join(',');
      }
      return [
        escapeCsv(it.word),
        it.length ?? Array.from(it.word).length,
        escapeCsv(it.partOfSpeech || ''),
        escapeCsv(it.definition || ''),
        escapeCsv(it.root ?? '')
      ].join(',');
    });
    return {
      text: '\uFEFF' + [header, ...rows].join('\n'),
      ext: 'csv',
      mime: 'text/csv;charset=utf-8'
    };
  }

  return { text: '', ext: 'txt', mime: 'text/plain;charset=utf-8' };
}

export function downloadTextFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
