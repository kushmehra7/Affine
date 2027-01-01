import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const notice = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 16px',
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
  backgroundColor: cssVar('backgroundWarningColor'),
});

export const message = style({
  flex: 1,
});
