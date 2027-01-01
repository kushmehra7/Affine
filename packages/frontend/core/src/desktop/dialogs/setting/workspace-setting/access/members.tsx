import { WorkspaceMembersService } from '@affine/core/modules/permissions';
import { useService } from '@toeverything/infra';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

interface Members {
  /** Null while unknown: then nobody is said to have left. */
  ids: ReadonlySet<string> | null;
  add: (userId: string) => void;
}

const MembersContext = createContext<Members>({ ids: null, add: () => {} });

/** Loads who is a member, to tell apart the people on lists who have left. */
export const MembersProvider = ({ children }: { children: ReactNode }) => {
  const members = useService(WorkspaceMembersService);
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    members.fetchAllMemberIds(controller.signal).then(
      loaded => {
        if (!controller.signal.aborted) setIds(loaded);
      },
      error => {
        if (!controller.signal.aborted) console.error(error);
      }
    );
    return () => controller.abort();
  }, [members]);

  const add = useCallback(
    (userId: string) =>
      setIds(current => (current ? new Set([...current, userId]) : current)),
    []
  );
  const value = useMemo(() => ({ ids, add }), [add, ids]);
  return (
    <MembersContext.Provider value={value}>{children}</MembersContext.Provider>
  );
};

export const useHasLeft = (userId: string) => {
  const { ids } = useContext(MembersContext);
  return ids !== null && !ids.has(userId);
};

/** Somebody who was just picked may have joined after the list was loaded. */
export const useNoteMember = () => useContext(MembersContext).add;
