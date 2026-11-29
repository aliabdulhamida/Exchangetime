import { downloadFile } from './download-file';

type Cell = string | number;

export function serializeCsv(rows: readonly (readonly Cell[])[]) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const raw = String(cell);
          const prefix = typeof cell === 'string' && /^(?:[\t\r\n]|\s*[=+@-])/.test(raw) ? "'" : '';
          return '"' + prefix + raw.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
}

export function downloadCsv(filename: string, rows: readonly (readonly Cell[])[]) {
  downloadFile(filename, new Blob([serializeCsv(rows)], { type: 'text/csv;charset=utf-8' }));
}
