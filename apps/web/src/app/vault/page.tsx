'use client';

import { useEffect, useState } from 'react';
import { Key, ShieldCheck, Trash2, Save } from 'lucide-react';
import { Sidebar } from '../../components/Sidebar';
import { useAuth } from '../../lib/useAuth';
import { AuthUnavailable } from '../../components/AuthUnavailable';
import { api } from '../../lib/api';
import { AI_PROVIDERS as PROVIDERS, type Provider } from '../../config/ai-providers';

interface VaultRecord {
  provider: Provider;
  updatedAt: string;
  needsProviderConfirmation?: boolean;
}

export default function VaultPage() {
  const { user, loading: authLoading, error: authError, retry: retryAuth } = useAuth();
  const [vault, setVault] = useState<VaultRecord | null>(null);
  const [vaultLoad, setVaultLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [provider, setProvider] = useState<Provider>('OPENAI');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    api<{ vault: VaultRecord | null }>('/api/vault', { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setVault(res.vault);
        if (res.vault) setProvider(res.vault.provider);
        setVaultLoad('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setVaultLoad('error'); });
    return () => controller.abort();
  }, [user, loadAttempt]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (vaultLoad !== 'ready') return;
    if (provider !== 'OLLAMA' && !apiKey.trim()) {
      setMessage({ kind: 'err', text: 'API key is required.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await api<{ vault: VaultRecord }>('/api/vault', {
        method: 'PUT',
        body: JSON.stringify({ provider, apiKey: apiKey.trim() }),
      });
      setVault(res.vault);
      setApiKey('');
      setMessage({ kind: 'ok', text: provider === 'OLLAMA' ? 'Ollama configuration saved.' : 'Key saved. It is encrypted at rest.' });
    } catch (err) {
      setMessage({ kind: 'err', text: (err as { error?: string }).error || 'Failed to save.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (vaultLoad !== 'ready') return;
    if (!confirm('Delete the saved API key? Reviews will stop running until you save a new one.')) return;
    setBusy(true);
    setMessage(null);
    try {
      await api('/api/vault', { method: 'DELETE' });
      setVault(null);
      setMessage({ kind: 'ok', text: 'Key removed.' });
    } catch (err) {
      setMessage({ kind: 'err', text: (err as { error?: string }).error || 'Failed to delete.' });
    } finally {
      setBusy(false);
    }
  }

  if (authError && !user) return <AuthUnavailable error={authError} retry={retryAuth} />;

  if (authLoading || !user) {
    return <div style={{ padding: '3rem', color: 'var(--text-secondary)' }}>Loading…</div>;
  }

  return (
    <div className="dashboard-grid">
      <Sidebar user={user} />
      <main className="main-content" style={{ maxWidth: 720 }}>
        <header style={{ marginBottom: '2.5rem' }}>
          <h1 className="page-title">
            API Key Vault
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
            Your provider key is encrypted with AES-256-GCM before it is stored.
          </p>
        </header>

        {vaultLoad === 'loading' && <p role="status">Loading your saved key…</p>}
        {vaultLoad === 'error' && <div className="glass-card" role="alert">
          <p>Your saved key could not be loaded. Retry before making changes.</p>
          <button type="button" className="btn-secondary" onClick={() => {
            setVaultLoad('loading'); setLoadAttempt(n => n + 1);
          }}>Retry vault</button>
        </div>}

        {vaultLoad === 'ready' && vault && (
          <div className="glass-card" style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <ShieldCheck size={20} color="var(--success)" />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>
              {vault.needsProviderConfirmation ? 'Provider confirmation required' : `Active provider: ${PROVIDERS.find((p) => p.value === vault.provider)?.label ?? vault.provider}`}
            </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Last updated {new Date(vault.updatedAt).toLocaleString()}
              </div>
            </div>
            <button onClick={remove} disabled={busy} className="btn-secondary">
              <Trash2 size={16} /> Delete
            </button>
          </div>
        )}

        {vaultLoad === 'ready' && vault?.needsProviderConfirmation && <p role="alert">
          Your saved key was created when xAI Grok and Groq shared a setting. Select the company that issued your key and re-enter it below. Reviews will not use this key until you save it again.
        </p>}

        {vaultLoad === 'ready' && <form onSubmit={save} className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Key size={16} />
            <h3 className="card-title">{vault ? 'Update key' : 'Add your first key'}</h3>
          </div>

          <label className="field">
            <span className="field-label">AI Provider</span>
            <div className="provider-grid">
              {PROVIDERS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  aria-label={p.label}
                  aria-pressed={provider === p.value}
                  onClick={() => setProvider(p.value)}
                  className="provider-chip"
                  data-active={provider === p.value ? 'true' : 'false'}
                >
                  <span style={{ fontWeight: 600 }}>{p.label}</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{p.hint}</span>
                </button>
              ))}
            </div>
          </label>

          {provider === 'OLLAMA' && <p role="note">
            Ollama must be configured by the deployment operator with a reachable server and an installed model.
            Local Ollama needs no API key; enter a credential only if your configured gateway requires one.
            A hosted backend cannot automatically reach Ollama on your laptop.
          </p>}

          <label className="field">
            <span className="field-label">API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={provider === 'OLLAMA' ? 'Optional gateway credential' : vault ? 'Paste a new key to replace the saved one' : 'Provider API key'}
              className="text-input"
              autoComplete="off"
            />
          </label>

          {message && (
            <div className={message.kind === 'ok' ? 'flash flash-ok' : 'flash flash-err'}>
              {message.text}
            </div>
          )}

          <div>
            <button type="submit" disabled={busy} className="btn-primary">
              <Save size={16} /> {busy ? 'Saving…' : provider === 'OLLAMA' ? 'Save Ollama configuration' : vault ? 'Update key' : 'Save key'}
            </button>
          </div>
        </form>}
      </main>
    </div>
  );
}
