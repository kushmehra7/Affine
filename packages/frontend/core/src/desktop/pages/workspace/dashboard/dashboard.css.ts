import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { createVar, style } from '@vanilla-extract/css';

export const createdColor = createVar();
export const closedColor = createVar();

export const scroll = style({
  height: '100%',
  width: '100%',
  overflowY: 'auto',
  vars: { [createdColor]: '#257de0', [closedColor]: '#f47230' },
  selectors: {
    '[data-theme="dark"] &': {
      vars: { [createdColor]: '#338ced', [closedColor]: '#e76624' },
    },
  },
});
export const content = style({
  maxWidth: 1120,
  margin: '0 auto',
  padding: '16px 24px 48px',
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontSm'),
});
export const title = style({ fontSize: cssVar('fontBase'), fontWeight: 500 });
export const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
});
export const spacer = style({ flex: 1 });
export const secondary = style({ color: cssVarV2('text/secondary') });
export const error = style({ color: cssVarV2('status/error') });
export const center = style({
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  padding: 24,
  textAlign: 'center',
});
export const tiles = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
  gap: 8,
});
export const card = style({
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  padding: 16,
  background: cssVarV2('layer/background/primary'),
  minWidth: 0,
});
export const tileValue = style({
  fontSize: 24,
  fontWeight: 600,
  lineHeight: '32px',
});
export const cardTitle = style({ fontWeight: 600, marginBottom: 12 });
export const charts = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
  gap: 16,
});
export const chart = style({ width: '100%', height: 220 });
export const dot = style({
  display: 'inline-block',
  width: 8,
  height: 8,
  borderRadius: 2,
  marginRight: 6,
});
export const createdDot = style([dot, { background: createdColor }]);
export const closedDot = style([dot, { background: closedColor }]);
export const tooltip = style({
  padding: '8px 12px',
  borderRadius: 6,
  background: cssVarV2('layer/background/overlayPanel'),
  boxShadow: cssVar('menuShadow'),
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontXs'),
});
export const statusRow = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(80px, 30%) 1fr 40px',
  alignItems: 'center',
  gap: 8,
  height: 28,
});
export const ellipsis = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
export const bar = style({
  height: 12,
  minWidth: 2,
  borderRadius: '0 4px 4px 0',
  background: createdColor,
});
export const number = style({
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
});
export const tableWrap = style({ overflowX: 'auto' });
export const table = style({ width: '100%', borderCollapse: 'collapse' });
export const cell = style({
  padding: '8px',
  textAlign: 'left',
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
});
export const headCell = style([
  cell,
  { color: cssVarV2('text/secondary'), fontWeight: 500, whiteSpace: 'nowrap' },
]);
// After `cell`, whose left alignment would win over the shared `number` style.
export const numberCell = style([
  cell,
  { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
]);
export const sortButton = style({
  all: 'unset',
  cursor: 'pointer',
  ':focus-visible': { outline: `2px solid ${cssVar('primaryColor')}` },
});
export const person = style({ display: 'flex', alignItems: 'center', gap: 8 });
export const settings = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxWidth: 480,
});
export const stale = style({ opacity: 0.6 });
