import {
  Button,
  ErrorMessage,
  notify,
  Skeleton,
  useConfirmModal,
} from '@affine/component';
import { useLastKnownModuleAccess } from '@affine/core/modules/module-access';
import {
  type McpToken,
  type McpTokenInput,
  TeamService,
  useTeamData,
  useTeamErrorText,
} from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';
import { useService } from '@toeverything/infra';
import { useCallback, useState } from 'react';

import MCPIcon from '../mcp-server/MCP.inline.svg';
import * as styles from '../mcp-server/setting-panel.css';
import { IntegrationSettingHeader } from '../setting';
import { CreateTokenModal } from './create-modal';

const formatDate = (value: string) => new Date(value).toLocaleString();

export const TaskAssistantPanel = () => {
  const t = useI18n();
  const team = useService(TeamService);
  const errorText = useTeamErrorText();
  const canRead = useLastKnownModuleAccess('mcp.read');
  const canWrite = useLastKnownModuleAccess('mcp.write');
  const { openConfirmModal } = useConfirmModal();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const { data, error, reload } = useTeamData(
    useCallback((signal: AbortSignal) => team.api.getMcpTokens(signal), [team])
  );

  const create = useCallback(
    async (input: McpTokenInput) => {
      try {
        const created = await team.api.createMcpToken(input);
        reload();
        return created;
      } catch (error) {
        notify.error({
          title: t['com.affine.integration.task-assistant.create.error'](),
          message: errorText(error),
        });
        return null;
      }
    },
    [errorText, reload, t, team]
  );

  const confirmRevoke = useCallback(
    (token: McpToken) => {
      openConfirmModal({
        title: t['com.affine.integration.mcp-server.revoke.title']({
          name: token.name,
        }),
        description:
          t['com.affine.integration.task-assistant.revoke.description'](),
        confirmText: t['com.affine.integration.mcp-server.action.revoke'](),
        cancelText: t['Cancel'](),
        confirmButtonOptions: { variant: 'error' },
        onConfirm: async () => {
          setRevoking(token.id);
          try {
            const { affineSessionEnded } = await team.api.revokeMcpToken(
              token.id
            );
            if (affineSessionEnded) {
              notify.success({
                title: t['com.affine.integration.task-assistant.revoked'](),
              });
            } else {
              notify.error({
                title: t['com.affine.integration.task-assistant.revoked'](),
                message:
                  t['com.affine.integration.task-assistant.session-open'](),
              });
            }
          } catch (error) {
            notify.error({
              title: t['com.affine.integration.task-assistant.revoke.error'](),
              message: errorText(error),
            });
          } finally {
            setRevoking(null);
            reload();
          }
        },
      });
    },
    [errorText, openConfirmModal, reload, t, team]
  );

  return (
    <div className={styles.stack}>
      <IntegrationSettingHeader
        icon={<img src={MCPIcon} />}
        name={t['com.affine.integration.task-assistant.name']()}
        desc={t['com.affine.integration.task-assistant.desc']()}
      />
      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <div>
            <div className={styles.title}>
              {t['com.affine.integration.task-assistant.tokens']()}
            </div>
            <div className={styles.description}>
              {canRead
                ? t['com.affine.integration.task-assistant.tokens.desc']()
                : t['com.affine.integration.task-assistant.not-allowed']()}
            </div>
          </div>
          {canRead ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t['com.affine.integration.task-assistant.create.title']()}
            </Button>
          ) : null}
        </div>
        {data ? (
          data.length ? (
            <div className={styles.rows}>
              {data.map(token => (
                <TokenRow
                  key={token.id}
                  token={token}
                  revoking={revoking === token.id}
                  onRevoke={confirmRevoke}
                />
              ))}
            </div>
          ) : (
            <div className={styles.empty}>
              <div className={styles.description}>
                {t['com.affine.integration.task-assistant.empty']()}
              </div>
            </div>
          )
        ) : error ? (
          <div className={styles.empty}>
            <ErrorMessage>{errorText(error)}</ErrorMessage>
            <Button onClick={reload}>{t['Retry']()}</Button>
          </div>
        ) : (
          <div className={styles.skeletons}>
            <Skeleton />
            <Skeleton />
          </div>
        )}
      </section>
      {creating ? (
        <CreateTokenModal
          canWrite={canWrite}
          onCreate={create}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
};

const TokenRow = ({
  token,
  revoking,
  onRevoke,
}: {
  token: McpToken;
  revoking: boolean;
  onRevoke: (token: McpToken) => void;
}) => {
  const t = useI18n();
  const active = token.status === 'active';
  return (
    <div className={`${styles.row} ${active ? '' : styles.rowDisabled}`}>
      <div className={styles.rowMain}>
        <div className={styles.rowTitle}>
          {token.name}
          <span className={styles.tag}>
            {t[`com.affine.integration.mcp-server.status.${token.status}`]()}
          </span>
        </div>
        <div className={styles.description}>
          {token.scope === 'read_write'
            ? t['com.affine.integration.task-assistant.scope.read-write']()
            : t['com.affine.integration.task-assistant.scope.read']()}{' '}
          · {token.hint} ·{' '}
          {t['com.affine.integration.mcp-server.meta.expires']({
            date: formatDate(token.expiresAt),
          })}
        </div>
        <div className={styles.description}>
          {t['com.affine.integration.mcp-server.meta.created']({
            date: formatDate(token.createdAt),
          })}{' '}
          ·{' '}
          {token.lastUsedAt
            ? t['com.affine.integration.mcp-server.meta.last-used']({
                date: formatDate(token.lastUsedAt),
              })
            : t['com.affine.integration.mcp-server.meta.never-used']()}
        </div>
      </div>
      {active ? (
        <div className={styles.rowActions}>
          <Button
            variant="error"
            disabled={revoking}
            loading={revoking}
            onClick={() => onRevoke(token)}
          >
            {t['com.affine.integration.mcp-server.action.revoke']()}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
