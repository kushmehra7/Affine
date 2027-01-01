import {
  Button,
  ErrorMessage,
  Input,
  type InputProps,
  Skeleton,
  Switch,
} from '@affine/component';
import { useTeamErrorText } from '@affine/core/modules/team-service';
import { useI18n } from '@affine/i18n';

import { IntegrationSettingItem } from '../setting';
import * as styles from './setting-panel.css';

export const SlackTextField = ({
  name,
  desc,
  error,
  children,
  ...inputProps
}: {
  name: string;
  desc?: string;
  error?: string | false;
} & Omit<InputProps, 'name'>) => (
  <IntegrationSettingItem name={name} desc={desc}>
    <div className={styles.field}>
      <Input
        aria-label={name}
        aria-invalid={!!error}
        status={error ? 'error' : 'default'}
        {...inputProps}
      />
      {error ? (
        <div className={styles.fieldError} role="alert">
          {error}
        </div>
      ) : null}
      {children}
    </div>
  </IntegrationSettingItem>
);

export const SlackToggle = ({
  name,
  desc,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  desc?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <IntegrationSettingItem name={name} desc={desc}>
    <Switch checked={checked} disabled={disabled} onChange={onChange} />
  </IntegrationSettingItem>
);

export const SlackLoading = () => (
  <div className={styles.stack}>
    <Skeleton />
    <Skeleton />
    <Skeleton />
  </div>
);

export const SlackLoadError = ({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) => {
  const t = useI18n();
  const errorText = useTeamErrorText();
  return (
    <div className={styles.loadError}>
      <ErrorMessage>
        {t['com.affine.integration.slack.load-error']()} {errorText(error)}
      </ErrorMessage>
      <Button onClick={onRetry}>{t['Retry']()}</Button>
    </div>
  );
};
