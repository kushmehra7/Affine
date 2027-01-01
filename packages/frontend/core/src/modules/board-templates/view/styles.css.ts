import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: 12,
  paddingTop: 12,
  overflowY: 'auto',
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: 12,
  textAlign: 'left',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: 'transparent',
  cursor: 'pointer',
  selectors: {
    '&:hover:not(:disabled)': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&:disabled': { cursor: 'default', opacity: 0.6 },
  },
});

export const name = style({
  fontSize: 14,
  fontWeight: 600,
  color: cssVarV2('text/primary'),
});

export const description = style({
  fontSize: 12,
  lineHeight: '18px',
  color: cssVarV2('text/secondary'),
});
