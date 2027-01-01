import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 24,
});

export const module = style({
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  overflow: 'hidden',
});

export const moduleTitle = style({
  padding: '12px 16px',
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  color: cssVarV2('text/primary'),
});

export const action = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: 16,
  borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
});

export const actionTitle = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 500,
  color: cssVarV2('text/primary'),
});

export const secondary = style({
  fontSize: cssVar('fontXs'),
  lineHeight: '20px',
  color: cssVarV2('text/secondary'),
});

export const wrapRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px 16px',
});

export const role = style({
  fontSize: cssVar('fontSm'),
  gap: 6,
});

export const person = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '2px 4px 2px 8px',
  borderRadius: 4,
  fontSize: cssVar('fontXs'),
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/primary'),
});

export const picker = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  width: 280,
});

export const pickerList = style({
  maxHeight: 240,
  overflowY: 'auto',
});

export const actions = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
});

export const message = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 12,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/secondary'),
});
