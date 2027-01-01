import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

const border = `1px solid ${cssVarV2('layer/insideBorder/border')}`;

export const panel = style({
  display: 'flex',
  flexDirection: 'column',
  boxSizing: 'border-box',
  width: '100%',
  height: '100%',
  minHeight: 0,
  padding: '12px 16px',
  gap: 12,
  fontSize: cssVar('fontSm'),
  lineHeight: '22px',
  color: cssVarV2('text/primary'),
  background: cssVarV2('layer/background/primary'),
  userSelect: 'text',
});
export const tabs = style({ flexShrink: 0 });
export const scroll = style({
  display: 'flex',
  flexDirection: 'column',
  // Takes the height that is left, or its natural height when there is no limit.
  flex: '1 1 auto',
  minHeight: 80,
  gap: 12,
  overflowY: 'auto',
});
export const list = style({ listStyle: 'none', margin: 0, padding: 0 });
export const item = style({
  padding: '10px 0',
  selectors: { '& + &': { borderTop: border } },
});
export const head = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: 8,
  overflowWrap: 'anywhere',
});
export const time = style({
  flexShrink: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const secondary = style({
  margin: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const body = style({
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
});
export const change = style({
  display: 'flex',
  flexDirection: 'column',
  marginTop: 4,
});
export const values = style({
  position: 'relative',
  display: 'inline-flex',
  flexWrap: 'wrap',
  gap: '0 6px',
  overflowWrap: 'anywhere',
});
export const oldValue = style({
  color: cssVarV2('text/secondary'),
  minWidth: 0,
});
export const newValue = style({ fontWeight: 500, minWidth: 0 });
export const visuallyHidden = style({
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
});
export const commentActions = style({ display: 'flex', gap: 12 });
export const link = style({
  padding: 0,
  border: 'none',
  background: 'none',
  cursor: 'pointer',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  ':hover': { textDecoration: 'underline' },
});
export const request = style({
  display: 'flex',
  flexDirection: 'column',
  flexShrink: 0,
  gap: 8,
  padding: 12,
  marginBottom: 4,
  border,
  borderRadius: 8,
  background: cssVarV2('layer/background/secondary'),
});
export const requestField = style({ overflowWrap: 'anywhere' });
export const requestActions = style({ display: 'flex', gap: 8 });
export const box = style({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  flexShrink: 0,
  gap: 8,
});
export const textarea = style({
  boxSizing: 'border-box',
  width: '100%',
  minHeight: 72,
  maxHeight: 240,
  padding: 8,
  resize: 'vertical',
  border,
  borderRadius: 8,
  font: 'inherit',
  color: cssVarV2('text/primary'),
  background: cssVarV2('layer/background/primary'),
  ':focus': {
    outline: 'none',
    borderColor: cssVarV2('layer/insideBorder/primaryBorder'),
  },
});
export const choices = style({
  position: 'absolute',
  zIndex: 1,
  left: 0,
  right: 0,
  bottom: 'calc(100% + 4px)',
  padding: 4,
  border,
  borderRadius: 8,
  background: cssVarV2('layer/background/overlayPanel'),
  boxShadow: cssVar('menuShadow'),
});
export const choice = style({
  padding: '4px 8px',
  borderRadius: 4,
  cursor: 'pointer',
});
export const choiceActive = style({
  background: cssVarV2('layer/background/hoverOverlay'),
});
export const boxActions = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
});
export const hint = style({
  flex: 1,
  fontSize: cssVar('fontXs'),
  lineHeight: '18px',
  color: cssVarV2('text/secondary'),
});
export const error = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('status/error'),
});
export const footer = style({
  margin: 0,
  flexShrink: 0,
  color: cssVarV2('text/secondary'),
});
export const stale = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});
export const message = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 12,
  color: cssVarV2('text/secondary'),
});
export const count = style({
  minWidth: 18,
  padding: '0 5px',
  boxSizing: 'border-box',
  borderRadius: 9,
  textAlign: 'center',
  fontSize: cssVar('fontXs'),
  lineHeight: '18px',
  color: cssVarV2('button/pureWhiteText'),
  background: cssVarV2('button/primary'),
});
export const approvals = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  maxHeight: '60vh',
  overflowY: 'auto',
  fontSize: cssVar('fontSm'),
});
export const sectionTitle = style({
  margin: '0 0 8px',
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
});
export const cardLink = style({
  fontWeight: 500,
  color: cssVarV2('text/primary'),
  overflowWrap: 'anywhere',
});
