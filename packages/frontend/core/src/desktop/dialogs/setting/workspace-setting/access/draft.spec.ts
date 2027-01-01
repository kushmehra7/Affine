import { expect, test } from 'vitest';

import {
  addPerson,
  isSameDraft,
  removePerson,
  setRole,
  toDraft,
} from './draft';

const base = toDraft({
  allowedRoles: ['Admin'],
  allowedUserIds: ['u1'],
  deniedUserIds: [],
});

test('Owner is always allowed and cannot be removed', () => {
  expect(base.allowedRoles).toContain('Owner');
  expect(setRole(base, 'Owner', false).allowedRoles).toContain('Owner');
});

test('a person moves between lists instead of being on both', () => {
  const denied = addPerson(base, 'deniedUserIds', 'u1');
  expect(denied.allowedUserIds).toEqual([]);
  expect(denied.deniedUserIds).toEqual(['u1']);
  expect(removePerson(denied, 'u1').deniedUserIds).toEqual([]);
});

test('undoing an edit leaves nothing to save', () => {
  const edited = setRole(base, 'External', true);
  expect(isSameDraft(edited, base)).toBe(false);
  expect(isSameDraft(setRole(edited, 'External', false), base)).toBe(true);
});
