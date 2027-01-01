export const OWNER_ROLE = 'Owner';

export interface AccessDraft {
  allowedRoles: string[];
  allowedUserIds: string[];
  deniedUserIds: string[];
}

export type PeopleList = 'allowedUserIds' | 'deniedUserIds';

export const toDraft = (action: AccessDraft): AccessDraft => ({
  allowedRoles: [...new Set([OWNER_ROLE, ...action.allowedRoles])],
  allowedUserIds: [...action.allowedUserIds],
  deniedUserIds: [...action.deniedUserIds],
});

export const setRole = (
  draft: AccessDraft,
  role: string,
  allowed: boolean
): AccessDraft => {
  if (role === OWNER_ROLE) return draft;
  const others = draft.allowedRoles.filter(r => r !== role);
  return { ...draft, allowedRoles: allowed ? [...others, role] : others };
};

/** A person is on one list at most, so adding to one takes them off the other. */
export const addPerson = (
  draft: AccessDraft,
  list: PeopleList,
  userId: string
): AccessDraft => {
  const cleared = removePerson(draft, userId);
  return { ...cleared, [list]: [...cleared[list], userId] };
};

export const removePerson = (
  draft: AccessDraft,
  userId: string
): AccessDraft => ({
  ...draft,
  allowedUserIds: draft.allowedUserIds.filter(id => id !== userId),
  deniedUserIds: draft.deniedUserIds.filter(id => id !== userId),
});

const sameItems = (a: string[], b: string[]) =>
  a.length === b.length && a.every(item => b.includes(item));

export const isSameDraft = (a: AccessDraft, b: AccessDraft) =>
  sameItems(a.allowedRoles, b.allowedRoles) &&
  sameItems(a.allowedUserIds, b.allowedUserIds) &&
  sameItems(a.deniedUserIds, b.deniedUserIds);
