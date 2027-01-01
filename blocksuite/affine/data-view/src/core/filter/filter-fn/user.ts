import { ct } from '../../logical/composite-type.js';
import type { DataTypeOf } from '../../logical/data-type.js';
import { t } from '../../logical/type-presets.js';
import { tRef, tVar } from '../../logical/type-variable.js';
import { createFilter } from './create.js';

const userName = 'user' as const;

const namesOf = (
  ids: (string | undefined)[],
  { data }: DataTypeOf<typeof t.user>
) =>
  ids
    .flatMap(id => {
      if (!id) return [];
      const info = data?.userService.userInfo$(id).value;
      return (info && !info.removed && info.name) || 'Unknown person';
    })
    .join(', ');

/** For fields that hold members. */
export const userFilter = [
  createFilter({
    name: 'includesOneOfUsers',
    vars: [tVar(userName, t.user.instance())] as const,
    self: ct.array.instance(tRef(userName)),
    args: [ct.array.instance(tRef(userName))] as const,
    label: 'Is one of',
    shortString: v => (v ? `: ${namesOf(v.value, v.type.element)}` : undefined),
    impl: (self, value) =>
      !value.length || (self != null && value.some(id => self.includes(id))),
    defaultValue: args => {
      const [first] = args[0];
      return first == null ? undefined : [first];
    },
  }),
  createFilter({
    name: 'includesNoneOfUsers',
    vars: [tVar(userName, t.user.instance())] as const,
    self: ct.array.instance(tRef(userName)),
    args: [ct.array.instance(tRef(userName))] as const,
    label: 'Is not one of',
    shortString: v =>
      v ? `: Not ${namesOf(v.value, v.type.element)}` : undefined,
    impl: (self, value) =>
      !value.length || self == null || value.every(id => !self.includes(id)),
  }),
];
