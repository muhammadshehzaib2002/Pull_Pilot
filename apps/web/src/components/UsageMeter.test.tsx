import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';

const { mockApi } = vi.hoisted(() => ({
  mockApi: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  api: mockApi,
}));

vi.mock('lucide-react', () => {
  const stub = (name: string) => function MockIcon(props: ComponentProps<'span'>) {
    return <span data-testid={`icon-${name}`} aria-label={name} {...props} />;
  };
  return {
    CheckCircle2: stub('CheckCircle2'),
    ShieldCheck: stub('ShieldCheck'),
  };
});

import { UsageMeter } from './UsageMeter';

describe('UsageMeter component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when API is loading or fails', async () => {
    mockApi.mockRejectedValueOnce(new Error('Network error'));
    const { container } = render(<UsageMeter />);
    await waitFor(() => {
      expect(container.firstChild).toBeNull();
    });
  });

  it('shows unlimited reviews and monthly usage on the free plan', async () => {
    mockApi.mockResolvedValueOnce({
      plan: 'FREE',
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      usage: {
        billingMonth: '2026-09',
        publicReviewsUsed: 5,
        privateReviewsUsed: 20,
        privateReviewLimit: null,
        privateReviewsRemaining: null,
        isLimitReached: false,
      },
    });

    const { container } = render(<UsageMeter />);

    await waitFor(() => {
      expect(screen.getByText('Review usage')).toBeInTheDocument();
      expect(screen.getByText('Unlimited public and private reviews')).toBeInTheDocument();
      expect(screen.getByText(/5 public · 20 private reviews this month/)).toBeInTheDocument();
      expect(container.querySelector('.progress-track')).toBeNull();
      expect(screen.queryByRole('link', { name: /upgrade/i })).not.toBeInTheDocument();
    });
  });

  it('never shows quota warnings even if an older API returns a reached limit', async () => {
    mockApi.mockResolvedValueOnce({
      plan: 'FREE',
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      usage: {
        billingMonth: '2026-09',
        publicReviewsUsed: 12,
        privateReviewsUsed: 50,
        privateReviewLimit: 50,
        privateReviewsRemaining: 0,
        isLimitReached: true,
      },
    });

    render(<UsageMeter />);

    await waitFor(() => {
      expect(screen.getByText('Unlimited public and private reviews')).toBeInTheDocument();
      expect(screen.getByText(/12 public · 50 private reviews this month/)).toBeInTheDocument();
      expect(screen.queryByText(/quota|100%/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/\$\d|Upgrade to/i)).not.toBeInTheDocument();
    });
  });

  it.each(['INDIE', 'TEAM'])('shows the same unlimited access for the %s plan', async plan => {
    mockApi.mockResolvedValueOnce({
      plan,
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      usage: {
        billingMonth: '2026-09',
        publicReviewsUsed: 40,
        privateReviewsUsed: 120,
        privateReviewLimit: null,
        privateReviewsRemaining: null,
        isLimitReached: false,
      },
    });

    render(<UsageMeter />);

    await waitFor(() => {
      expect(screen.getByText('Review usage')).toBeInTheDocument();
      expect(screen.getByText('Unlimited public and private reviews')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /billing/i })).not.toBeInTheDocument();
    });
  });
});
