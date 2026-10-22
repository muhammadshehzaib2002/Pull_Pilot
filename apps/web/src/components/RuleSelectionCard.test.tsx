import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RuleSelectionCard } from './RuleSelectionCard';

describe('rule selection receipts', () => {
  it('discloses missing legacy evidence', () => {
    render(<RuleSelectionCard report={undefined} />);
    expect(screen.getByText(/details are unavailable/)).toBeInTheDocument();
  });
  it('distinguishes shadow selection from instructions actually sent', () => {
    render(<RuleSelectionCard report={[{ version: 1, mode: 'shadow', files: [
      { path: 'src/Main.java', packIds: ['java'], ownerRuleIds: ['config:transactions'] },
    ] }]} />);
    expect(screen.getByText(/packs were not sent/)).toBeInTheDocument();
    expect(screen.getByText('src/Main.java')).toBeInTheDocument();
    expect(screen.getByText(/Selection does not mean a check passed/)).toBeInTheDocument();
  });
  it('tolerates malformed retained metadata', () => {
    render(<RuleSelectionCard report={[null, { version: 999 }, { version: 1, mode: 'on', files: [null, { path: 15 }] }]} />);
    expect(screen.getByText('packs enabled', { exact: false })).toBeInTheDocument();
  });
});
