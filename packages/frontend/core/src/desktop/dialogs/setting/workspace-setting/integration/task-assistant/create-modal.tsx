import { Button, Input, Modal, notify } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import type {
  CreatedMcpToken,
  McpToken,
  McpTokenInput,
} from '@affine/core/modules/team-service';
import { copyTextToClipboard } from '@affine/core/utils/clipboard';
import { useI18n } from '@affine/i18n';
import { useState } from 'react';

import * as styles from '../mcp-server/setting-panel.css';
import { claudeCommand, TOKEN_VARIABLE } from './command';

const DAYS = [30, 90, 180];

/** Mounted only while it is open, so the token is gone once it closes. */
export const CreateTokenModal = ({
  canWrite,
  onCreate,
  onClose,
}: {
  canWrite: boolean;
  /** Reports problems itself and then returns null. */
  onCreate: (input: McpTokenInput) => Promise<CreatedMcpToken | null>;
  onClose: () => void;
}) => {
  const t = useI18n();
  const [name, setName] = useState('Claude Code');
  const [scope, setScope] = useState<McpToken['scope']>('read');
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedMcpToken | null>(null);

  const submit = useAsyncCallback(async () => {
    setCreating(true);
    try {
      setCreated(await onCreate({ name: name.trim(), scope, expiresInDays }));
    } finally {
      setCreating(false);
    }
  }, [expiresInDays, name, onCreate, scope]);

  const copy = useAsyncCallback(
    async (value: string) => {
      // Also works on an address without HTTPS.
      if (!(await copyTextToClipboard(value))) return;
      notify.success({ title: t['Copied to clipboard']() });
    },
    [t]
  );

  const command = created ? claudeCommand(created.url) : '';

  return (
    <Modal
      open
      // A click outside must not throw away a token that is shown only once.
      persistent={creating || !!created}
      withoutCloseButton={creating}
      onOpenChange={open => {
        if (!open) onClose();
      }}
      contentOptions={{ className: styles.modal }}
    >
      {created ? (
        <>
          <div className={styles.modalTitle}>
            {t['com.affine.integration.task-assistant.created.title']()}
          </div>
          <div className={styles.warning} role="alert">
            {t['com.affine.integration.task-assistant.created.once']()}
          </div>
          <div className={styles.codeHeader}>
            <span>{t['com.affine.integration.mcp-server.reveal.token']()}</span>
            <Button onClick={() => copy(created.token)}>
              {t['com.affine.integration.mcp-server.action.copy-token']()}
            </Button>
          </div>
          <pre className={styles.preArea} data-testid="task-assistant-token">
            {created.token}
          </pre>
          <div className={styles.codeHeader}>
            <span>
              {t['com.affine.integration.task-assistant.created.command']()}
            </span>
            <Button variant="primary" onClick={() => copy(command)}>
              {t[
                'com.affine.integration.task-assistant.created.copy-command'
              ]()}
            </Button>
          </div>
          <pre className={styles.preArea}>{command}</pre>
          <div className={styles.description}>
            {t['com.affine.integration.task-assistant.created.variable']({
              name: TOKEN_VARIABLE,
            })}
          </div>
          <div className={styles.modalActions}>
            <Button variant="primary" onClick={onClose}>
              {t['com.affine.integration.mcp-server.action.done']()}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className={styles.modalTitle}>
            {t['com.affine.integration.task-assistant.create.title']()}
          </div>
          <div className={styles.warning} data-testid="task-assistant-consent">
            {t['com.affine.integration.task-assistant.consent']()}
          </div>
          <div className={styles.form}>
            <label className={styles.field}>
              <span>
                {t['com.affine.integration.mcp-server.field.label']()}
              </span>
              <Input
                value={name}
                maxLength={80}
                disabled={creating}
                onChange={setName}
                autoFocus
              />
            </label>
            <label className={styles.field}>
              <span>
                {t['com.affine.integration.mcp-server.field.access']()}
              </span>
              <select
                className={styles.select}
                value={scope}
                disabled={creating}
                onChange={event =>
                  setScope(
                    event.currentTarget.value === 'read_write'
                      ? 'read_write'
                      : 'read'
                  )
                }
              >
                <option value="read">
                  {t['com.affine.integration.task-assistant.scope.read']()}
                </option>
                {canWrite ? (
                  <option value="read_write">
                    {t[
                      'com.affine.integration.task-assistant.scope.read-write'
                    ]()}
                  </option>
                ) : null}
              </select>
            </label>
            <label className={styles.field}>
              <span>
                {t['com.affine.integration.mcp-server.field.expiry']()}
              </span>
              <select
                className={styles.select}
                value={expiresInDays}
                disabled={creating}
                onChange={event =>
                  setExpiresInDays(Number(event.currentTarget.value))
                }
              >
                {DAYS.map(days => (
                  <option value={days} key={days}>
                    {t['com.affine.integration.mcp-server.expiry.days']({
                      days: String(days),
                    })}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={styles.modalActions}>
            <Button disabled={creating} onClick={onClose}>
              {t['Cancel']()}
            </Button>
            <Button
              variant="primary"
              disabled={!name.trim() || creating}
              loading={creating}
              onClick={submit}
            >
              {t['com.affine.integration.task-assistant.create.agree']()}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
};
