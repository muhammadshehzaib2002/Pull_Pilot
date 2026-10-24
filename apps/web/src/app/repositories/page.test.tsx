import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const { mockApi, authUser } = vi.hoisted(() => ({ mockApi: vi.fn(), authUser: { id: 'owner', username: 'owner' } }));
vi.mock('../../lib/api', () => ({ api: mockApi }));
vi.mock('../../lib/useAuth', () => ({ useAuth: () => ({ user: authUser, loading: false }) }));
vi.mock('../../components/Sidebar', () => ({ Sidebar: () => null }));
import RepositoriesPage from './page';
beforeEach(() => { mockApi.mockReset(); });
describe('repository load errors', () => {
  it('distinguishes unavailable repositories from a confirmed empty account and retries', async () => {
    mockApi.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ repositories: [], activeCount: 0,
      pagination: { page: 1, totalPages: 1, total: 0, limit: 50 } });
    const user = userEvent.setup(); render(<RepositoriesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('No repositories connected yet.')).toBeNull();
    expect(screen.queryByText('Connected (0)')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry repositories' }));
    expect(await screen.findByText('No repositories connected yet.')).toBeInTheDocument();
  });
});

const repository = { id: 'repo-1', fullName: 'team/project', githubRepoId: '123', webhookId: null,
  installation: { id: 'installation-1' }, isActive: true, createdAt: '2026-10-01T12:00:00Z' };
const connected = { repositories: [repository], activeCount: 1,
  pagination: { page: 1, totalPages: 1, total: 1, limit: 50 } };

describe('repository management', () => {
  it('recognizes GitHub App automation and queues branch and PR reviews', async () => {
    mockApi.mockImplementation((path: string) => Promise.resolve(path.includes('/analyze') ? { jobId: 'job-12345678' } : connected));
    const user = userEvent.setup(); render(<RepositoriesPage />);
    expect(await screen.findByText('Automatic PR & push reviews')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rules' })).toHaveAttribute('href', '/rules?repo=repo-1');
    expect(screen.getByRole('link', { name: /Set up local review/ })).toHaveAttribute('href', '/local-review');

    await user.click(screen.getByRole('button', { name: 'Run review' }));
    await user.clear(screen.getByLabelText('Branch name'));
    await user.type(screen.getByLabelText('Branch name'), 'feature/review');
    await user.click(screen.getByRole('button', { name: 'Audit Branch' }));
    expect(await screen.findByRole('status')).toHaveTextContent("Queued audit for branch 'feature/review'");
    expect(mockApi).toHaveBeenCalledWith('/api/repositories/repo-1/analyze', { method: 'POST', body: JSON.stringify({ branch: 'feature/review' }) });

    await user.click(screen.getByRole('button', { name: 'Run review' }));
    await user.click(screen.getByRole('button', { name: 'Pull request' }));
    await user.type(screen.getByLabelText('Pull request number'), '42');
    await user.click(screen.getByRole('button', { name: 'Queue PR Audit' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Queued audit for PR #42');
    expect(mockApi).toHaveBeenCalledWith('/api/repositories/repo-1/analyze', { method: 'POST', body: JSON.stringify({ pullNumber: 42 }) });
  });

  it('connects a repository from the setup panel and refreshes the list', async () => {
    mockApi.mockResolvedValueOnce({ ...connected, repositories: [], activeCount: 0 })
      .mockResolvedValueOnce({}).mockResolvedValueOnce(connected);
    const user = userEvent.setup(); render(<RepositoriesPage />);
    await screen.findByText('No repositories connected yet.');
    await user.type(screen.getByLabelText('Repository'), 'team/project');
    await user.click(screen.getByRole('button', { name: 'Connect repository' }));
    expect(await screen.findByRole('link', { name: 'team/project' })).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledWith('/api/repositories', { method: 'POST', body: JSON.stringify({ fullName: 'team/project' }) });
    expect(screen.getByLabelText('Repository')).toHaveValue('');
  });

  it('does not queue a non-positive PR number', async () => {
    mockApi.mockResolvedValue(connected);
    const user = userEvent.setup(); render(<RepositoriesPage />);
    await user.click(await screen.findByRole('button', { name: 'Run review' }));
    await user.click(screen.getByRole('button', { name: 'Pull request' }));
    await user.type(screen.getByLabelText('Pull request number'), '0');
    await user.click(screen.getByRole('button', { name: 'Queue PR Audit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('valid Pull Request number');
    expect(mockApi).toHaveBeenCalledTimes(1);
  });

  it('requires confirmation before disconnecting and refreshes after removal', async () => {
    mockApi.mockResolvedValueOnce(connected).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ ...connected, repositories: [], activeCount: 0 });
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    try {
      const user = userEvent.setup(); render(<RepositoriesPage />);
      const disconnect = await screen.findByRole('button', { name: 'Disconnect team/project' });
      await user.click(disconnect);
      expect(mockApi).toHaveBeenCalledTimes(1);
      confirm.mockReturnValue(true);
      await user.click(disconnect);
      await waitFor(() => expect(screen.getByText('No repositories connected yet.')).toBeInTheDocument());
      expect(mockApi).toHaveBeenCalledWith('/api/repositories/repo-1', { method: 'DELETE' });
    } finally { vi.unstubAllGlobals(); }
  });
});
