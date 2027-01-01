import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const notice = style({
  padding: '6px 16px',
  fontSize: cssVar('fontXs'),
  lineHeight: '20px',
  textAlign: 'center',
  color: cssVarV2('text/secondary'),
  backgroundColor: cssVarV2('layer/background/secondary'),
});
