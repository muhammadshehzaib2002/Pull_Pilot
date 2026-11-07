'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

interface BillingUsageResponse {
  usage: {
    billingMonth: string;
    publicReviewsUsed: number;
    privateReviewsUsed: number;
  };
}

export function UsageMeter() {
  const [data, setData] = useState<BillingUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    api<BillingUsageResponse>('/api/billing/usage')
      .then((res) => {
        if (isMounted) setData(res);
      })
      .catch((err) => console.warn('Could not load billing usage:', err))
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  if (loading || !data) return null;

  const { usage } = data;

  return (
    <div className="usage-meter-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <ShieldCheck size={16} color="var(--success)" />
          <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Review usage
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
        <CheckCircle2 size={15} color="var(--success)" />
        <span>Unlimited public and private reviews</span>
      </div>
      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
        {usage.publicReviewsUsed} public · {usage.privateReviewsUsed} private reviews this month
      </div>
    </div>
  );
}
