import { ExportService } from './export.service';

describe('ExportService', () => {
  let service: ExportService;

  beforeEach(() => {
    service = new ExportService();
  });

  it('generates a CSV buffer containing the header row and data values', async () => {
    const buffer = await service.generateBuffer(
      'csv',
      [
        { key: 'name', header: 'Name' },
        { key: 'status', header: 'Status' },
      ],
      [{ name: 'Fix boiler', status: 'open' }],
    );

    const text = buffer.toString('utf-8');
    expect(text).toContain('Name');
    expect(text).toContain('Fix boiler');
  });

  it('generates a valid XLSX (zip-format) buffer', async () => {
    const buffer = await service.generateBuffer(
      'xlsx',
      [{ key: 'name', header: 'Name' }],
      [{ name: 'Fix boiler' }],
    );

    expect(buffer.length).toBeGreaterThan(0);
    // XLSX files are ZIP archives — first two bytes are the ZIP local file header signature 'PK'.
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });

  it('returns the correct content type per format', () => {
    expect(service.contentType('csv')).toBe('text/csv');
    expect(service.contentType('xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});
