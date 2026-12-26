import { ValidationPipe } from '@nestjs/common';
import { NeighboursRequest } from '../neighbours.request';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true });
const parse = (query: Record<string, string>) =>
  pipe.transform(query, { type: 'query', metatype: NeighboursRequest }) as Promise<NeighboursRequest>;

describe('NeighboursRequest through the real ValidationPipe config', () => {
  it('AC-2: absent means off (not true)', async () => {
    expect((await parse({})).neighbours === true).toBe(false);
  });

  it('AC-1: neighbours=true is on', async () => {
    expect((await parse({ neighbours: 'true' })).neighbours).toBe(true);
  });

  it('AC-2: neighbours=false and neighbours=0 are off', async () => {
    expect((await parse({ neighbours: 'false' })).neighbours === true).toBe(false);
    expect((await parse({ neighbours: '0' })).neighbours === true).toBe(false);
  });

  it('AC-2: unknown params such as lan are stripped, not rejected', async () => {
    const out = await parse({ neighbours: 'true', lan: 'es' });
    expect(out).not.toHaveProperty('lan');
    expect(out.neighbours).toBe(true);
  });
});
