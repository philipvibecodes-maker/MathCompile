import { describe, expect, it } from 'vitest';
import {
  parseWorksheetFile,
  serializeWorksheet,
  worksheetNameFromFile,
} from './worksheet-file';

describe('worksheet files', () => {
  it('round-trips markdown, math, and verbatim python cells', () => {
    const cells = [
      { id: 1, latex: '# Explanation', kind: 'markdown' as const },
      { id: 2, latex: 'a=2', inactiveSources: { python: 'a = 2\nprint(a)' } },
      { id: 3, latex: 'print("hello")\n2 + 2', kind: 'python' as const },
    ];
    expect(parseWorksheetFile(serializeWorksheet('Runtime notes', cells))).toEqual({
      name: 'Runtime notes',
      cells,
    });
  });

  it('preserves the worksheet’s opt-in for subscript derivatives', () => {
    const cells = [{ id: 1, latex: 'u_{xy}=0' }];
    const json = serializeWorksheet('Partials', cells, true);
    expect(parseWorksheetFile(json)).toEqual({
      name: 'Partials',
      cells,
      subscriptDerivatives: true,
    });
  });

  it('drops invalid cell records but accepts markdown in hand-written files', () => {
    expect(parseWorksheetFile(JSON.stringify({ cells: [
      { id: 7, latex: '## Safe', kind: 'markdown' },
      { id: 8, latex: 'ignored', kind: 'html' },
    ] }))).toEqual({
      name: undefined,
      cells: [{ id: 7, latex: '## Safe', kind: 'markdown' }],
    });
  });

  it('uses the file stem before an embedded worksheet name', () => {
    expect(worksheetNameFromFile('migration.mathcompile.json', 'Embedded')).toBe('migration');
  });
});
