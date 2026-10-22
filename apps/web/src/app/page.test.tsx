import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
vi.mock('../lib/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
import HomePage from './page';
import PricingPage from './pricing/page';
import { AI_PROVIDERS } from '../config/ai-providers';

describe('public product claims', () => {
  it('keeps linked pricing copy consistent with keyless local setup and actual team features', () => {
    const { container } = render(<PricingPage />);
    expect(container.textContent).toContain('Local Ollama uses your own server resources');
    expect(container.textContent).not.toMatch(/seat.pooling|shared.invoicing|centralized.team.ai.keys/i);
  });
  it('shows supported providers and required setup without fabricated endorsements or guarantees', () => {
    const { container } = render(<HomePage />);
    expect(screen.getByRole('heading', { name: 'What Pull Pilot supports' })).toBeInTheDocument();
    expect(screen.getAllByText('DeepSeek').length).toBeGreaterThan(0);
    expect(screen.getByText('Ollama (operator-configured server)')).toBeInTheDocument();
    expect(screen.getByText(/Cloud providers require your own API key/)).toBeInTheDocument();
    expect(screen.getByText(/Setup is required/)).toBeInTheDocument();
    expect(screen.getByText(/Illustrative example · no AI request/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/12,000|4\.98|Claude 5|ChatGPT 5\.6|DeepSeek R2|Gemini 3\.0|GitLab|0 configuration|Configuration Required|10x faster|3x faster|78%|99\.4%|testimonials|seat pooling/i);
    expect(screen.getByRole('link', { name: 'Configure your provider' })).toHaveAttribute('href', '/vault');
  });
  it('shows product facts in the highlights instead of usage numbers', () => {
    render(<HomePage />);
    const highlights = screen.getByRole('region', { name: 'Highlights' });
    expect(highlights.textContent).toContain(`${AI_PROVIDERS.length}AI providers`);
    expect(highlights.textContent).not.toMatch(/users|downloads|tasks|\d+K\+|\d+M\+/i);
  });
  it('switches the hero setup command between tabs', async () => {
    const user = userEvent.setup(); render(<HomePage />);
    expect(screen.getByText(/git clone https:\/\/github\.com\/muhammadshehzaib\/Pull_Pilot\.git/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Postgres + Redis' }));
    expect(screen.getByText('docker compose up -d postgres redis')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Postgres + Redis' })).toHaveAttribute('aria-selected', 'true');
  });
  it('explains the cloud-key versus local-server requirement in the FAQ', async () => {
    const user = userEvent.setup(); render(<HomePage />);
    await user.click(screen.getByRole('button', { name: /Do I need my own AI API key/ }));
    expect(await screen.findByText(/Local Ollama needs no key, but the deployment operator must configure/)).toBeInTheDocument();
  });
});
