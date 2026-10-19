import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const { mockApi, authUser } = vi.hoisted(() => ({ mockApi: vi.fn(), authUser: { id: 'owner', username: 'owner' } }));
vi.mock('../../lib/api', () => ({ api: mockApi }));
vi.mock('../../lib/useAuth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
vi.mock('../../components/Sidebar', () => ({ Sidebar: () => null }));
import VaultPage from './page';
beforeEach(() => { mockApi.mockReset(); });
describe('vault load states', () => {
  it('saves a keyless Ollama configuration and explains server-side connectivity', async () => {
    mockApi.mockResolvedValueOnce({ vault: null }).mockResolvedValueOnce({ vault: { provider: 'OLLAMA', updatedAt: '2026-10-20T00:00:00Z' } });
    const user = userEvent.setup(); render(<VaultPage />);
    await user.click(await screen.findByRole('button', { name: 'Ollama', exact: true }));
    expect(screen.getByRole('note')).toHaveTextContent('hosted backend cannot automatically reach Ollama on your laptop');
    await user.click(screen.getByRole('button', { name: 'Save Ollama configuration' }));
    expect(await screen.findByText('Active provider: Ollama')).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledWith('/api/vault', { method: 'PUT', body: JSON.stringify({ provider: 'OLLAMA', apiKey: '' }) });
  });
  it.each([['GROK', 'xAI Grok', 'xai-test-only'], ['GROQ', 'Groq', 'gsk-test-only'], ['DEEPSEEK', 'DeepSeek', 'deepseek-test-only']])('saves %s independently with the company selected by the user', async (provider, label, key) => {
    mockApi.mockResolvedValueOnce({ vault: null }).mockResolvedValueOnce({ vault: { provider, updatedAt: '2026-10-20T00:00:00Z' } });
    const user = userEvent.setup(); render(<VaultPage />);
    await user.click(await screen.findByRole('button', { name: label, exact: true }));
    await user.type(screen.getByLabelText('API Key'), key);
    await user.click(screen.getByRole('button', { name: /Save key/ }));
    expect(await screen.findByText(`Active provider: ${label}`)).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledWith('/api/vault', { method: 'PUT', body: JSON.stringify({ provider, apiKey: key }) });
  });
  it('explains ambiguous old Grok records and clears the warning after saving under Groq', async () => {
    mockApi.mockResolvedValueOnce({ vault: { provider: 'GROK', updatedAt: '2026-10-20T00:00:00Z', needsProviderConfirmation: true } })
      .mockResolvedValueOnce({ vault: { provider: 'GROQ', updatedAt: '2026-10-20T01:00:00Z', needsProviderConfirmation: false } });
    const user = userEvent.setup(); render(<VaultPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Select the company that issued your key');
    expect(screen.queryByText('Active provider: xAI Grok')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Groq', exact: true }));
    await user.type(screen.getByLabelText('API Key'), 'gsk-test-only');
    await user.click(screen.getByRole('button', { name: /Update key/ }));
    expect(await screen.findByText('Active provider: Groq')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('does not offer a replacement while the saved key is still loading', () => {
    mockApi.mockReturnValue(new Promise(() => {})); render(<VaultPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your saved key');
    expect(screen.queryByText('Add your first key')).toBeNull();
    expect(screen.queryByLabelText('API Key')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save key|Update key|Delete/ })).toBeNull();
  });
  it('requires a successful retry before offering changes to an existing key', async () => {
    mockApi.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ vault: { provider: 'CLAUDE', updatedAt: '2026-10-17T00:00:00Z' } });
    const user = userEvent.setup(); render(<VaultPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Retry before making changes');
    expect(screen.queryByText('Add your first key')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save key|Update key|Delete/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry vault' }));
    expect(await screen.findByText('Active provider: Anthropic Claude')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Update key/ })).toBeEnabled();
    expect(mockApi.mock.calls.every(([, init]) => !init.method)).toBe(true);
  });
  it('offers the first-key form only after a successful empty response', async () => {
    mockApi.mockResolvedValueOnce({ vault: null }); render(<VaultPage />);
    expect(await screen.findByText('Add your first key')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Save key/ })).toBeEnabled());
  });
});
