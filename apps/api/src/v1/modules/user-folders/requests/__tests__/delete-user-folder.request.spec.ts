import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DeleteUserFolderRequest } from '../delete-user-folder.request';

const parse = (query: object) => plainToInstance(DeleteUserFolderRequest, query);
const errorsFor = async (query: object) => (await validate(parse(query))).map((error) => error.property);

describe('DeleteUserFolderRequest', () => {
  it.each([
    ['true', true],
    ['1', true],
    ['false', false],
    ['0', false],
  ])('AC-1: delete_items=%j is the boolean %s', async (raw, expected) => {
    expect(parse({ delete_items: raw }).delete_items).toBe(expected);
    expect(await errorsFor({ delete_items: raw })).toEqual([]);
  });

  it('AC-1: delete_items is required (no default)', async () => {
    expect(await errorsFor({})).toEqual(['delete_items']);
  });

  it.each(['yes', 'no', '', 'TRUE', 'False', '2', 'null', 'undefined'])('AC-1: delete_items=%j is rejected', async (raw) => {
    expect(await errorsFor({ delete_items: raw })).toEqual(['delete_items']);
  });

  it('AC-1: a repeated parameter is rejected', async () => {
    expect(await errorsFor({ delete_items: ['true', 'false'] })).toEqual(['delete_items']);
  });
});
