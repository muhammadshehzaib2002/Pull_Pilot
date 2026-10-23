'use client';

import { useEffect, useState } from 'react';
import styles from './landing.module.css';

export function CopyCodeBlock({ label, text }: { label: string; text: string }) {
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch {
      setStatus('Select and copy the text below');
    }
  }

  return (
    <div>
      <div className={styles.copyHeader}>
        <span className={styles.codeLabel}>{label}</span>
        <button type="button" className={styles.btnGhost} onClick={copy} aria-label={`Copy ${label}`}>Copy</button>
      </div>
      <pre className={styles.codeBlock}><code>{text}</code></pre>
      <span role="status" className={styles.codeLabel}>{status}</span>
    </div>
  );
}
