import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WorthALookCard } from './WorthALookCard';

describe('worth-a-look findings', () => {
  it('lists suspected issues with why they could not be confirmed', () => {
    render(<WorthALookCard findings={[{ filePath: 'auth.ts', lineNumber: 12, priority: 'HIGH', agentType: 'SECURITY',
      issue: 'The nonce is reused across logins.', uncertainty: 'The caller that resets it is not in the supplied source.' }]} />);
    expect(screen.getByText('Worth a look')).toBeTruthy();
    expect(screen.getByText(/1 suspected issue the code could not confirm/)).toBeTruthy();
    expect(screen.getByText('HIGH?')).toBeTruthy();
    expect(screen.getByText('The nonce is reused across logins.')).toBeTruthy();
    expect(screen.getByText(/Why unconfirmed: The caller that resets it/)).toBeTruthy();
  });

  it('renders nothing for an older review without the list or for malformed data', () => {
    const { container } = render(<><WorthALookCard /><WorthALookCard findings={[]} /><WorthALookCard findings={[{ filePath: 'a' }]} /></>);
    expect(container.innerHTML).toBe('');
  });
});
