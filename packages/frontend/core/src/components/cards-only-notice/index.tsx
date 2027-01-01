import { useI18n } from '@affine/i18n';

import * as styles from './index.css';

/** Tells people who are limited to tasks why the rest of a page is locked. */
export const CardsOnlyNotice = () => {
  const t = useI18n();
  return (
    <div className={styles.notice} role="note" data-testid="cards-only-notice">
      {t['com.affine.cards-only.notice']()}
    </div>
  );
};
